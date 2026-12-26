import type {
  CloudAccount,
  CloudProjectMeta,
  CutEntry,
  CutLock,
  ProjectData,
  RenderStyle,
  SceneData,
  SceneEntry,
} from './types';

export interface OnlineUser {
  userId: string;
  userName: string;
  color: string;
}

export interface CloudCallbacks {
  onConnectionChange: (connected: boolean, projectId: string | null) => void;
  onInit: (project: ProjectData | null, locks: Record<string, CutLock>, users: OnlineUser[]) => void;
  onPresence: (users: OnlineUser[]) => void;
  onLocksUpdated: (locks: Record<string, CutLock>) => void;
  onLockDenied: (cutId: string, holder: CutLock) => void;
  onCutTextUpdated: (cutId: string, detail: string, dialogue: string) => void;
  onCut3DUpdated: (msg: {
    cutId: string;
    cameraId: string | null;
    sceneState: SceneData;
    renderStyle: RenderStyle;
    renderWidth: number;
    renderHeight: number;
    thumbnailBase64?: string;
  }) => void;
  onTitleUpdated: (title: string) => void;
  onStructureUpdated: (project: ProjectData, byUserId: string) => void;
  onError: (message: string) => void;
}

export class CloudClient {
  private serverUrl = 'http://127.0.0.1:8765';
  private authToken = '';
  private account: CloudAccount | null = null;
  private projectId: string | null = null;
  private ws: WebSocket | null = null;
  private cb: CloudCallbacks;
  private reconnectTimer: number | null = null;
  private manualDisconnect = false;

  constructor(cb: CloudCallbacks) {
    this.cb = cb;
    try {
      const savedUrl = localStorage.getItem('sbs.cloudUrl');
      if (savedUrl) this.serverUrl = savedUrl;
      const savedAcc = localStorage.getItem('sbs.account');
      if (savedAcc) this.account = JSON.parse(savedAcc) as CloudAccount;
    } catch {
      // ignore storage errors
    }
  }

  public getServerUrl(): string {
    return this.serverUrl;
  }

  public setServerUrl(url: string): void {
    this.serverUrl = url.replace(/\/+$/, '');
    try {
      localStorage.setItem('sbs.cloudUrl', this.serverUrl);
    } catch {
      // ignore
    }
  }

  public setAuthToken(token: string): void {
    this.authToken = token;
  }

  public getAccount(): CloudAccount | null {
    return this.account;
  }

  public getProjectId(): string | null {
    return this.projectId;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public async listAccounts(): Promise<CloudAccount[]> {
    const res = await fetch(`${this.serverUrl}/api/accounts`);
    if (!res.ok) throw new Error(`サーバー接続エラー (${res.status})`);
    const data = (await res.json()) as { accounts: CloudAccount[] };
    return data.accounts || [];
  }

  public async loginDummyAccount(name: string): Promise<CloudAccount> {
    const res = await fetch(`${this.serverUrl}/api/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error(`アカウント作成エラー (${res.status})`);
    const data = (await res.json()) as { account: CloudAccount };
    this.account = data.account;
    try {
      localStorage.setItem('sbs.account', JSON.stringify(this.account));
    } catch {
      // ignore
    }
    return this.account;
  }

  public selectAccount(acc: CloudAccount): void {
    this.account = acc;
    try {
      localStorage.setItem('sbs.account', JSON.stringify(acc));
    } catch {
      // ignore
    }
  }

  public async listProjects(): Promise<CloudProjectMeta[]> {
    const res = await fetch(`${this.serverUrl}/api/projects`, {
      headers: this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {},
    });
    if (!res.ok) throw new Error(`プロジェクト一覧取得エラー (${res.status})`);
    const data = (await res.json()) as { projects: CloudProjectMeta[] };
    return data.projects || [];
  }

  public async createProject(title: string, initialProject?: ProjectData): Promise<CloudProjectMeta> {
    const acc = this.account;
    const res = await fetch(`${this.serverUrl}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {}),
      },
      body: JSON.stringify({
        title,
        ownerId: acc?.id || 'anon',
        ownerName: acc?.name || 'Guest',
        initialProject,
      }),
    });
    if (!res.ok) throw new Error(`プロジェクト作成エラー (${res.status})`);
    const data = (await res.json()) as { project: CloudProjectMeta };
    return data.project;
  }

  public async deleteProject(projectId: string): Promise<void> {
    const res = await fetch(`${this.serverUrl}/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
      headers: this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {},
    });
    if (!res.ok) throw new Error(`プロジェクト削除エラー (${res.status})`);
  }

  public connectRoom(projectId: string): void {
    if (!this.account) {
      this.cb.onError('先に仮アカウントでログインしてください');
      return;
    }
    this.disconnect();
    this.manualDisconnect = false;
    this.projectId = projectId;
    this.openSocket();
  }

  public disconnect(): void {
    this.manualDisconnect = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.projectId = null;
    this.cb.onConnectionChange(false, null);
  }

  private openSocket(): void {
    if (!this.account || !this.projectId) return;
    const wsBase = this.serverUrl.replace(/^http/, 'ws');
    const qs = new URLSearchParams({
      userId: this.account.id,
      userName: this.account.name,
      color: this.account.color,
    });
    if (this.authToken) qs.set('token', this.authToken);
    const url = `${wsBase}/ws/projects/${encodeURIComponent(this.projectId)}?${qs.toString()}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.cb.onConnectionChange(true, this.projectId);
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        this.handleMessage(msg);
      } catch {
        // ignore malformed JSON
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.cb.onConnectionChange(false, this.projectId);
      if (!this.manualDisconnect && this.projectId) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.openSocket();
        }, 2500);
      }
    };

    ws.onerror = () => {
      // onclose will trigger reconnect
    };
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const type = String(msg.type || '');
    if (type === 'init') {
      this.cb.onInit(
        (msg.project as ProjectData | null) || null,
        (msg.locks as Record<string, CutLock>) || {},
        (msg.users as OnlineUser[]) || []
      );
    } else if (type === 'presence') {
      this.cb.onPresence((msg.users as OnlineUser[]) || []);
    } else if (type === 'locks_updated') {
      this.cb.onLocksUpdated((msg.locks as Record<string, CutLock>) || {});
    } else if (type === 'lock_denied') {
      this.cb.onLockDenied(String(msg.cutId || ''), msg.holder as CutLock);
    } else if (type === 'cut_text_updated') {
      this.cb.onCutTextUpdated(String(msg.cutId || ''), String(msg.detail || ''), String(msg.dialogue || ''));
    } else if (type === 'cut_3d_updated') {
      this.cb.onCut3DUpdated({
        cutId: String(msg.cutId || ''),
        cameraId: (msg.cameraId as string | null) ?? null,
        sceneState: msg.sceneState as SceneData,
        renderStyle: (msg.renderStyle as RenderStyle) || 'freestyle',
        renderWidth: Number(msg.renderWidth || 768),
        renderHeight: Number(msg.renderHeight || 432),
        thumbnailBase64: typeof msg.thumbnailBase64 === 'string' ? msg.thumbnailBase64 : undefined,
      });
    } else if (type === 'title_updated') {
      this.cb.onTitleUpdated(String(msg.title || ''));
    } else if (type === 'structure_updated') {
      this.cb.onStructureUpdated(msg.project as ProjectData, String(msg.byUserId || ''));
    } else if (type === 'error') {
      this.cb.onError(String(msg.message || 'サーバーエラー'));
    }
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public lockCut(cutId: string): void {
    this.send({ type: 'lock_cut', cutId });
  }

  public unlockCut(cutId: string): void {
    this.send({ type: 'unlock_cut', cutId });
  }

  public sendCutText(cutId: string, detail: string, dialogue: string): void {
    this.send({ type: 'update_cut_text', cutId, detail, dialogue });
  }

  public sendCut3D(payload: {
    cutId: string;
    cameraId: string | null;
    renderStyle: RenderStyle;
    renderWidth: number;
    renderHeight: number;
    sceneState: SceneData;
    thumbnailBase64?: string | null;
  }): void {
    this.send({ type: 'update_cut_3d', ...payload });
  }

  public sendTitle(title: string): void {
    this.send({ type: 'update_title', title });
  }

  public sendAddScene(scene: SceneEntry): void {
    this.send({ type: 'add_scene', scene });
  }

  public sendDeleteScene(sceneId: string): void {
    this.send({ type: 'delete_scene', sceneId });
  }

  public sendAddCut(sceneId: string, cut: CutEntry, insertIndex?: number): void {
    this.send({ type: 'add_cut', sceneId, cut, insertIndex });
  }

  public sendDeleteCut(cutId: string): void {
    this.send({ type: 'delete_cut', cutId });
  }

  public sendMoveCut(cutId: string, toSceneId: string, toIndex: number): void {
    this.send({ type: 'move_cut', cutId, toSceneId, toIndex });
  }
}
