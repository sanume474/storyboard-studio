export type RenderStyle = 'workbench' | 'freestyle';
export type ActorPose = 'stand' | 'sit';
export type PropKind = 'table' | 'chair' | 'sofa' | 'bed' | 'box';

export interface CollectionItem {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  collapsed?: boolean;
}

export interface CameraItem {
  id: string;
  name: string;
  x: number;
  y: number;
  height: number;
  rot: number;
  tilt: number;
  roll: number;
  focal: number;
  sensorWidth: number;
  collectionId?: string;
  visible?: boolean;
  locked?: boolean;
}

export interface ActorItem {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  height: number;
  pose: ActorPose;
  collectionId?: string;
  visible?: boolean;
  locked?: boolean;
}

export interface WallItem {
  id: string;
  name?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  height: number;
  thickness: number;
  collectionId?: string;
  visible?: boolean;
  locked?: boolean;
}

export interface PropItem {
  id: string;
  name: string;
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  rot: number;
  width: number;
  depth: number;
  height: number;
  collectionId?: string;
  visible?: boolean;
  locked?: boolean;
}

export interface SceneData {
  collections: CollectionItem[];
  cameras: CameraItem[];
  actors: ActorItem[];
  walls: WallItem[];
  props: PropItem[];
}

export interface CutEntry {
  id: string;
  cutNumber: string;
  cameraId: string | null;
  sceneState: SceneData;
  thumbnailBase64: string | null;
  detail: string;
  dialogue: string;
}

export interface SceneEntry {
  id: string;
  name: string;
  renderStyle: RenderStyle;
  renderWidth: number;
  renderHeight: number;
  cuts: CutEntry[];
}

export interface ProjectData {
  version: number;
  title: string;
  scenes: SceneEntry[];
}

export interface EditorCutPayload {
  sceneId: string;
  sceneName: string;
  cutId: string;
  cutNumber: string;
  frame: number;
  cameraId: string | null;
  renderStyle: RenderStyle;
  renderWidth: number;
  renderHeight: number;
  sceneState: SceneData;
  thumbnailBase64: string | null;
}

export interface EditorCutUpdate {
  sceneId: string;
  sceneName?: string;
  cutId: string;
  cutNumber?: string;
  frame?: number;
  cameraId: string | null;
  renderStyle: RenderStyle;
  renderWidth: number;
  renderHeight: number;
  sceneState: SceneData;
  thumbnailBase64?: string | null;
}

export type SelectedRef =
  | { type: 'camera'; id: string }
  | { type: 'actor'; id: string }
  | { type: 'wall'; id: string }
  | { type: 'prop'; id: string }
  | null;

export interface RenderRequest {
  scene: SceneData;
  cameraId: string | null;
  style: RenderStyle;
  width: number;
  height: number;
}

export interface RenderResponse {
  imageBase64: string;
  width: number;
  height: number;
  elapsedMs: number;
}

export interface ExportBlendResult {
  canceled: boolean;
  filepath?: string;
}

export interface ExportSceneBlendPayload {
  sceneName: string;
  style: RenderStyle;
  width: number;
  height: number;
  cuts: {
    cutNumber: string;
    frame: number;
    cameraId: string | null;
    scene: SceneData;
  }[];
}

export interface BlenderStatus {
  running: boolean;
  blenderPath: string | null;
  workerPath: string | null;
  blenderVersion: string | null;
  lastError: string | null;
}

export interface ProjectSaveResult {
  canceled: boolean;
  filepath?: string;
}

export interface ServerInviteData {
  kind: 'server-invite';
  serverUrl: string;
  inviteToken: string;
  label?: string;
  expiresAt?: number;
}

export interface ProjectLoadSbsxResult {
  canceled: boolean;
  filepath?: string;
  kind?: 'project' | 'server-invite';
  project?: ProjectData;
  invite?: ServerInviteData;
}

export interface SyncSceneBlendPayload {
  sceneId: string;
  style: RenderStyle;
  width: number;
  height: number;
  cuts: {
    cutNumber: string;
    frame: number;
    cameraId: string | null;
    scene: SceneData;
  }[];
}

export interface CloudAccount {
  id: string;
  name: string;
  color: string;
}

export interface CloudProjectMeta {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  sceneCount?: number;
  cutCount?: number;
  thumbnailBase64?: string | null;
  updatedAt: number;
}

export interface CutLock {
  cutId: string;
  userId: string;
  userName: string;
  color: string;
}

export interface EditorMetaUpdate {
  cutId: string;
  sceneId: string;
  sceneName: string;
  cutNumber: string;
  frame: number;
}

export interface LocalFolderEntry {
  id: string;
  name: string;
  path: string;
}

export interface LocalFolderInfo {
  path: string;
  projectCount: number;
  createdAt: number | null;
  updatedAt: number | null;
}

export interface LocalProjectMeta {
  id: string;
  title: string;
  sceneCount: number;
  cutCount: number;
  updatedAt: number;
  thumbnailBase64: string | null;
}

export interface CloudProfileEntry {
  id: string;
  serverUrl: string;
  token?: string;
  account: CloudAccount;
}

export interface AppSettings {
  activeMode: 'local' | 'cloud';
  activeFolderId: string;
  cloudProfiles: CloudProfileEntry[];
  activeProfileId: string | null;
  cardScale: '1' | '2' | '3';
  viewMode: 'grid' | 'list';
  sortProjBy: 'date' | 'name';
  sortLibAsc: boolean;
  sidebarCollapsed: boolean;
}

export interface BoardLaunchPayload {
  mode: 'local' | 'cloud';
  projectId: string;
  folderPath?: string;
  title: string;
  project?: ProjectData;
  serverUrl?: string;
  authToken?: string;
  account?: CloudAccount;
}

export interface AppUpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  prerelease?: boolean;
}

export interface StoryboardAPI {
  minimizeWindow: () => Promise<void>;
  toggleMaximizeWindow: () => Promise<void>;
  closeWindow: () => Promise<void>;
  getAppInfo: () => Promise<{ version: string; localAppDataDir: string }>;
  checkAppUpdate: () => Promise<AppUpdateInfo>;
  openExternalUrl: (url: string) => Promise<{ ok: boolean }>;
  getAppSettings: () => Promise<AppSettings>;
  saveAppSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  getBlenderStatus: () => Promise<BlenderStatus>;
  restartBlender: () => Promise<BlenderStatus>;
  renderScene: (req: RenderRequest) => Promise<RenderResponse>;
  syncSceneBlend: (req: SyncSceneBlendPayload) => Promise<{ ok: boolean; filepath: string }>;
  listLocalFolders: () => Promise<LocalFolderEntry[]>;
  createLocalFolder: (name: string) => Promise<LocalFolderEntry>;
  pickLocalFolderDialog: () => Promise<{ canceled: boolean; folderPath?: string; defaultName?: string }>;
  addLocalFolder: (folderPath: string, displayName: string) => Promise<LocalFolderEntry>;
  renameLocalFolder: (folderId: string, newName: string) => Promise<LocalFolderEntry | null>;
  getLocalFolderInfo: (folderPath: string) => Promise<LocalFolderInfo>;
  openLocalFolderInExplorer: (folderPath: string) => Promise<{ ok: boolean }>;
  duplicateLocalFolder: (folderId: string) => Promise<LocalFolderEntry>;
  backupLocalFolder: (folderPath: string, folderName: string) => Promise<{ canceled: boolean; filepath?: string }>;
  pickLocalFolder: () => Promise<{ canceled: boolean; folder?: LocalFolderEntry }>;
  removeLocalFolder: (folderId: string) => Promise<{ ok: boolean }>;
  listLocalProjects: (folderPath?: string) => Promise<LocalProjectMeta[]>;
  saveLocalProject: (folderPath: string | undefined, projectId: string, project: ProjectData) => Promise<ProjectData>;
  loadLocalProject: (folderPath: string | undefined, projectId: string) => Promise<ProjectData>;
  deleteLocalProject: (folderPath: string | undefined, projectId: string) => Promise<{ ok: boolean }>;
  renameLocalProject: (folderPath: string | undefined, projectId: string, newTitle: string) => Promise<ProjectData>;
  duplicateLocalProject: (folderPath: string | undefined, projectId: string) => Promise<ProjectData>;
  revealLocalProject: (folderPath: string | undefined, projectId: string) => Promise<{ ok: boolean }>;
  openBoardWindow: (payload: BoardLaunchPayload) => Promise<{ ok: boolean }>;
  focusLauncher: () => Promise<{ ok: boolean }>;
  getInitialBoardProject: () => Promise<BoardLaunchPayload | null>;
  openEditor: (payload: EditorCutPayload) => Promise<{ ok: boolean }>;
  getInitialCut: () => Promise<EditorCutPayload | null>;
  syncCutToBoard: (update: EditorCutUpdate) => Promise<{ ok: boolean }>;
  updateEditorMeta: (meta: EditorMetaUpdate) => Promise<{ ok: boolean }>;
  saveProjectSbsx: (project: ProjectData, defaultName: string) => Promise<ProjectSaveResult>;
  loadProjectSbsx: () => Promise<ProjectLoadSbsxResult>;
  openProjectSbsxPath: (
    filepath: string
  ) => Promise<{ filepath: string; kind?: 'project' | 'server-invite'; project?: ProjectData; invite?: ServerInviteData }>;
  openProjectSbspPath: (
    filepath: string
  ) => Promise<{ filepath: string; folderPath: string; projectId: string; project: ProjectData }>;
  consumeStartupFile: () => Promise<string | null>;
  onLauncherRefreshLocal: (cb: () => void) => () => void;
  onLauncherOpenSbsx: (cb: (filepath: string) => void) => () => void;
  onBoardLoadProject: (cb: (payload: BoardLaunchPayload) => void) => () => void;
  onBoardCutUpdated: (cb: (update: EditorCutUpdate) => void) => () => void;
  onBoardEditorClosed: (cb: (data: { cutId: string }) => void) => () => void;
  onEditorLoadCut: (cb: (payload: EditorCutPayload) => void) => () => void;
  onEditorMetaUpdated: (cb: (meta: EditorMetaUpdate) => void) => () => void;
}

declare global {
  interface Window {
    storyboardAPI?: StoryboardAPI;
  }
}
