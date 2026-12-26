const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('storyboardAPI', {
  // Frameless Window Controls
  minimizeWindow: () => ipcRenderer.invoke('win:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('win:toggleMaximize'),
  closeWindow: () => ipcRenderer.invoke('win:close'),

  // App Info & Settings (%LOCALAPPDATA%\Storyboard Studio)
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  checkAppUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  openExternalUrl: (url) => ipcRenderer.invoke('app:openExternal', url),
  getAppSettings: () => ipcRenderer.invoke('settings:get'),
  saveAppSettings: (patch) => ipcRenderer.invoke('settings:save', patch),

  // Blender
  getBlenderStatus: () => ipcRenderer.invoke('blender:status'),
  restartBlender: () => ipcRenderer.invoke('blender:restart'),
  renderScene: (req) => ipcRenderer.invoke('blender:render', req),
  syncSceneBlend: (req) => ipcRenderer.invoke('blender:syncSceneBlend', req),

  // Local Project Library & Project Manager
  listLocalFolders: () => ipcRenderer.invoke('local:listFolders'),
  createLocalFolder: (name) => ipcRenderer.invoke('local:createFolder', name),
  pickLocalFolderDialog: () => ipcRenderer.invoke('local:pickFolderDialog'),
  addLocalFolder: (folderPath, displayName) =>
    ipcRenderer.invoke('local:addFolder', { folderPath, displayName }),
  renameLocalFolder: (folderId, newName) =>
    ipcRenderer.invoke('local:renameFolder', { folderId, newName }),
  getLocalFolderInfo: (folderPath) => ipcRenderer.invoke('local:getFolderInfo', folderPath),
  openLocalFolderInExplorer: (folderPath) => ipcRenderer.invoke('local:openFolderInExplorer', folderPath),
  duplicateLocalFolder: (folderId) => ipcRenderer.invoke('local:duplicateFolder', folderId),
  backupLocalFolder: (folderPath, folderName) =>
    ipcRenderer.invoke('local:backupFolder', { folderPath, folderName }),
  pickLocalFolder: () => ipcRenderer.invoke('local:pickFolder'),
  removeLocalFolder: (folderId) => ipcRenderer.invoke('local:removeFolder', folderId),
  listLocalProjects: (folderPath) => ipcRenderer.invoke('local:list', folderPath),
  saveLocalProject: (folderPath, projectId, project) =>
    ipcRenderer.invoke('local:save', { folderPath, projectId, project }),
  loadLocalProject: (folderPath, projectId) =>
    ipcRenderer.invoke('local:load', { folderPath, projectId }),
  deleteLocalProject: (folderPath, projectId) =>
    ipcRenderer.invoke('local:delete', { folderPath, projectId }),
  renameLocalProject: (folderPath, projectId, newTitle) =>
    ipcRenderer.invoke('local:rename', { folderPath, projectId, newTitle }),
  duplicateLocalProject: (folderPath, projectId) =>
    ipcRenderer.invoke('local:duplicate', { folderPath, projectId }),
  revealLocalProject: (folderPath, projectId) =>
    ipcRenderer.invoke('local:reveal', { folderPath, projectId }),
  openBoardWindow: (payload) => ipcRenderer.invoke('launcher:openBoard', payload),
  focusLauncher: () => ipcRenderer.invoke('launcher:focus'),
  getInitialBoardProject: () => ipcRenderer.invoke('board:getInitialProject'),

  // Editor Window Sync
  openEditor: (payload) => ipcRenderer.invoke('editor:open', payload),
  getInitialCut: () => ipcRenderer.invoke('editor:getInitialCut'),
  syncCutToBoard: (update) => ipcRenderer.invoke('editor:syncCut', update),
  updateEditorMeta: (meta) => ipcRenderer.invoke('editor:updateMeta', meta),

  // .sbsx / .sbsp Import, Export & Direct Open
  saveProjectSbsx: (project, defaultName) => ipcRenderer.invoke('project:saveSbsx', { project, defaultName }),
  loadProjectSbsx: () => ipcRenderer.invoke('project:loadSbsx'),
  openProjectSbsxPath: (filepath) => ipcRenderer.invoke('project:openSbsxPath', filepath),
  openProjectSbspPath: (filepath) => ipcRenderer.invoke('project:openSbspPath', filepath),
  consumeStartupFile: () => ipcRenderer.invoke('project:consumeStartupFile'),

  // Events
  onLauncherRefreshLocal: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('launcher:refresh-local', listener);
    return () => ipcRenderer.removeListener('launcher:refresh-local', listener);
  },
  onLauncherOpenSbsx: (cb) => {
    const listener = (_event, filepath) => cb(filepath);
    ipcRenderer.on('launcher:open-sbsx', listener);
    return () => ipcRenderer.removeListener('launcher:open-sbsx', listener);
  },
  onBoardLoadProject: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('board:load-project', listener);
    return () => ipcRenderer.removeListener('board:load-project', listener);
  },
  onBoardCutUpdated: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('board:cut-updated', listener);
    return () => ipcRenderer.removeListener('board:cut-updated', listener);
  },
  onBoardEditorClosed: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('board:editor-closed', listener);
    return () => ipcRenderer.removeListener('board:editor-closed', listener);
  },
  onEditorLoadCut: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('editor:load-cut', listener);
    return () => ipcRenderer.removeListener('editor:load-cut', listener);
  },
  onEditorMetaUpdated: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('editor:meta-updated', listener);
    return () => ipcRenderer.removeListener('editor:meta-updated', listener);
  },
});
