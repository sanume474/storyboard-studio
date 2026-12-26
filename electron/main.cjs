const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const readline = require('readline');
const zlib = require('zlib');

const SBSP_MAGIC = Buffer.from('SBSP', 'ascii');
const SBSP_VERSION = 2;
const sceneBlendCache = new Map();

let launcherWindow = null;
let boardWindow = null;
let editorWindow = null;
let activeBoardPayload = null;
let activeEditPayload = null;
let backendProc = null;
let nextReqId = 1;
const pending = new Map();
let pendingOpenFilePath = null;

function extractStartupFileArg(argv) {
  for (const arg of argv) {
    if (typeof arg !== 'string') continue;
    const low = arg.toLowerCase();
    if ((low.endsWith('.sbsx') || low.endsWith('.sbsp')) && fs.existsSync(arg)) {
      return path.resolve(arg);
    }
  }
  return null;
}

pendingOpenFilePath = extractStartupFileArg(process.argv);

const allowMulti = process.argv.includes('--allow-multi');
if (allowMulti) {
  app.setPath('userData', path.join(os.tmpdir(), `storyboard_col_profile_${process.pid}`));
}
const gotLock = allowMulti ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else if (!allowMulti) {
  app.on('second-instance', (_event, argv) => {
    const fp = extractStartupFileArg(argv);
    const targetWin = boardWindow && !boardWindow.isDestroyed() ? boardWindow : launcherWindow;
    if (targetWin && !targetWin.isDestroyed()) {
      if (targetWin.isMinimized()) targetWin.restore();
      targetWin.focus();
    }
    if (fp && launcherWindow && !launcherWindow.isDestroyed()) {
      launcherWindow.webContents.send('launcher:open-sbsx', fp);
    }
  });
}

function getLocalAppDataDir() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const dir = path.join(base, 'Storyboard Studio');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getSettingsPath() {
  return path.join(getLocalAppDataDir(), 'settings.json');
}

function getDefaultAppSettings() {
  return {
    activeMode: 'local',
    activeFolderId: 'default',
    cloudProfiles: [],
    activeProfileId: null,
    cardScale: '2',
    viewMode: 'grid',
    sortProjBy: 'date',
    sortLibAsc: true,
    sidebarCollapsed: false,
  };
}

function readAppSettings() {
  const defaults = getDefaultAppSettings();
  const fp = getSettingsPath();
  if (!fs.existsSync(fp)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return { ...defaults, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return defaults;
  }
}

function writeAppSettings(patch) {
  const merged = { ...readAppSettings(), ...(patch && typeof patch === 'object' ? patch : {}) };
  fs.writeFileSync(getSettingsPath(), JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function getDefaultLocalProjectsDir() {
  const dir = path.join(app.getPath('documents'), 'Storyboard Studio', 'Projects');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getFoldersConfigPath() {
  const nextPath = path.join(getLocalAppDataDir(), 'local-folders.json');
  const legacyPath = path.join(__dirname, '..', 'runtime', 'local-folders.json');
  if (!fs.existsSync(nextPath) && fs.existsSync(legacyPath)) {
    try {
      fs.copyFileSync(legacyPath, nextPath);
    } catch {
      // ignore migration copy error
    }
  }
  return nextPath;
}

function readLocalFolders() {
  const defDir = getDefaultLocalProjectsDir();
  const cfgPath = getFoldersConfigPath();
  let folders = [];
  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (Array.isArray(parsed)) folders = parsed;
    } catch {
      folders = [];
    }
  }
  if (!folders.length) {
    folders = [{ id: 'default', name: '既定プロジェクトフォルダ', path: defDir }];
    writeLocalFolders(folders);
  }
  return folders;
}

function writeLocalFolders(folders) {
  fs.writeFileSync(getFoldersConfigPath(), JSON.stringify(folders, null, 2), 'utf8');
}

function createLocalFolderByName(name) {
  const clean = String(name || '').trim() || '新しいフォルダ';
  const safeDirName = clean.replace(/[\\/:*?"<>|]/g, '_');
  const base = getDefaultLocalProjectsDir();
  fs.mkdirSync(base, { recursive: true });
  let folderPath = path.join(base, safeDirName);
  let suffix = 2;
  while (fs.existsSync(folderPath)) {
    folderPath = path.join(base, `${safeDirName}_${suffix++}`);
  }
  fs.mkdirSync(folderPath, { recursive: true });
  const folders = readLocalFolders();
  const entry = { id: 'fld_' + Date.now().toString(36), name: clean, path: folderPath };
  folders.push(entry);
  writeLocalFolders(folders);
  return entry;
}

function addExistingLocalFolder(folderPath, displayName) {
  const resolved = path.resolve(folderPath);
  fs.mkdirSync(resolved, { recursive: true });
  const folders = readLocalFolders();
  const existing = folders.find((f) => path.resolve(f.path).toLowerCase() === resolved.toLowerCase());
  if (existing) {
    if (displayName && String(displayName).trim()) {
      existing.name = String(displayName).trim();
      writeLocalFolders(folders);
    }
    return existing;
  }
  const cleanName =
    displayName && String(displayName).trim()
      ? String(displayName).trim()
      : path.basename(resolved) || resolved;
  const entry = {
    id: 'fld_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
    name: cleanName,
    path: resolved,
  };
  folders.push(entry);
  writeLocalFolders(folders);
  return entry;
}

function renameLocalFolder(folderId, newName) {
  const clean = String(newName || '').trim();
  if (!clean) return null;
  const folders = readLocalFolders();
  const target = folders.find((f) => f.id === folderId);
  if (!target) return null;
  target.name = clean;
  writeLocalFolders(folders);
  return target;
}

function removeLocalFolder(folderId) {
  const folders = readLocalFolders();
  if (folders.length <= 1) return false;
  const next = folders.filter((f) => f.id !== folderId);
  if (next.length === 0) return false;
  writeLocalFolders(next);
  return true;
}

function getLocalFolderInfo(folderPath) {
  const resolved = path.resolve(folderPath || getDefaultLocalProjectsDir());
  if (!fs.existsSync(resolved)) {
    return {
      path: resolved,
      projectCount: 0,
      createdAt: null,
      updatedAt: null,
    };
  }
  const stat = fs.statSync(resolved);
  const projects = listLocalProjects(resolved);
  let latest = stat.mtimeMs;
  for (const p of projects) {
    if (p.updatedAt && p.updatedAt > latest) latest = p.updatedAt;
  }
  return {
    path: resolved,
    projectCount: projects.length,
    createdAt: stat.birthtimeMs || stat.ctimeMs || stat.mtimeMs,
    updatedAt: latest,
  };
}

function duplicateLocalFolder(folderId) {
  const folders = readLocalFolders();
  const src = folders.find((f) => f.id === folderId);
  if (!src) throw new Error('元のプロジェクトフォルダが見つかりません');
  const srcPath = path.resolve(src.path);
  if (!fs.existsSync(srcPath)) throw new Error('元のフォルダがディスク上に存在しません');

  const parentDir = path.dirname(srcPath);
  const baseName = path.basename(srcPath);
  let destPath = path.join(parentDir, `${baseName}-copy`);
  let idx = 2;
  while (fs.existsSync(destPath)) {
    destPath = path.join(parentDir, `${baseName}-copy-${idx++}`);
  }
  fs.cpSync(srcPath, destPath, { recursive: true });
  return addExistingLocalFolder(destPath, `${src.name}-copy`);
}

function encodeSbsp(projectObj, blendsMap = new Map()) {
  const blendMeta = [];
  const blendBuffers = [];
  const imageMeta = [];
  const imageBuffers = [];

  const scenes = Array.isArray(projectObj.scenes) ? projectObj.scenes : [];
  const cleanScenes = scenes.map((sc) => {
    const blendBuf = blendsMap.get(sc.id);
    if (blendBuf && Buffer.isBuffer(blendBuf) && blendBuf.length > 0) {
      blendMeta.push({ sceneId: sc.id, byteLength: blendBuf.length });
      blendBuffers.push(blendBuf);
    }
    const cuts = Array.isArray(sc.cuts) ? sc.cuts : [];
    const cleanCuts = cuts.map((c) => {
      if (c.thumbnailBase64 && typeof c.thumbnailBase64 === 'string') {
        const pngBuf = Buffer.from(c.thumbnailBase64, 'base64');
        imageMeta.push({ cutId: c.id, byteLength: pngBuf.length });
        imageBuffers.push(pngBuf);
      }
      const { thumbnailBase64: _strip, ...restCut } = c;
      return { ...restCut, thumbnailBase64: null };
    });
    return { ...sc, cuts: cleanCuts };
  });

  const envelope = {
    project: { ...projectObj, scenes: cleanScenes },
    blendMeta,
    imageMeta,
  };
  const jsonBuf = Buffer.from(JSON.stringify(envelope), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(jsonBuf.length, 0);

  const rawPayload = Buffer.concat([lenBuf, jsonBuf, ...blendBuffers, ...imageBuffers]);
  const compressed = zlib.deflateSync(rawPayload, { level: 6 });
  const header = Buffer.alloc(5);
  SBSP_MAGIC.copy(header, 0);
  header[4] = SBSP_VERSION;
  return Buffer.concat([header, compressed]);
}

function decodeSbsp(buf) {
  if (buf.length >= 5 && buf.subarray(0, 4).equals(SBSP_MAGIC)) {
    const ver = buf[4];
    const inflated = zlib.inflateSync(buf.subarray(5));
    if (ver === 1) {
      return { project: JSON.parse(inflated.toString('utf8')), blends: new Map() };
    }
    if (ver === 2) {
      const jsonLen = inflated.readUInt32LE(0);
      let offset = 4;
      const envelope = JSON.parse(inflated.subarray(offset, offset + jsonLen).toString('utf8'));
      offset += jsonLen;

      const blends = new Map();
      for (const bm of envelope.blendMeta || []) {
        const slice = Buffer.from(inflated.subarray(offset, offset + bm.byteLength));
        blends.set(bm.sceneId, slice);
        offset += bm.byteLength;
      }

      const images = new Map();
      for (const im of envelope.imageMeta || []) {
        const slice = inflated.subarray(offset, offset + im.byteLength);
        images.set(im.cutId, slice.toString('base64'));
        offset += im.byteLength;
      }

      const project = envelope.project || {};
      if (Array.isArray(project.scenes)) {
        for (const sc of project.scenes) {
          for (const c of sc.cuts || []) {
            if (images.has(c.id)) {
              c.thumbnailBase64 = images.get(c.id);
            }
          }
        }
      }
      return { project, blends };
    }
    throw new Error(`未対応の .sbsp バージョンです (v${ver})`);
  }
  return { project: JSON.parse(buf.toString('utf8')), blends: new Map() };
}

function localProjectPath(folderPath, projectId) {
  const dir = folderPath || getDefaultLocalProjectsDir();
  fs.mkdirSync(dir, { recursive: true });
  const safeId = String(projectId || 'proj').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(dir, `${safeId}.sbsp`);
}

function listLocalProjects(folderPath) {
  const dir = folderPath || getDefaultLocalProjectsDir();
  if (!fs.existsSync(dir)) return [];

  // Auto-migrate legacy .json project files in this folder to .sbsp
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const legacyFull = path.join(dir, f);
    try {
      const parsed = JSON.parse(fs.readFileSync(legacyFull, 'utf8'));
      if (parsed && Array.isArray(parsed.scenes)) {
        const id = parsed.id || path.basename(f, '.json');
        const sbspFull = localProjectPath(dir, id);
        if (!fs.existsSync(sbspFull)) {
          fs.writeFileSync(sbspFull, encodeSbsp({ ...parsed, id }));
        }
        fs.unlinkSync(legacyFull);
      }
    } catch {
      // skip non-project json
    }
  }

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sbsp'));
  const items = [];
  for (const f of files) {
    try {
      const full = path.join(dir, f);
      const stat = fs.statSync(full);
      const { project: raw } = decodeSbsp(fs.readFileSync(full));
      const scenes = Array.isArray(raw.scenes) ? raw.scenes : [];
      const cutCount = scenes.reduce((sum, s) => sum + (Array.isArray(s.cuts) ? s.cuts.length : 0), 0);
      let previewThumb = null;
      for (const s of scenes) {
        for (const c of s.cuts || []) {
          if (c.thumbnailBase64) {
            previewThumb = c.thumbnailBase64;
            break;
          }
        }
        if (previewThumb) break;
      }
      items.push({
        id: raw.id || path.basename(f, '.sbsp'),
        title: raw.title || '無題のプロジェクト',
        sceneCount: scenes.length,
        cutCount,
        updatedAt: raw.updatedAt || stat.mtimeMs,
        thumbnailBase64: previewThumb,
      });
    } catch {
      // skip corrupted files
    }
  }
  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return items;
}

function saveLocalProject(folderPath, projectId, projectObj, extraBlends = null) {
  const fp = localProjectPath(folderPath, projectId);
  const stored = {
    ...projectObj,
    id: projectId,
    updatedAt: Date.now(),
  };

  // Preserve existing .blend files inside this .sbsp and overlay cached/new ones
  const blendsMap = new Map();
  if (fs.existsSync(fp)) {
    try {
      const prev = decodeSbsp(fs.readFileSync(fp));
      for (const [sid, buf] of prev.blends.entries()) {
        blendsMap.set(sid, buf);
      }
    } catch {
      // ignore unreadable previous file
    }
  }
  for (const sc of stored.scenes || []) {
    if (extraBlends && extraBlends.has(sc.id)) {
      blendsMap.set(sc.id, extraBlends.get(sc.id));
    } else if (sceneBlendCache.has(sc.id)) {
      blendsMap.set(sc.id, sceneBlendCache.get(sc.id));
    }
  }

  fs.writeFileSync(fp, encodeSbsp(stored, blendsMap));
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    launcherWindow.webContents.send('launcher:refresh-local');
  }
  return stored;
}

function loadLocalProject(folderPath, projectId) {
  const fp = localProjectPath(folderPath, projectId);
  if (fs.existsSync(fp)) {
    const { project, blends } = decodeSbsp(fs.readFileSync(fp));
    for (const [sid, buf] of blends.entries()) {
      sceneBlendCache.set(sid, buf);
    }
    return project;
  }
  // Legacy .json fallback
  const dir = folderPath || getDefaultLocalProjectsDir();
  const safeId = String(projectId || 'proj').replace(/[^a-zA-Z0-9_-]/g, '_');
  const legacyFp = path.join(dir, `${safeId}.json`);
  if (fs.existsSync(legacyFp)) {
    return JSON.parse(fs.readFileSync(legacyFp, 'utf8'));
  }
  throw new Error('ローカルプロジェクトが見つかりません');
}

function deleteLocalProject(folderPath, projectId) {
  const fp = localProjectPath(folderPath, projectId);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  const dir = folderPath || getDefaultLocalProjectsDir();
  const safeId = String(projectId || 'proj').replace(/[^a-zA-Z0-9_-]/g, '_');
  const legacyFp = path.join(dir, `${safeId}.json`);
  if (fs.existsSync(legacyFp)) fs.unlinkSync(legacyFp);
}

function findBackendExe() {
  const candidates = [
    path.join(__dirname, '..', 'runtime', 'bin', 'storyboard-backend.exe'),
    path.join(__dirname, '..', 'backend-rs', 'target', 'release', 'storyboard-backend.exe'),
    path.join(__dirname, '..', 'backend-rs', 'target', 'debug', 'storyboard-backend.exe'),
  ].filter((p) => fs.existsSync(p));
  if (!candidates.length) return null;
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0];
}

function startBackend() {
  if (backendProc && !backendProc.killed) return backendProc;
  const exe = findBackendExe();
  if (!exe) {
    throw new Error('Rust backend binary (storyboard-backend.exe) was not found. Run npm run build:rust first.');
  }

  const appRoot = path.join(__dirname, '..');
  const child = spawn(exe, [], {
    cwd: appRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const entry = pending.get(msg.id);
      if (entry) {
        pending.delete(msg.id);
        if (msg.ok) entry.resolve(msg.data);
        else entry.reject(new Error(msg.error || 'Backend error'));
      }
    } catch (err) {
      console.error('Failed to parse backend output:', err, trimmed);
    }
  });

  child.on('exit', () => {
    for (const [, entry] of pending) {
      entry.reject(new Error('Rust backend exited unexpectedly'));
    }
    pending.clear();
    backendProc = null;
  });

  backendProc = child;
  return child;
}

function sendBackend(cmd, params = null) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = startBackend();
    } catch (err) {
      return reject(err);
    }
    const id = nextReqId++;
    pending.set(id, { resolve, reject });
    const payload = params === null ? { id, cmd } : { id, cmd, params };
    proc.stdin.write(JSON.stringify(payload) + '\n', (err) => {
      if (err) {
        pending.delete(id);
        reject(err);
      }
    });
  });
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout);
      }
    );
  });
}

async function zipDirToFile(srcDir, outZipPath) {
  const s = srcDir.replace(/'/g, "''");
  const d = outZipPath.replace(/'/g, "''");
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath '${d}') { Remove-Item -LiteralPath '${d}' -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory('${s}', '${d}', [System.IO.Compression.CompressionLevel]::Optimal, $false)
`;
  await runPowerShell(ps);
}

async function unzipFileToDir(zipPath, dstDir) {
  const s = zipPath.replace(/'/g, "''");
  const d = dstDir.replace(/'/g, "''");
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath '${d}') { Remove-Item -LiteralPath '${d}' -Recurse -Force }
[System.IO.Compression.ZipFile]::ExtractToDirectory('${s}', '${d}')
`;
  await runPowerShell(ps);
}

async function writeSbsxArchive(projectObj, outPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbsx_save_'));
  const scenesDir = path.join(tmpDir, 'scenes');
  const thumbsDir = path.join(tmpDir, 'thumbs');
  fs.mkdirSync(scenesDir, { recursive: true });
  fs.mkdirSync(thumbsDir, { recursive: true });

  try {
    const manifestScenes = [];
    const scenes = Array.isArray(projectObj.scenes) ? projectObj.scenes : [];

    for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
      const sc = scenes[sIdx];
      const sceneLabel = `S${sIdx + 1}`;
      const blendRel = `scenes/${sceneLabel}.blend`;
      const blendAbs = path.join(tmpDir, blendRel);

      await sendBackend('export_scene_blend', {
        cuts: (sc.cuts || []).map((c, cIdx) => ({
          cutNumber: c.cutNumber || `C${String(cIdx + 1).padStart(2, '0')}`,
          frame: 1 + cIdx * 30,
          cameraId: c.cameraId ?? null,
          scene: c.sceneState,
        })),
        style: sc.renderStyle || 'freestyle',
        width: sc.renderWidth || 768,
        height: sc.renderHeight || 432,
        filepath: blendAbs,
      });

      const manifestCuts = (sc.cuts || []).map((c) => {
        let thumbFile = null;
        if (c.thumbnailBase64) {
          const safeCutId = String(c.id || 'cut').replace(/[^a-zA-Z0-9_-]/g, '_');
          thumbFile = `thumbs/${safeCutId}.png`;
          fs.writeFileSync(path.join(tmpDir, thumbFile), Buffer.from(c.thumbnailBase64, 'base64'));
        }
        return {
          id: c.id,
          cutNumber: c.cutNumber,
          cameraId: c.cameraId,
          sceneState: c.sceneState,
          thumbnailFile: thumbFile,
          detail: c.detail || '',
          dialogue: c.dialogue || '',
        };
      });

      manifestScenes.push({
        id: sc.id,
        name: sceneLabel,
        blendFile: blendRel,
        renderStyle: sc.renderStyle || 'freestyle',
        renderWidth: sc.renderWidth || 768,
        renderHeight: sc.renderHeight || 432,
        cuts: manifestCuts,
      });
    }

    const manifest = {
      format: 'sbsx',
      version: 2,
      title: projectObj.title || '無題の絵コンテプロジェクト',
      scenes: manifestScenes,
    };
    fs.writeFileSync(path.join(tmpDir, 'project.json'), JSON.stringify(manifest, null, 2), 'utf8');

    await zipDirToFile(tmpDir, outPath);
    return outPath;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function readSbsxArchive(filepath) {
  if (filepath.toLowerCase().endsWith('.json')) {
    const raw = fs.readFileSync(filepath, 'utf8');
    return JSON.parse(raw);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbsx_load_'));
  try {
    await unzipFileToDir(filepath, tmpDir);
    const manifestPath = path.join(tmpDir, 'project.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('project.json が .sbsx ファイル内に見つかりません');
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    if (manifest && manifest.kind === 'server-invite') {
      return {
        kind: 'server-invite',
        serverUrl: String(manifest.serverUrl || '').replace(/\/+$/, ''),
        inviteToken: String(manifest.inviteToken || ''),
        label: String(manifest.label || ''),
        expiresAt: Number(manifest.expiresAt || 0),
      };
    }

    const scenes = (manifest.scenes || []).map((sc) => {
      if (sc.blendFile) {
        const srcBlend = path.join(tmpDir, sc.blendFile);
        if (fs.existsSync(srcBlend)) {
          sceneBlendCache.set(sc.id, fs.readFileSync(srcBlend));
        }
      }

      const cuts = (sc.cuts || []).map((c) => {
        let thumbnailBase64 = c.thumbnailBase64 || null;
        if (!thumbnailBase64 && c.thumbnailFile) {
          const tp = path.join(tmpDir, c.thumbnailFile);
          if (fs.existsSync(tp)) {
            thumbnailBase64 = fs.readFileSync(tp).toString('base64');
          }
        }
        return {
          id: c.id,
          cutNumber: c.cutNumber,
          cameraId: c.cameraId ?? null,
          sceneState: c.sceneState,
          thumbnailBase64,
          detail: c.detail || '',
          dialogue: c.dialogue || '',
        };
      });

      return {
        id: sc.id,
        name: sc.name,
        renderStyle: sc.renderStyle || 'freestyle',
        renderWidth: sc.renderWidth || 768,
        renderHeight: sc.renderHeight || 432,
        cuts,
      };
    });

    return {
      version: manifest.version || 2,
      title: manifest.title || path.basename(filepath, path.extname(filepath)),
      scenes,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function createLauncherWindow() {
  launcherWindow = new BrowserWindow({
    width: 960,
    height: 640,
    minWidth: 860,
    minHeight: 560,
    title: 'Storyboard Studio — Project Manager',
    backgroundColor: '#111114',
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  launcherWindow.loadFile(path.join(__dirname, '..', 'dist', 'launcher.html'));

  launcherWindow.on('closed', () => {
    launcherWindow = null;
    if (boardWindow && !boardWindow.isDestroyed()) boardWindow.close();
    if (editorWindow && !editorWindow.isDestroyed()) editorWindow.close();
  });
}

function openBoardWindow(payload) {
  activeBoardPayload = payload;
  if (editorWindow && !editorWindow.isDestroyed()) {
    editorWindow.close();
  }
  if (boardWindow && !boardWindow.isDestroyed()) {
    boardWindow.show();
    boardWindow.focus();
    boardWindow.webContents.send('board:load-project', payload);
    return;
  }

  boardWindow = new BrowserWindow({
    width: 1460,
    height: 900,
    minWidth: 1080,
    minHeight: 640,
    title: `Storyboard Studio — ${payload.title || '絵コンテボード'}`,
    backgroundColor: '#131215',
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  boardWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  boardWindow.on('closed', () => {
    boardWindow = null;
    activeBoardPayload = null;
    if (editorWindow && !editorWindow.isDestroyed()) {
      editorWindow.close();
    }
    if (launcherWindow && !launcherWindow.isDestroyed()) {
      launcherWindow.show();
      launcherWindow.focus();
      launcherWindow.webContents.send('launcher:refresh-local');
    }
  });
}

function openEditorWindow(payload) {
  activeEditPayload = payload;
  if (editorWindow && !editorWindow.isDestroyed()) {
    editorWindow.show();
    editorWindow.focus();
    editorWindow.webContents.send('editor:load-cut', payload);
    return;
  }

  editorWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: `レイアウト編集 — ${payload.sceneName || 'S1'} / ${payload.cutNumber || 'C01'}`,
    backgroundColor: '#131215',
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  editorWindow.loadFile(path.join(__dirname, '..', 'dist', 'editor.html'));

  editorWindow.on('closed', () => {
    const closedCutId = activeEditPayload ? activeEditPayload.cutId : null;
    editorWindow = null;
    activeEditPayload = null;
    if (boardWindow && !boardWindow.isDestroyed() && closedCutId) {
      boardWindow.webContents.send('board:editor-closed', { cutId: closedCutId });
    }
  });
}

function compareSemver(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

async function checkForAppUpdates() {
  const current = app.getVersion();
  const repo = 'sanume474/storyboard-studio';
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `StoryboardStudio/${current}`,
      },
    });
    if (!res.ok) return { available: false, currentVersion: current };
    const releases = await res.json();
    if (!Array.isArray(releases) || !releases.length) {
      return { available: false, currentVersion: current };
    }
    const latest = releases.find((r) => !r.draft) || releases[0];
    if (!latest || !latest.tag_name) return { available: false, currentVersion: current };
    const latestVer = String(latest.tag_name).replace(/^v/i, '');
    const available = compareSemver(latestVer, current) > 0;
    return {
      available,
      currentVersion: current,
      latestVersion: latestVer,
      releaseUrl: latest.html_url || `https://github.com/${repo}/releases`,
      prerelease: Boolean(latest.prerelease),
    };
  } catch {
    return { available: false, currentVersion: current };
  }
}

// Frameless Window Controls
ipcMain.handle('win:minimize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.minimize();
});
ipcMain.handle('win:toggleMaximize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.handle('win:close', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.close();
});

// Blender & Backend IPC
ipcMain.handle('blender:status', () => sendBackend('status'));
ipcMain.handle('blender:restart', () => sendBackend('restart'));
ipcMain.handle('blender:render', (_event, req) => sendBackend('render', req));

ipcMain.handle('blender:syncSceneBlend', async (_event, req) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbs_blend_'));
  try {
    const safeId = (req.sceneId || 'scene').replace(/[^a-zA-Z0-9_-]/g, '_');
    const tmpPath = path.join(tmpDir, `${safeId}.blend`);
    await sendBackend('export_scene_blend', {
      cuts: req.cuts,
      style: req.style,
      width: req.width,
      height: req.height,
      filepath: tmpPath,
    });
    if (fs.existsSync(tmpPath)) {
      const blendBuf = fs.readFileSync(tmpPath);
      sceneBlendCache.set(req.sceneId, blendBuf);

      // Immediately pack the updated .blend into the currently open local .sbsp file
      if (activeBoardPayload && activeBoardPayload.mode === 'local' && activeBoardPayload.projectId) {
        const fp = localProjectPath(activeBoardPayload.folderPath, activeBoardPayload.projectId);
        if (fs.existsSync(fp)) {
          try {
            const existing = decodeSbsp(fs.readFileSync(fp));
            existing.blends.set(req.sceneId, blendBuf);
            fs.writeFileSync(fp, encodeSbsp(existing.project, existing.blends));
          } catch {
            // next saveLocalProject will also pack sceneBlendCache
          }
        }
      }
    }
    return { ok: true, filepath: 'embedded://.sbsp' };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// Project Manager & Local Library IPC
ipcMain.handle('local:listFolders', () => readLocalFolders());
ipcMain.handle('local:createFolder', (_event, name) => createLocalFolderByName(name));
ipcMain.handle('app:getInfo', () => ({
  version: app.getVersion(),
  localAppDataDir: getLocalAppDataDir(),
}));
ipcMain.handle('app:checkUpdate', () => checkForAppUpdates());
ipcMain.handle('app:openExternal', (_event, targetUrl) => {
  if (typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl)) {
    void shell.openExternal(targetUrl);
  }
  return { ok: true };
});
ipcMain.handle('settings:get', () => readAppSettings());
ipcMain.handle('settings:save', (_event, patch) => writeAppSettings(patch));

ipcMain.handle('local:pickFolderDialog', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || launcherWindow;
  const res = await dialog.showOpenDialog(win, {
    title: 'プロジェクトフォルダを選択',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  const folderPath = path.resolve(res.filePaths[0]);
  return {
    canceled: false,
    folderPath,
    defaultName: path.basename(folderPath) || folderPath,
  };
});
ipcMain.handle('local:addFolder', (_event, { folderPath, displayName }) =>
  addExistingLocalFolder(folderPath, displayName)
);
ipcMain.handle('local:renameFolder', (_event, { folderId, newName }) =>
  renameLocalFolder(folderId, newName)
);
ipcMain.handle('local:getFolderInfo', (_event, folderPath) => getLocalFolderInfo(folderPath));
ipcMain.handle('local:openFolderInExplorer', (_event, folderPath) => {
  if (folderPath && fs.existsSync(folderPath)) shell.openPath(folderPath);
  return { ok: true };
});
ipcMain.handle('local:duplicateFolder', (_event, folderId) => duplicateLocalFolder(folderId));
ipcMain.handle('local:backupFolder', async (event, { folderPath, folderName }) => {
  const win = BrowserWindow.fromWebContents(event.sender) || launcherWindow;
  const safe = String(folderName || 'projects').replace(/[\\/:*?"<>|]/g, '_');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const res = await dialog.showSaveDialog(win, {
    title: 'プロジェクトフォルダをバックアップ',
    defaultPath: `${safe}_backup_${stamp}.zip`,
    filters: [{ name: 'ZIP アーカイブ (*.zip)', extensions: ['zip'] }],
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  let targetPath = res.filePath;
  if (!targetPath.toLowerCase().endsWith('.zip')) targetPath += '.zip';
  await zipDirToFile(folderPath, targetPath);
  return { canceled: false, filepath: targetPath };
});
ipcMain.handle('local:pickFolder', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || launcherWindow;
  const res = await dialog.showOpenDialog(win, {
    title: 'プロジェクトフォルダを選択',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  const folder = addExistingLocalFolder(res.filePaths[0]);
  return { canceled: false, folder };
});
ipcMain.handle('local:removeFolder', (_event, folderId) => {
  const ok = removeLocalFolder(folderId);
  return { ok };
});
ipcMain.handle('local:list', (_event, folderPath) => listLocalProjects(folderPath));
ipcMain.handle('local:save', (_event, { folderPath, projectId, project }) =>
  saveLocalProject(folderPath, projectId, project)
);
ipcMain.handle('local:load', (_event, { folderPath, projectId }) =>
  loadLocalProject(folderPath, projectId)
);
ipcMain.handle('local:delete', (_event, { folderPath, projectId }) => {
  deleteLocalProject(folderPath, projectId);
  return { ok: true };
});
ipcMain.handle('local:rename', (_event, { folderPath, projectId, newTitle }) => {
  const proj = loadLocalProject(folderPath, projectId);
  proj.title = String(newTitle || '').trim() || proj.title;
  return saveLocalProject(folderPath, projectId, proj);
});
ipcMain.handle('local:duplicate', (_event, { folderPath, projectId }) => {
  const srcFp = localProjectPath(folderPath, projectId);
  let srcBlends = new Map();
  let proj;
  if (fs.existsSync(srcFp)) {
    const decoded = decodeSbsp(fs.readFileSync(srcFp));
    proj = decoded.project;
    srcBlends = decoded.blends;
  } else {
    proj = loadLocalProject(folderPath, projectId);
  }
  const newId = 'local_' + Math.random().toString(36).slice(2, 8);
  const copy = {
    ...proj,
    id: newId,
    title: `${proj.title || 'プロジェクト'} のコピー`,
  };
  return saveLocalProject(folderPath, newId, copy, srcBlends);
});
ipcMain.handle('local:reveal', (_event, { folderPath, projectId }) => {
  const fp = localProjectPath(folderPath, projectId);
  if (fs.existsSync(fp)) shell.showItemInFolder(fp);
  else if (folderPath && fs.existsSync(folderPath)) shell.openPath(folderPath);
  return { ok: true };
});

ipcMain.handle('launcher:openBoard', (_event, payload) => {
  openBoardWindow(payload);
  return { ok: true };
});

ipcMain.handle('launcher:focus', () => {
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    launcherWindow.show();
    launcherWindow.focus();
    launcherWindow.webContents.send('launcher:refresh-local');
  }
  return { ok: true };
});

ipcMain.handle('board:getInitialProject', () => activeBoardPayload);

// Multi-window Editor Sync IPC
ipcMain.handle('editor:open', (_event, payload) => {
  openEditorWindow(payload);
  return { ok: true };
});

ipcMain.handle('editor:getInitialCut', () => activeEditPayload);

ipcMain.handle('editor:syncCut', (_event, update) => {
  if (activeEditPayload && activeEditPayload.cutId === update.cutId) {
    activeEditPayload = { ...activeEditPayload, ...update };
  }
  if (editorWindow && !editorWindow.isDestroyed() && update.sceneName && update.cutNumber) {
    editorWindow.setTitle(`レイアウト編集 — ${update.sceneName} / ${update.cutNumber}`);
  }
  if (boardWindow && !boardWindow.isDestroyed()) {
    boardWindow.webContents.send('board:cut-updated', update);
  }
  return { ok: true };
});

ipcMain.handle('editor:updateMeta', (_event, meta) => {
  if (activeEditPayload && activeEditPayload.cutId === meta.cutId) {
    activeEditPayload = {
      ...activeEditPayload,
      sceneId: meta.sceneId,
      sceneName: meta.sceneName,
      cutNumber: meta.cutNumber,
      frame: meta.frame,
    };
  }
  if (editorWindow && !editorWindow.isDestroyed()) {
    editorWindow.setTitle(`レイアウト編集 — ${meta.sceneName} / ${meta.cutNumber}`);
    editorWindow.webContents.send('editor:meta-updated', meta);
  }
  return { ok: true };
});

// .sbsx Export / Import (owned by Project Manager)
ipcMain.handle('project:saveSbsx', async (event, { project, defaultName }) => {
  const win = BrowserWindow.fromWebContents(event.sender) || launcherWindow;
  const res = await dialog.showSaveDialog(win, {
    title: '.sbsx プロジェクトとして書き出し',
    defaultPath: defaultName || 'storyboard_project.sbsx',
    filters: [{ name: 'Storyboard Studio Project (*.sbsx)', extensions: ['sbsx'] }],
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  let targetPath = res.filePath;
  if (!targetPath.toLowerCase().endsWith('.sbsx')) targetPath += '.sbsx';
  await writeSbsxArchive(project, targetPath);
  return { canceled: false, filepath: targetPath };
});

ipcMain.handle('project:loadSbsx', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || launcherWindow;
  const res = await dialog.showOpenDialog(win, {
    title: '.sbsx プロジェクトを読み込み',
    properties: ['openFile'],
    filters: [
      { name: 'Storyboard Studio Project (*.sbsx)', extensions: ['sbsx'] },
      { name: 'Legacy JSON Project (*.json)', extensions: ['json'] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  const filepath = res.filePaths[0];
  const parsed = await readSbsxArchive(filepath);
  if (parsed && parsed.kind === 'server-invite') {
    return { canceled: false, filepath, kind: 'server-invite', invite: parsed };
  }
  return { canceled: false, filepath, kind: 'project', project: parsed };
});

ipcMain.handle('project:openSbsxPath', async (_event, filepath) => {
  const parsed = await readSbsxArchive(filepath);
  if (parsed && parsed.kind === 'server-invite') {
    return { filepath, kind: 'server-invite', invite: parsed };
  }
  return { filepath, kind: 'project', project: parsed };
});

ipcMain.handle('project:openSbspPath', (_event, filepath) => {
  const resolved = path.resolve(filepath);
  if (!fs.existsSync(resolved)) {
    throw new Error('プロジェクトファイル (.sbsp) が見つかりません');
  }
  const { project, blends } = decodeSbsp(fs.readFileSync(resolved));
  for (const [sid, buf] of blends.entries()) {
    sceneBlendCache.set(sid, buf);
  }
  const folderPath = path.dirname(resolved);
  const projectId = path.basename(resolved, path.extname(resolved));
  return { filepath: resolved, folderPath, projectId, project };
});

ipcMain.handle('project:consumeStartupFile', () => {
  const fp = pendingOpenFilePath;
  pendingOpenFilePath = null;
  return fp;
});

app.whenReady().then(() => {
  try {
    startBackend();
  } catch (err) {
    console.error(err);
  }
  createLauncherWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createLauncherWindow();
  });
});

app.on('before-quit', () => {
  if (backendProc && !backendProc.killed) {
    try {
      backendProc.stdin.write(JSON.stringify({ id: 0, cmd: 'quit' }) + '\n');
    } catch (_) {}
    setTimeout(() => {
      if (backendProc && !backendProc.killed) {
        backendProc.kill();
      }
    }, 500);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
