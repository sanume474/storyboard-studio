mod blender_manager;
mod schema;

use blender_manager::BlenderManager;
use schema::{ExportBlendRequest, ExportSceneBlendRequest, RenderRequest};
use serde_json::{json, Value};
use tokio::io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader};

#[tokio::main]
async fn main() {
    let manager = BlenderManager::new();
    let stdin = io::stdin();
    let mut reader = BufReader::new(stdin).lines();
    let mut stdout = io::stdout();

    while let Ok(Some(line)) = reader.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed: Result<Value, _> = serde_json::from_str(trimmed);
        let req = match parsed {
            Ok(v) => v,
            Err(e) => {
                let err_line = json!({"id": 0, "ok": false, "error": format!("Invalid JSON: {e}")});
                let _ = stdout.write_all(format!("{err_line}\n").as_bytes()).await;
                let _ = stdout.flush().await;
                continue;
            }
        };

        let id = req.get("id").and_then(Value::as_u64).unwrap_or(0);
        let cmd = req.get("cmd").and_then(Value::as_str).unwrap_or("");

        let resp = match cmd {
            "status" => {
                let st = manager.status().await;
                json!({"id": id, "ok": true, "data": st})
            }
            "restart" => match manager.restart().await {
                Ok(st) => json!({"id": id, "ok": true, "data": st}),
                Err(e) => json!({"id": id, "ok": false, "error": e}),
            },
            "render" => {
                let params = req.get("params").cloned().unwrap_or(Value::Null);
                match serde_json::from_value::<RenderRequest>(params) {
                    Ok(render_req) => match manager.render(render_req).await {
                        Ok(res) => json!({"id": id, "ok": true, "data": res}),
                        Err(e) => json!({"id": id, "ok": false, "error": e}),
                    },
                    Err(e) => json!({"id": id, "ok": false, "error": format!("Invalid render params: {e}")}),
                }
            }
            "export_blend" => {
                let params = req.get("params").cloned().unwrap_or(Value::Null);
                match serde_json::from_value::<ExportBlendRequest>(params) {
                    Ok(exp_req) => match manager.export_blend(exp_req).await {
                        Ok(res) => json!({"id": id, "ok": true, "data": res}),
                        Err(e) => json!({"id": id, "ok": false, "error": e}),
                    },
                    Err(e) => json!({"id": id, "ok": false, "error": format!("Invalid export params: {e}")}),
                }
            }
            "export_scene_blend" => {
                let params = req.get("params").cloned().unwrap_or(Value::Null);
                match serde_json::from_value::<ExportSceneBlendRequest>(params) {
                    Ok(exp_req) => match manager.export_scene_blend(exp_req).await {
                        Ok(res) => json!({"id": id, "ok": true, "data": res}),
                        Err(e) => json!({"id": id, "ok": false, "error": e}),
                    },
                    Err(e) => json!({"id": id, "ok": false, "error": format!("Invalid scene export params: {e}")}),
                }
            }
            "quit" => {
                manager.shutdown().await;
                let ok_line = json!({"id": id, "ok": true});
                let _ = stdout.write_all(format!("{ok_line}\n").as_bytes()).await;
                let _ = stdout.flush().await;
                break;
            }
            _ => json!({"id": id, "ok": false, "error": format!("Unknown command: {cmd}")}),
        };

        let _ = stdout.write_all(format!("{resp}\n").as_bytes()).await;
        let _ = stdout.flush().await;
    }

    manager.shutdown().await;
}
