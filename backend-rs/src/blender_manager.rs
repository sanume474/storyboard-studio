use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;
use tokio::time::timeout;

use crate::schema::{
    BlenderStatus, ExportBlendRequest, ExportBlendResponse, ExportSceneBlendRequest, RenderRequest,
    RenderResponse,
};

const JSON_PREFIX: &str = "@@SB_JSON@@";
const READY_TIMEOUT_SECS: u64 = 45;
const RENDER_TIMEOUT_SECS: u64 = 60;

struct RunningWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    version: Option<String>,
}

struct ManagerInner {
    worker: Option<RunningWorker>,
    blender_path: Option<PathBuf>,
    worker_path: Option<PathBuf>,
    last_error: Option<String>,
}

#[derive(Clone)]
pub struct BlenderManager {
    inner: Arc<Mutex<ManagerInner>>,
    next_id: Arc<AtomicU64>,
}

impl BlenderManager {
    pub fn new() -> Self {
        let blender_path = find_blender_exe();
        let worker_path = find_worker_script();
        Self {
            inner: Arc::new(Mutex::new(ManagerInner {
                worker: None,
                blender_path,
                worker_path,
                last_error: None,
            })),
            next_id: Arc::new(AtomicU64::new(1)),
        }
    }

    pub async fn status(&self) -> BlenderStatus {
        let mut guard = self.inner.lock().await;
        if guard.blender_path.is_none() {
            guard.blender_path = find_blender_exe();
        }
        if guard.worker_path.is_none() {
            guard.worker_path = find_worker_script();
        }
        let running = if let Some(w) = guard.worker.as_mut() {
            match w.child.try_wait() {
                Ok(None) => true,
                _ => {
                    guard.worker = None;
                    false
                }
            }
        } else {
            false
        };
        let version = guard.worker.as_ref().and_then(|w| w.version.clone());
        BlenderStatus {
            running,
            blender_path: guard.blender_path.as_ref().map(|p| p.display().to_string()),
            worker_path: guard.worker_path.as_ref().map(|p| p.display().to_string()),
            blender_version: version,
            last_error: guard.last_error.clone(),
        }
    }

    pub async fn restart(&self) -> Result<BlenderStatus, String> {
        self.shutdown().await;
        {
            let mut guard = self.inner.lock().await;
            guard.blender_path = find_blender_exe();
            guard.worker_path = find_worker_script();
            guard.last_error = None;
            Self::ensure_started_locked(&mut guard).await?;
        }
        Ok(self.status().await)
    }

    pub async fn shutdown(&self) {
        let mut guard = self.inner.lock().await;
        if let Some(mut w) = guard.worker.take() {
            let _ = w.stdin.write_all(b"{\"id\":0,\"cmd\":\"quit\"}\n").await;
            let _ = w.stdin.flush().await;
            let _ = timeout(Duration::from_secs(2), w.child.wait()).await;
            let _ = w.child.kill().await;
        }
    }

    pub async fn render(&self, req: RenderRequest) -> Result<RenderResponse, String> {
        let req_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let payload = json!({
            "id": req_id,
            "cmd": "render",
            "scene": req.scene,
            "cameraId": req.camera_id,
            "style": req.style,
            "width": req.width,
            "height": req.height,
        });
        let line = serde_json::to_string(&payload).map_err(|e| format!("Serialize error: {e}"))?;

        let mut guard = self.inner.lock().await;
        if let Err(err) = Self::ensure_started_locked(&mut guard).await {
            guard.last_error = Some(err.clone());
            return Err(err);
        }

        let worker = guard
            .worker
            .as_mut()
            .ok_or_else(|| "Blender worker is not running".to_string())?;

        if let Err(e) = worker.stdin.write_all(format!("{line}\n").as_bytes()).await {
            guard.worker = None;
            let msg = format!("Failed to send command to Blender: {e}");
            guard.last_error = Some(msg.clone());
            return Err(msg);
        }
        if let Err(e) = worker.stdin.flush().await {
            guard.worker = None;
            let msg = format!("Failed to flush Blender stdin: {e}");
            guard.last_error = Some(msg.clone());
            return Err(msg);
        }

        let response = match read_json_response(&mut worker.stdout, Some(req_id), RENDER_TIMEOUT_SECS).await {
            Ok(v) => v,
            Err(e) => {
                // Worker may have crashed or timed out; tear down so next call cleanly restarts it
                if let Some(mut w) = guard.worker.take() {
                    let _ = w.child.kill().await;
                }
                guard.last_error = Some(e.clone());
                return Err(e);
            }
        };

        if response.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = response
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Unknown Blender render error")
                .to_string();
            guard.last_error = Some(err.clone());
            return Err(err);
        }

        guard.last_error = None;
        let image_base64 = response
            .get("imageBase64")
            .and_then(Value::as_str)
            .ok_or_else(|| "Missing imageBase64 in Blender response".to_string())?
            .to_string();
        let width = response.get("width").and_then(Value::as_u64).unwrap_or(req.width as u64) as u32;
        let height = response.get("height").and_then(Value::as_u64).unwrap_or(req.height as u64) as u32;
        let elapsed_ms = response.get("elapsedMs").and_then(Value::as_u64).unwrap_or(0);

        Ok(RenderResponse {
            image_base64,
            width,
            height,
            elapsed_ms,
        })
    }

    pub async fn export_blend(&self, req: ExportBlendRequest) -> Result<ExportBlendResponse, String> {
        let req_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let payload = json!({
            "id": req_id,
            "cmd": "export_blend",
            "scene": req.scene,
            "cameraId": req.camera_id,
            "style": req.style,
            "width": req.width,
            "height": req.height,
            "filepath": req.filepath,
        });
        let line = serde_json::to_string(&payload).map_err(|e| format!("Serialize error: {e}"))?;

        let mut guard = self.inner.lock().await;
        if let Err(err) = Self::ensure_started_locked(&mut guard).await {
            guard.last_error = Some(err.clone());
            return Err(err);
        }

        let worker = guard
            .worker
            .as_mut()
            .ok_or_else(|| "Blender worker is not running".to_string())?;

        worker
            .stdin
            .write_all(format!("{line}\n").as_bytes())
            .await
            .map_err(|e| format!("Failed to send export command: {e}"))?;
        worker
            .stdin
            .flush()
            .await
            .map_err(|e| format!("Failed to flush stdin: {e}"))?;

        let response = read_json_response(&mut worker.stdout, Some(req_id), RENDER_TIMEOUT_SECS).await?;
        if response.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = response
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Unknown Blender export error")
                .to_string();
            guard.last_error = Some(err.clone());
            return Err(err);
        }

        let filepath = response
            .get("filepath")
            .and_then(Value::as_str)
            .unwrap_or(&req.filepath)
            .to_string();
        Ok(ExportBlendResponse { filepath })
    }

    pub async fn export_scene_blend(
        &self,
        req: ExportSceneBlendRequest,
    ) -> Result<ExportBlendResponse, String> {
        let req_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let payload = json!({
            "id": req_id,
            "cmd": "export_scene_blend",
            "cuts": req.cuts,
            "style": req.style,
            "width": req.width,
            "height": req.height,
            "filepath": req.filepath,
        });
        let line = serde_json::to_string(&payload).map_err(|e| format!("Serialize error: {e}"))?;

        let mut guard = self.inner.lock().await;
        if let Err(err) = Self::ensure_started_locked(&mut guard).await {
            guard.last_error = Some(err.clone());
            return Err(err);
        }

        let worker = guard
            .worker
            .as_mut()
            .ok_or_else(|| "Blender worker is not running".to_string())?;

        worker
            .stdin
            .write_all(format!("{line}\n").as_bytes())
            .await
            .map_err(|e| format!("Failed to send scene export command: {e}"))?;
        worker
            .stdin
            .flush()
            .await
            .map_err(|e| format!("Failed to flush stdin: {e}"))?;

        let response =
            read_json_response(&mut worker.stdout, Some(req_id), RENDER_TIMEOUT_SECS).await?;
        if response.get("ok").and_then(Value::as_bool) != Some(true) {
            let err = response
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Unknown Blender scene export error")
                .to_string();
            guard.last_error = Some(err.clone());
            return Err(err);
        }

        let filepath = response
            .get("filepath")
            .and_then(Value::as_str)
            .unwrap_or(&req.filepath)
            .to_string();
        Ok(ExportBlendResponse { filepath })
    }

    async fn ensure_started_locked(guard: &mut ManagerInner) -> Result<(), String> {
        if let Some(w) = guard.worker.as_mut() {
            match w.child.try_wait() {
                Ok(None) => return Ok(()),
                _ => {
                    guard.worker = None;
                }
            }
        }

        let blender_exe = guard
            .blender_path
            .clone()
            .or_else(find_blender_exe)
            .ok_or_else(|| {
                "Portable Blender (app/runtime/blender/blender.exe) was not found.".to_string()
            })?;
        guard.blender_path = Some(blender_exe.clone());

        let worker_py = guard
            .worker_path
            .clone()
            .or_else(find_worker_script)
            .ok_or_else(|| "Blender worker script (app/blender/worker.py) was not found.".to_string())?;
        guard.worker_path = Some(worker_py.clone());

        let mut cmd = Command::new(&blender_exe);
        cmd.arg("--background")
            .arg("--factory-startup")
            .arg("--python-exit-code")
            .arg("1")
            .arg("--python")
            .arg(&worker_py)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn Blender ({}): {e}", blender_exe.display()))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to open Blender stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to open Blender stdout".to_string())?;
        let mut reader = BufReader::new(stdout);

        let ready = match read_json_response(&mut reader, None, READY_TIMEOUT_SECS).await {
            Ok(v) => v,
            Err(e) => {
                let _ = child.kill().await;
                return Err(format!("Blender worker did not become ready: {e}"));
            }
        };

        let version = ready
            .get("blenderVersion")
            .and_then(Value::as_str)
            .map(|s| s.to_string());

        guard.worker = Some(RunningWorker {
            child,
            stdin,
            stdout: reader,
            version,
        });
        Ok(())
    }
}

async fn read_json_response(
    reader: &mut BufReader<ChildStdout>,
    expected_id: Option<u64>,
    timeout_secs: u64,
) -> Result<Value, String> {
    let fut = async {
        let mut line = String::new();
        loop {
            line.clear();
            let n = reader
                .read_line(&mut line)
                .await
                .map_err(|e| format!("Read error from Blender: {e}"))?;
            if n == 0 {
                return Err("Blender process exited unexpectedly".to_string());
            }
            let trimmed = line.trim();
            if let Some(json_str) = trimmed.strip_prefix(JSON_PREFIX) {
                let val: Value = serde_json::from_str(json_str)
                    .map_err(|e| format!("Invalid JSON from Blender: {e}"))?;
                if let Some(id) = expected_id {
                    if val.get("id").and_then(Value::as_u64) == Some(id) {
                        return Ok(val);
                    }
                } else if val.get("type").and_then(Value::as_str) == Some("ready") {
                    return Ok(val);
                }
            }
        }
    };

    timeout(Duration::from_secs(timeout_secs), fut)
        .await
        .map_err(|_| format!("Timed out waiting for Blender ({timeout_secs}s)"))?
}

fn candidate_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            roots.push(p.to_path_buf());
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
            for ancestor in dir.ancestors().take(5) {
                roots.push(ancestor.to_path_buf());
            }
        }
    }
    roots
}

pub fn find_blender_exe() -> Option<PathBuf> {
    let rels = [
        Path::new("runtime/blender/blender.exe"),
        Path::new("app/runtime/blender/blender.exe"),
        Path::new("../runtime/blender/blender.exe"),
    ];
    for root in candidate_roots() {
        for rel in &rels {
            let p = root.join(rel);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

pub fn find_worker_script() -> Option<PathBuf> {
    let rels = [
        Path::new("blender/worker.py"),
        Path::new("app/blender/worker.py"),
        Path::new("../blender/worker.py"),
    ];
    for root in candidate_roots() {
        for rel in &rels {
            let p = root.join(rel);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}
