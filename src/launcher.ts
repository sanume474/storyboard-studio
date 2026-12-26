import './launcher.css';
import { createInitialProject, uid } from './defaults';
import { initWindowControls } from './winControls';
import type {
  AppSettings,
  CloudAccount,
  CloudProfileEntry,
  CloudProjectMeta,
  LocalFolderEntry,
  LocalProjectMeta,
  ProjectData,
  ServerInviteData,
} from './types';

type Mode = 'local' | 'cloud';

let activeMode: Mode = 'local';
let folders: LocalFolderEntry[] = [];
let activeFolderId = 'default';
let localProjects: LocalProjectMeta[] = [];

let cloudProfiles: CloudProfileEntry[] = [];
let activeProfileId: string | null = null;
let cloudProjects: CloudProjectMeta[] = [];
let cloudError: string | null = null;

let selectedProjectId: string | null = null;
let cardScale: '1' | '2' | '3' = '2';
let viewMode: 'grid' | 'list' = 'grid';
let sortProjBy: 'date' | 'name' = 'date';
let sortLibAsc = true;
let libQuery = '';
let projQuery = '';

let ctxTargetId: string | null = null;
let detailTargetId: string | null = null;
let toastTimer: number | null = null;

const colsBySlider: Record<string, number> = { '1': 4, '2': 3, '3': 2 };

function applyCardScale(scale: '1' | '2' | '3'): void {
  cardScale = scale === '1' || scale === '3' ? scale : '2';
  el.cardSizeSlider.value = cardScale;
  document.documentElement.style.setProperty('--grid-cols', String(colsBySlider[cardScale] ?? 3));
}

function saveSettings(patch?: Partial<AppSettings>): void {
  const payload: Partial<AppSettings> = patch ?? {
    activeMode,
    activeFolderId,
    cloudProfiles,
    activeProfileId,
    cardScale,
    viewMode,
    sortProjBy,
    sortLibAsc,
    sidebarCollapsed: false,
  };
  void window.storyboardAPI?.saveAppSettings(payload);
}

const el = {
  pmSplit: document.getElementById('pmSplit') as HTMLDivElement,
  pmAppVersion: document.getElementById('pmAppVersion') as HTMLSpanElement,
  tabLocal: document.getElementById('tabLocal') as HTMLButtonElement,
  tabCloud: document.getElementById('tabCloud') as HTMLButtonElement,
  pmBlenderDot: document.getElementById('pmBlenderDot') as HTMLSpanElement,
  pmBlenderText: document.getElementById('pmBlenderText') as HTMLSpanElement,
  btnUpdateBanner: document.getElementById('btnUpdateBanner') as HTMLButtonElement,
  leftPaneTitle: document.getElementById('leftPaneTitle') as HTMLHeadingElement,
  btnSortLib: document.getElementById('btnSortLib') as HTMLButtonElement,
  btnToggleLibSearch: document.getElementById('btnToggleLibSearch') as HTMLButtonElement,
  libSearchWrap: document.getElementById('libSearchWrap') as HTMLDivElement,
  libSearchIn: document.getElementById('libSearchIn') as HTMLInputElement,
  libListWrap: document.getElementById('libListWrap') as HTMLDivElement,
  libList: document.getElementById('libList') as HTMLDivElement,
  libDetailWrap: document.getElementById('libDetailWrap') as HTMLDivElement,
  btnDetailBack: document.getElementById('btnDetailBack') as HTMLButtonElement,
  detailTitle: document.getElementById('detailTitle') as HTMLSpanElement,
  btnDetailRename: document.getElementById('btnDetailRename') as HTMLButtonElement,
  detailPathLbl: document.getElementById('detailPathLbl') as HTMLDivElement,
  detailPathVal: document.getElementById('detailPathVal') as HTMLDivElement,
  detailCountLbl: document.getElementById('detailCountLbl') as HTMLDivElement,
  detailCountVal: document.getElementById('detailCountVal') as HTMLDivElement,
  detailCreatedLbl: document.getElementById('detailCreatedLbl') as HTMLDivElement,
  detailCreatedVal: document.getElementById('detailCreatedVal') as HTMLDivElement,
  detailUpdatedLbl: document.getElementById('detailUpdatedLbl') as HTMLDivElement,
  detailUpdatedVal: document.getElementById('detailUpdatedVal') as HTMLDivElement,
  detailFolderActions: document.getElementById('detailFolderActions') as HTMLDivElement,
  btnDetailBackup: document.getElementById('btnDetailBackup') as HTMLButtonElement,
  btnDetailDuplicate: document.getElementById('btnDetailDuplicate') as HTMLButtonElement,
  btnDetailOpenExplorer: document.getElementById('btnDetailOpenExplorer') as HTMLButtonElement,
  btnAddLibrary: document.getElementById('btnAddLibrary') as HTMLButtonElement,
  btnRemoveLibrary: document.getElementById('btnRemoveLibrary') as HTMLButtonElement,
  cardSizeSlider: document.getElementById('cardSizeSlider') as HTMLInputElement,
  btnSortProj: document.getElementById('btnSortProj') as HTMLButtonElement,
  btnViewGrid: document.getElementById('btnViewGrid') as HTMLButtonElement,
  btnViewList: document.getElementById('btnViewList') as HTMLButtonElement,
  btnRefreshRight: document.getElementById('btnRefreshRight') as HTMLButtonElement,
  btnToggleProjSearch: document.getElementById('btnToggleProjSearch') as HTMLButtonElement,
  projSearchWrap: document.getElementById('projSearchWrap') as HTMLDivElement,
  projSearchIn: document.getElementById('projSearchIn') as HTMLInputElement,
  pmGrid: document.getElementById('pmGrid') as HTMLDivElement,
  btnImportSbsx: document.getElementById('btnImportSbsx') as HTMLButtonElement,
  btnNewProject: document.getElementById('btnNewProject') as HTMLButtonElement,
  btnOpenSelected: document.getElementById('btnOpenSelected') as HTMLButtonElement,
  ctxMenu: document.getElementById('ctxMenu') as HTMLDivElement,
  ctxReveal: document.getElementById('ctxReveal') as HTMLButtonElement,
  inputModal: document.getElementById('inputModal') as HTMLDivElement,
  inputModalTitle: document.getElementById('inputModalTitle') as HTMLHeadingElement,
  inputModalField: document.getElementById('inputModalField') as HTMLInputElement,
  btnInputCancel: document.getElementById('btnInputCancel') as HTMLButtonElement,
  btnInputOk: document.getElementById('btnInputOk') as HTMLButtonElement,
  profileModal: document.getElementById('profileModal') as HTMLDivElement,
  profUrlIn: document.getElementById('profUrlIn') as HTMLInputElement,
  profUserIn: document.getElementById('profUserIn') as HTMLInputElement,
  profPassIn: document.getElementById('profPassIn') as HTMLInputElement,
  btnProfCancel: document.getElementById('btnProfCancel') as HTMLButtonElement,
  btnProfOk: document.getElementById('btnProfOk') as HTMLButtonElement,
  sbsxDestModal: document.getElementById('sbsxDestModal') as HTMLDivElement,
  destProjTitle: document.getElementById('destProjTitle') as HTMLDivElement,
  destProjFile: document.getElementById('destProjFile') as HTMLDivElement,
  btnDestAddFolder: document.getElementById('btnDestAddFolder') as HTMLButtonElement,
  destLocalList: document.getElementById('destLocalList') as HTMLDivElement,
  destCloudList: document.getElementById('destCloudList') as HTMLDivElement,
  btnDestCancel: document.getElementById('btnDestCancel') as HTMLButtonElement,
  btnDestOk: document.getElementById('btnDestOk') as HTMLButtonElement,
  inviteModal: document.getElementById('inviteModal') as HTMLDivElement,
  invModalLabel: document.getElementById('invModalLabel') as HTMLDivElement,
  invModalUrl: document.getElementById('invModalUrl') as HTMLDivElement,
  invUserIn: document.getElementById('invUserIn') as HTMLInputElement,
  invPassIn: document.getElementById('invPassIn') as HTMLInputElement,
  invPass2In: document.getElementById('invPass2In') as HTMLInputElement,
  invModalErr: document.getElementById('invModalErr') as HTMLDivElement,
  btnInvCancel: document.getElementById('btnInvCancel') as HTMLButtonElement,
  btnInvOk: document.getElementById('btnInvOk') as HTMLButtonElement,
  toast: document.getElementById('toast') as HTMLDivElement,
};

function showToast(msg: string, ms = 3200): void {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.toast.hidden = true;
    toastTimer = null;
  }, ms);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

function fmtDate(ts: number): string {
  try {
    const d = new Date(ts);
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

// Custom HTML Modal Prompt
let inputResolver: ((val: string | null) => void) | null = null;
function openTextModal(title: string, defaultValue: string, okLabel = '作成'): Promise<string | null> {
  return new Promise((resolve) => {
    inputResolver = resolve;
    el.inputModalTitle.textContent = title;
    el.inputModalField.value = defaultValue;
    el.btnInputOk.textContent = okLabel;
    el.inputModal.hidden = false;
    window.setTimeout(() => {
      el.inputModalField.focus();
      el.inputModalField.select();
    }, 10);
  });
}

function closeTextModal(val: string | null): void {
  el.inputModal.hidden = true;
  const r = inputResolver;
  inputResolver = null;
  if (r) r(val);
}

el.btnInputCancel.addEventListener('click', () => closeTextModal(null));
el.btnInputOk.addEventListener('click', () => closeTextModal(el.inputModalField.value.trim() || null));
el.inputModalField.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') closeTextModal(el.inputModalField.value.trim() || null);
  else if (e.key === 'Escape') closeTextModal(null);
});

// Context Menu
function hideCtxMenu(): void {
  el.ctxMenu.hidden = true;
  ctxTargetId = null;
}

function showCtxMenu(x: number, y: number, projectId: string): void {
  ctxTargetId = projectId;
  selectedProjectId = projectId;
  renderRightPane();

  el.ctxReveal.hidden = activeMode !== 'local';
  el.ctxMenu.hidden = false;

  const rect = el.ctxMenu.getBoundingClientRect();
  const left = Math.min(x, window.innerWidth - rect.width - 8);
  const top = Math.min(y, window.innerHeight - rect.height - 8);
  el.ctxMenu.style.left = `${Math.max(8, left)}px`;
  el.ctxMenu.style.top = `${Math.max(8, top)}px`;
}

window.addEventListener('click', (e) => {
  if (!el.ctxMenu.hidden && !(e.target as HTMLElement).closest('#ctxMenu')) {
    hideCtxMenu();
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideCtxMenu();
});

el.ctxMenu.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
  if (!btn || !ctxTargetId) return;
  const id = ctxTargetId;
  const act = btn.dataset.act;
  hideCtxMenu();
  if (act === 'open') void openProject(id);
  else if (act === 'rename') void renameProject(id);
  else if (act === 'duplicate') void duplicateProject(id);
  else if (act === 'export') void exportProjectAsSbsx(id);
  else if (act === 'reveal') void revealProjectInExplorer(id);
  else if (act === 'delete') void deleteProjectById(id);
});

function getActiveFolder(): LocalFolderEntry | null {
  return folders.find((f) => f.id === activeFolderId) || folders[0] || null;
}

function getActiveProfile(): CloudProfileEntry | null {
  return cloudProfiles.find((p) => p.id === activeProfileId) || cloudProfiles[0] || null;
}

async function refreshFoldersAndLocalProjects(): Promise<void> {
  if (!window.storyboardAPI) return;
  folders = await window.storyboardAPI.listLocalFolders();
  if (!folders.some((f) => f.id === activeFolderId)) {
    activeFolderId = folders[0]?.id || 'default';
  }
  const f = getActiveFolder();
  localProjects = f ? await window.storyboardAPI.listLocalProjects(f.path) : [];
  renderAll();
}

function cloudAuthHeaders(prof: CloudProfileEntry, json = false): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['Content-Type'] = 'application/json';
  if (prof.token) h['Authorization'] = `Bearer ${prof.token}`;
  return h;
}

async function refreshCloudProjects(): Promise<void> {
  const prof = getActiveProfile();
  cloudError = null;
  if (!prof) {
    cloudProjects = [];
    renderAll();
    return;
  }
  if (!prof.token) {
    cloudProjects = [];
    cloudError = '再ログインが必要です（接続先を追加からログインし直してください）';
    renderAll();
    return;
  }
  try {
    const res = await fetch(`${prof.serverUrl}/api/projects`, {
      headers: cloudAuthHeaders(prof),
    });
    if (res.status === 401) {
      throw new Error('認証エラー（トークンが無効または期限切れです）');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { projects: CloudProjectMeta[] };
    cloudProjects = data.projects || [];
  } catch (err) {
    cloudProjects = [];
    cloudError = err instanceof Error ? err.message : String(err);
  }
  renderAll();
}

function renderLeftPane(): void {
  el.tabLocal.classList.toggle('active', activeMode === 'local');
  el.tabLocal.setAttribute('aria-selected', String(activeMode === 'local'));
  el.tabCloud.classList.toggle('active', activeMode === 'cloud');
  el.tabCloud.setAttribute('aria-selected', String(activeMode === 'cloud'));

  el.leftPaneTitle.textContent = activeMode === 'local' ? 'プロジェクトフォルダ' : 'サーバー ＆ ユーザー';
  el.btnAddLibrary.textContent = activeMode === 'local' ? '＋ プロジェクトフォルダを追加' : '＋ 接続先を追加';

  const inDetail = !!detailTargetId;
  el.libListWrap.hidden = inDetail;
  el.libDetailWrap.hidden = !inDetail;
  el.btnAddLibrary.hidden = inDetail;
  el.btnRemoveLibrary.hidden = !inDetail;

  if (inDetail) {
    void renderLeftDetail();
    return;
  }

  el.libList.innerHTML = '';
  const q = libQuery.trim().toLowerCase();

  if (activeMode === 'local') {
    let list = [...folders];
    if (q) list = list.filter((f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q));
    if (!sortLibAsc) list.reverse();

    for (const f of list) {
      const card = document.createElement('div');
      card.className = 'list-card' + (f.id === activeFolderId ? ' active' : '');
      card.onclick = () => {
        activeFolderId = f.id;
        selectedProjectId = null;
        saveSettings({ activeFolderId });
        void refreshFoldersAndLocalProjects();
      };

      const info = document.createElement('div');
      info.className = 'list-card-info';
      info.innerHTML = `<div class="list-card-title"><span>📁 ${escapeHtml(f.name)}</span></div><div class="list-card-sub" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</div>`;
      card.appendChild(info);

      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'btn icon-only';
      infoBtn.textContent = 'i';
      infoBtn.title = 'フォルダの詳細・複製・バックアップ・解除';
      infoBtn.onclick = (e) => {
        e.stopPropagation();
        detailTargetId = f.id;
        renderLeftPane();
      };
      card.appendChild(infoBtn);

      el.libList.appendChild(card);
    }
  } else {
    let list = [...cloudProfiles];
    if (q) {
      list = list.filter(
        (p) => p.account.name.toLowerCase().includes(q) || p.serverUrl.toLowerCase().includes(q)
      );
    }
    if (!sortLibAsc) list.reverse();

    if (!list.length) {
      el.libList.innerHTML =
        '<div class="pm-empty" style="padding:24px 10px">接続先が登録されていません。<br>下の <b>「＋ 接続先を追加」</b> からサーバーとユーザーを登録してください。</div>';
    } else {
      for (const p of list) {
        const card = document.createElement('div');
        card.className = 'list-card' + (p.id === activeProfileId ? ' active' : '');
        card.onclick = () => {
          activeProfileId = p.id;
          selectedProjectId = null;
          saveSettings({ activeProfileId });
          void refreshCloudProjects();
        };

        const info = document.createElement('div');
        info.className = 'list-card-info';
        info.innerHTML = `<div class="list-card-title"><span class="user-dot" style="background:${p.account.color}"></span><span>${escapeHtml(p.account.name)}</span></div><div class="list-card-sub" title="${escapeHtml(p.serverUrl)}">${escapeHtml(p.serverUrl)}</div>`;
        card.appendChild(info);

        const infoBtn = document.createElement('button');
        infoBtn.type = 'button';
        infoBtn.className = 'btn icon-only';
        infoBtn.textContent = 'i';
        infoBtn.title = '接続先の詳細・解除';
        infoBtn.onclick = (e) => {
          e.stopPropagation();
          detailTargetId = p.id;
          renderLeftPane();
        };
        card.appendChild(infoBtn);

        el.libList.appendChild(card);
      }
    }
  }
}

async function renderLeftDetail(): Promise<void> {
  if (!detailTargetId) return;
  if (activeMode === 'local') {
    const f = folders.find((x) => x.id === detailTargetId);
    if (!f) {
      detailTargetId = null;
      renderLeftPane();
      return;
    }
    el.detailTitle.textContent = f.name;
    el.btnDetailRename.hidden = false;
    el.detailFolderActions.hidden = false;
    el.detailPathLbl.textContent = '保存先';
    el.detailPathVal.textContent = f.path;
    el.detailPathVal.title = f.path;
    el.detailCountLbl.textContent = 'プロジェクト数';
    el.detailCountVal.textContent = '確認中…';
    el.detailCreatedLbl.textContent = '作成日時';
    el.detailCreatedVal.textContent = '—';
    el.detailUpdatedLbl.textContent = '最終変更日時';
    el.detailUpdatedVal.textContent = '—';

    el.btnRemoveLibrary.textContent = '一覧から解除';
    el.btnRemoveLibrary.disabled = folders.length <= 1;
    el.btnRemoveLibrary.title =
      folders.length <= 1
        ? '最低1つのプロジェクトフォルダが必要なため解除できません'
        : '一覧から解除します（実際のフォルダや中のデータは削除されません）';

    if (window.storyboardAPI) {
      const info = await window.storyboardAPI.getLocalFolderInfo(f.path);
      if (detailTargetId !== f.id) return;
      el.detailCountVal.textContent = `${info.projectCount} 件`;
      el.detailCreatedVal.textContent = info.createdAt ? fmtDate(info.createdAt) : '—';
      el.detailUpdatedVal.textContent = info.updatedAt ? fmtDate(info.updatedAt) : '—';
    }
  } else {
    const p = cloudProfiles.find((x) => x.id === detailTargetId);
    if (!p) {
      detailTargetId = null;
      renderLeftPane();
      return;
    }
    el.detailTitle.textContent = p.account.name;
    el.btnDetailRename.hidden = true;
    el.detailFolderActions.hidden = true;
    el.detailPathLbl.textContent = 'サーバー URL';
    el.detailPathVal.textContent = p.serverUrl;
    el.detailPathVal.title = p.serverUrl;
    el.detailCountLbl.textContent = 'アカウント ID';
    el.detailCountVal.textContent = p.account.id;
    el.detailCreatedLbl.textContent = 'ユーザー名';
    el.detailCreatedVal.textContent = p.account.name;
    el.detailUpdatedLbl.textContent = '接続状態';
    el.detailUpdatedVal.textContent = cloudError ? `エラー (${cloudError})` : '接続済み';

    el.btnRemoveLibrary.textContent = '接続解除';
    el.btnRemoveLibrary.disabled = false;
    el.btnRemoveLibrary.title = 'この接続先を一覧から解除します';
  }
}

function buildNewProjectCard(): HTMLDivElement {
  const card = document.createElement('div');
  card.className = 'proj-card new-card';
  card.onclick = () => void promptCreateNewProject();

  const thumb = document.createElement('div');
  thumb.className = 'card-thumb';
  thumb.innerHTML = '<div class="new-card-plus">＋</div>';

  const body = document.createElement('div');
  body.className = 'card-body';
  body.innerHTML = '<div class="card-title">新規プロジェクト</div><div class="card-meta">クリックで作成</div>';

  card.append(thumb, body);
  return card;
}

function updateSelectionControls(): void {
  const canCreate = activeMode === 'local' ? !!getActiveFolder() : !!getActiveProfile() && !cloudError;
  const hasSel = !!selectedProjectId;

  el.btnNewProject.disabled = !canCreate;
  el.btnImportSbsx.disabled = !canCreate;
  el.btnOpenSelected.disabled = !hasSel;
}

function renderRightPane(): void {
  el.pmGrid.classList.toggle('list-mode', viewMode === 'list');
  el.btnViewGrid.classList.toggle('active', viewMode === 'grid');
  el.btnViewList.classList.toggle('active', viewMode === 'list');
  el.pmGrid.innerHTML = '';

  const q = projQuery.trim().toLowerCase();

  if (activeMode === 'local') {
    const f = getActiveFolder();
    if (f) {
      el.pmGrid.appendChild(buildNewProjectCard());
    }

    let items = [...localProjects];
    if (q) items = items.filter((p) => p.title.toLowerCase().includes(q));
    if (sortProjBy === 'name') items.sort((a, b) => a.title.localeCompare(b.title));
    else items.sort((a, b) => b.updatedAt - a.updatedAt);

    for (const p of items) {
      const card = document.createElement('div');
      card.className = 'proj-card' + (selectedProjectId === p.id ? ' selected' : '');
      card.onclick = () => {
        selectedProjectId = p.id;
        renderRightPane();
      };
      card.ondblclick = () => void openProject(p.id);
      card.oncontextmenu = (e) => {
        e.preventDefault();
        showCtxMenu(e.clientX, e.clientY, p.id);
      };

      const thumb = document.createElement('div');
      thumb.className = 'card-thumb';
      if (p.thumbnailBase64) {
        const img = document.createElement('img');
        img.src = `data:image/png;base64,${p.thumbnailBase64}`;
        img.alt = p.title;
        thumb.appendChild(img);
      } else {
        thumb.innerHTML = '<span class="card-thumb-empty">NO PREVIEW</span>';
      }

      const body = document.createElement('div');
      body.className = 'card-body';
      body.innerHTML = `<div class="card-title">${escapeHtml(p.title)}</div><div class="card-meta">${p.sceneCount}S / ${p.cutCount}C · ${fmtDate(p.updatedAt)}</div>`;
      card.append(thumb, body);
      el.pmGrid.appendChild(card);
    }
  } else {
    const prof = getActiveProfile();

    if (!prof) {
      el.pmGrid.innerHTML =
        '<div class="pm-empty">左側から <b>サーバー ＆ ユーザー</b> を追加・選択すると、そのサーバー上のプロジェクト一覧が表示されます。</div>';
    } else if (cloudError) {
      el.pmGrid.innerHTML = `<div class="pm-empty">サーバーに接続できませんでした（${escapeHtml(cloudError)}）<br>サーバーが起動しているか確認し、上部の ↻ ボタンで再読込してください。</div>`;
    } else {
      el.pmGrid.appendChild(buildNewProjectCard());

      let items = [...cloudProjects];
      if (q) items = items.filter((p) => p.title.toLowerCase().includes(q));
      if (sortProjBy === 'name') items.sort((a, b) => a.title.localeCompare(b.title));
      else items.sort((a, b) => b.updatedAt - a.updatedAt);

      for (const p of items) {
        const card = document.createElement('div');
        card.className = 'proj-card' + (selectedProjectId === p.id ? ' selected' : '');
        card.onclick = () => {
          selectedProjectId = p.id;
          renderRightPane();
        };
        card.ondblclick = () => void openProject(p.id);
        card.oncontextmenu = (e) => {
          e.preventDefault();
          showCtxMenu(e.clientX, e.clientY, p.id);
        };

        const thumb = document.createElement('div');
        thumb.className = 'card-thumb';
        if (p.thumbnailBase64) {
          const img = document.createElement('img');
          img.src = `data:image/png;base64,${p.thumbnailBase64}`;
          img.alt = p.title;
          thumb.appendChild(img);
        } else {
          thumb.innerHTML = '<span class="card-thumb-empty">☁ NO PREVIEW</span>';
        }

        const body = document.createElement('div');
        body.className = 'card-body';
        const counts = p.sceneCount !== undefined ? `${p.sceneCount}S / ${p.cutCount ?? 0}C · ` : '';
        body.innerHTML = `<div class="card-title">${escapeHtml(p.title)}</div><div class="card-meta">${counts}by ${escapeHtml(p.ownerName)} · ${fmtDate(p.updatedAt)}</div>`;
        card.append(thumb, body);
        el.pmGrid.appendChild(card);
      }
    }
  }

  updateSelectionControls();
}

function renderAll(): void {
  renderLeftPane();
  renderRightPane();
}

async function promptCreateNewProject(): Promise<void> {
  if (!window.storyboardAPI) return;
  if (activeMode === 'cloud' && !getActiveProfile()) {
    showToast('先に左下の「＋ 接続先を追加」からサーバーとユーザーを登録してください', 3200);
    return;
  }
  const title = await openTextModal('新しいプロジェクトを作成', '新規絵コンテ', '作成して開く');
  if (!title) return;

  const init = createInitialProject();
  init.title = title;

  if (activeMode === 'local') {
    const f = getActiveFolder();
    if (!f) return;
    const id = uid('local');
    await window.storyboardAPI.saveLocalProject(f.path, id, init);
    await refreshFoldersAndLocalProjects();
    selectedProjectId = id;
    renderRightPane();
    await openProject(id);
  } else {
    const prof = getActiveProfile();
    if (!prof) return;
    try {
      const res = await fetch(`${prof.serverUrl}/api/projects`, {
        method: 'POST',
        headers: cloudAuthHeaders(prof, true),
        body: JSON.stringify({
          title: init.title,
          initialProject: init,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { project: CloudProjectMeta };
      await refreshCloudProjects();
      selectedProjectId = data.project.id;
      renderRightPane();
      await openProject(data.project.id);
    } catch (err) {
      showToast(`クラウド作成エラー: ${String(err)}`, 4000);
    }
  }
}

async function openProject(id: string): Promise<void> {
  if (!window.storyboardAPI) return;
  if (activeMode === 'local') {
    const f = getActiveFolder();
    if (!f) return;
    try {
      const proj = await window.storyboardAPI.loadLocalProject(f.path, id);
      await window.storyboardAPI.openBoardWindow({
        mode: 'local',
        projectId: id,
        folderPath: f.path,
        title: proj.title,
        project: proj,
      });
    } catch (err) {
      showToast(`読み込みエラー: ${String(err)}`, 4000);
    }
  } else {
    const prof = getActiveProfile();
    if (!prof) return;
    const meta = cloudProjects.find((x) => x.id === id);
    await window.storyboardAPI.openBoardWindow({
      mode: 'cloud',
      projectId: id,
      title: meta?.title || 'クラウドプロジェクト',
      serverUrl: prof.serverUrl,
      authToken: prof.token,
      account: prof.account,
    });
  }
}

async function renameProject(id: string): Promise<void> {
  if (!window.storyboardAPI) return;
  if (activeMode === 'local') {
    const f = getActiveFolder();
    const cur = localProjects.find((x) => x.id === id);
    if (!f || !cur) return;
    const nextTitle = await openTextModal('名称変更', cur.title, '変更');
    if (!nextTitle || nextTitle === cur.title) return;
    await window.storyboardAPI.renameLocalProject(f.path, id, nextTitle);
    await refreshFoldersAndLocalProjects();
    showToast(`「${nextTitle}」に変更しました`, 2400);
  } else {
    const prof = getActiveProfile();
    const cur = cloudProjects.find((x) => x.id === id);
    if (!prof || !cur) return;
    const nextTitle = await openTextModal('名称変更', cur.title, '変更');
    if (!nextTitle || nextTitle === cur.title) return;
    try {
      const res = await fetch(`${prof.serverUrl}/api/projects/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: cloudAuthHeaders(prof, true),
        body: JSON.stringify({ title: nextTitle }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await refreshCloudProjects();
      showToast(`「${nextTitle}」に変更しました`, 2400);
    } catch (err) {
      showToast(`名称変更エラー: ${String(err)}`, 4000);
    }
  }
}

async function duplicateProject(id: string): Promise<void> {
  if (!window.storyboardAPI) return;
  if (activeMode === 'local') {
    const f = getActiveFolder();
    if (!f) return;
    const copy = await window.storyboardAPI.duplicateLocalProject(f.path, id);
    await refreshFoldersAndLocalProjects();
    selectedProjectId = localProjects[0]?.id || null;
    renderRightPane();
    showToast(`「${copy.title}」を複製しました`, 2500);
  } else {
    const prof = getActiveProfile();
    if (!prof) return;
    try {
      const snapRes = await fetch(`${prof.serverUrl}/api/projects/${encodeURIComponent(id)}/snapshot`, {
        headers: cloudAuthHeaders(prof),
      });
      if (!snapRes.ok) throw new Error(`HTTP ${snapRes.status}`);
      const snap = (await snapRes.json()) as { project: ProjectData };
      const copyTitle = `${snap.project.title || 'プロジェクト'} のコピー`;
      const createRes = await fetch(`${prof.serverUrl}/api/projects`, {
        method: 'POST',
        headers: cloudAuthHeaders(prof, true),
        body: JSON.stringify({
          title: copyTitle,
          initialProject: { ...snap.project, title: copyTitle },
        }),
      });
      if (!createRes.ok) throw new Error(`HTTP ${createRes.status}`);
      const created = (await createRes.json()) as { project: CloudProjectMeta };
      await refreshCloudProjects();
      selectedProjectId = created.project.id;
      renderRightPane();
      showToast(`「${copyTitle}」を複製しました`, 2500);
    } catch (err) {
      showToast(`複製エラー: ${String(err)}`, 4000);
    }
  }
}

async function exportProjectAsSbsx(id: string): Promise<void> {
  if (!window.storyboardAPI) return;
  showToast('各シーンの .blend を生成して .sbsx へ書き出しています…', 15000);
  try {
    let proj: ProjectData;
    if (activeMode === 'local') {
      const f = getActiveFolder();
      if (!f) return;
      proj = await window.storyboardAPI.loadLocalProject(f.path, id);
    } else {
      const prof = getActiveProfile();
      if (!prof) return;
      const res = await fetch(`${prof.serverUrl}/api/projects/${encodeURIComponent(id)}/snapshot`, {
        headers: cloudAuthHeaders(prof),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { project: ProjectData };
      proj = data.project;
    }
    const safeTitle = (proj.title || 'storyboard_project').replace(/[\\/:*?"<>|]/g, '_');
    const out = await window.storyboardAPI.saveProjectSbsx(proj, `${safeTitle}.sbsx`);
    if (!out.canceled && out.filepath) {
      showToast(`.sbsx 書き出し完了: ${out.filepath}`, 4500);
    } else {
      el.toast.hidden = true;
    }
  } catch (err) {
    showToast(`.sbsx 書き出しエラー: ${String(err)}`, 5000);
  }
}

async function revealProjectInExplorer(id: string): Promise<void> {
  if (!window.storyboardAPI || activeMode !== 'local') return;
  const f = getActiveFolder();
  if (!f) return;
  await window.storyboardAPI.revealLocalProject(f.path, id);
}

async function deleteProjectById(id: string): Promise<void> {
  if (!window.storyboardAPI) return;
  if (!window.confirm('このプロジェクトを削除しますか？')) return;
  try {
    if (activeMode === 'local') {
      const f = getActiveFolder();
      if (!f) return;
      await window.storyboardAPI.deleteLocalProject(f.path, id);
      if (selectedProjectId === id) selectedProjectId = null;
      await refreshFoldersAndLocalProjects();
    } else {
      const prof = getActiveProfile();
      if (!prof) return;
      await fetch(`${prof.serverUrl}/api/projects/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: cloudAuthHeaders(prof),
      });
      if (selectedProjectId === id) selectedProjectId = null;
      await refreshCloudProjects();
    }
    showToast('プロジェクトを削除しました', 2500);
  } catch (err) {
    showToast(`削除エラー: ${String(err)}`, 4000);
  }
}

async function importSbsxProject(proj: ProjectData, openImmediately: boolean): Promise<void> {
  if (!window.storyboardAPI) return;
  if (activeMode === 'cloud') {
    const prof = getActiveProfile();
    if (!prof) {
      showToast('先にクラウド接続先を選択してください', 3000);
      return;
    }
    const res = await fetch(`${prof.serverUrl}/api/projects`, {
      method: 'POST',
      headers: cloudAuthHeaders(prof, true),
      body: JSON.stringify({
        title: proj.title || 'インポートしたプロジェクト',
        initialProject: proj,
      }),
    });
    if (!res.ok) throw new Error(`クラウドへのインポート失敗 (HTTP ${res.status})`);
    const data = (await res.json()) as { project: CloudProjectMeta };
    await refreshCloudProjects();
    selectedProjectId = data.project.id;
    renderRightPane();
    showToast(`クラウドへ読み込みました: ${data.project.title}`, 3500);
    if (openImmediately) await openProject(data.project.id);
  } else {
    const f = getActiveFolder();
    if (!f) return;
    const newId = uid('local');
    await window.storyboardAPI.saveLocalProject(f.path, newId, proj);
    await refreshFoldersAndLocalProjects();
    selectedProjectId = newId;
    renderRightPane();
    showToast(`「${f.name}」へ読み込みました: ${proj.title}`, 3500);
    if (openImmediately) await openProject(newId);
  }
}

// Top Bar Tab Switching
el.tabLocal.addEventListener('click', () => {
  activeMode = 'local';
  detailTargetId = null;
  selectedProjectId = null;
  saveSettings({ activeMode });
  void refreshFoldersAndLocalProjects();
});

el.tabCloud.addEventListener('click', () => {
  activeMode = 'cloud';
  detailTargetId = null;
  selectedProjectId = null;
  saveSettings({ activeMode });
  void refreshCloudProjects();
});

// Folder / Cloud Detail View Controls
el.btnDetailBack.addEventListener('click', () => {
  detailTargetId = null;
  renderLeftPane();
});

el.btnDetailRename.addEventListener('click', async () => {
  if (!window.storyboardAPI || activeMode !== 'local' || !detailTargetId) return;
  const f = folders.find((x) => x.id === detailTargetId);
  if (!f) return;
  const nextName = await openTextModal('アプリ内のフォルダ表示名を変更', f.name, '変更');
  if (!nextName || nextName === f.name) return;
  await window.storyboardAPI.renameLocalFolder(f.id, nextName);
  await refreshFoldersAndLocalProjects();
  showToast(`表示名を「${nextName}」に変更しました`, 2400);
});

el.btnDetailOpenExplorer.addEventListener('click', async () => {
  if (!window.storyboardAPI || activeMode !== 'local' || !detailTargetId) return;
  const f = folders.find((x) => x.id === detailTargetId);
  if (!f) return;
  await window.storyboardAPI.openLocalFolderInExplorer(f.path);
});

el.btnDetailDuplicate.addEventListener('click', async () => {
  if (!window.storyboardAPI || activeMode !== 'local' || !detailTargetId) return;
  try {
    const dup = await window.storyboardAPI.duplicateLocalFolder(detailTargetId);
    activeFolderId = dup.id;
    detailTargetId = dup.id;
    selectedProjectId = null;
    saveSettings({ activeFolderId });
    await refreshFoldersAndLocalProjects();
    showToast(`「${dup.name}」として複製・読み込みしました`, 2800);
  } catch (err) {
    showToast(`複製エラー: ${String(err)}`, 4000);
  }
});

el.btnDetailBackup.addEventListener('click', async () => {
  if (!window.storyboardAPI || activeMode !== 'local' || !detailTargetId) return;
  const f = folders.find((x) => x.id === detailTargetId);
  if (!f) return;
  try {
    const res = await window.storyboardAPI.backupLocalFolder(f.path, f.name);
    if (!res.canceled && res.filepath) {
      showToast(`バックアップ完了: ${res.filepath}`, 3500);
    }
  } catch (err) {
    showToast(`バックアップエラー: ${String(err)}`, 4000);
  }
});

el.btnRemoveLibrary.addEventListener('click', async () => {
  if (!detailTargetId) return;
  const id = detailTargetId;
  if (activeMode === 'local') {
    if (folders.length <= 1) {
      showToast('他のプロジェクトフォルダが追加されていないため解除できません', 2800);
      return;
    }
    await window.storyboardAPI?.removeLocalFolder(id);
    detailTargetId = null;
    if (activeFolderId === id) {
      const rest = folders.filter((f) => f.id !== id);
      activeFolderId = rest[0]?.id || 'default';
      saveSettings({ activeFolderId });
    }
    await refreshFoldersAndLocalProjects();
    showToast('一覧から解除しました（フォルダ内のデータは保持されています）', 3000);
  } else {
    const target = cloudProfiles.find((x) => x.id === id);
    if (target?.token) {
      try {
        await fetch(`${target.serverUrl}/api/auth/logout`, {
          method: 'POST',
          headers: cloudAuthHeaders(target),
        });
      } catch {
        // Offline or unreachable server: still remove locally
      }
    }
    cloudProfiles = cloudProfiles.filter((x) => x.id !== id);
    detailTargetId = null;
    if (activeProfileId === id) activeProfileId = cloudProfiles[0]?.id || null;
    saveSettings({ cloudProfiles, activeProfileId });
    await refreshCloudProjects();
    showToast('接続先を解除し、セッションを無効化しました', 2600);
  }
});

// Toolbar Controls
el.cardSizeSlider.addEventListener('input', () => {
  const v = el.cardSizeSlider.value;
  applyCardScale(v === '1' || v === '3' ? v : '2');
  saveSettings({ cardScale });
});

el.btnSortLib.addEventListener('click', () => {
  sortLibAsc = !sortLibAsc;
  saveSettings({ sortLibAsc });
  renderLeftPane();
});

el.btnToggleLibSearch.addEventListener('click', () => {
  el.libSearchWrap.hidden = !el.libSearchWrap.hidden;
  el.btnToggleLibSearch.classList.toggle('active', !el.libSearchWrap.hidden);
  if (!el.libSearchWrap.hidden) el.libSearchIn.focus();
  else {
    libQuery = '';
    el.libSearchIn.value = '';
    renderLeftPane();
  }
});
el.libSearchIn.addEventListener('input', () => {
  libQuery = el.libSearchIn.value;
  renderLeftPane();
});

el.btnSortProj.addEventListener('click', () => {
  sortProjBy = sortProjBy === 'date' ? 'name' : 'date';
  saveSettings({ sortProjBy });
  showToast(sortProjBy === 'name' ? '名前順で表示' : '更新日順で表示', 1600);
  renderRightPane();
});

el.btnViewGrid.addEventListener('click', () => {
  viewMode = 'grid';
  saveSettings({ viewMode });
  renderRightPane();
});
el.btnViewList.addEventListener('click', () => {
  viewMode = 'list';
  saveSettings({ viewMode });
  renderRightPane();
});

el.btnRefreshRight.addEventListener('click', () => {
  if (activeMode === 'local') void refreshFoldersAndLocalProjects();
  else void refreshCloudProjects();
});

el.btnToggleProjSearch.addEventListener('click', () => {
  el.projSearchWrap.hidden = !el.projSearchWrap.hidden;
  el.btnToggleProjSearch.classList.toggle('active', !el.projSearchWrap.hidden);
  if (!el.projSearchWrap.hidden) el.projSearchIn.focus();
  else {
    projQuery = '';
    el.projSearchIn.value = '';
    renderRightPane();
  }
});
el.projSearchIn.addEventListener('input', () => {
  projQuery = el.projSearchIn.value;
  renderRightPane();
});

// Left Bottom Button (Add Folder via Explorer + Display Name / Add Cloud Connection)
el.btnAddLibrary.addEventListener('click', async () => {
  if (activeMode === 'local') {
    if (!window.storyboardAPI) return;
    const picked = await window.storyboardAPI.pickLocalFolderDialog();
    if (picked.canceled || !picked.folderPath) return;
    const displayName = await openTextModal(
      'アプリ内でのフォルダ表示名を設定',
      picked.defaultName || '新しいフォルダ',
      '追加'
    );
    if (!displayName) return;
    const added = await window.storyboardAPI.addLocalFolder(picked.folderPath, displayName);
    activeFolderId = added.id;
    selectedProjectId = null;
    saveSettings({ activeFolderId });
    await refreshFoldersAndLocalProjects();
    showToast(`フォルダ「${added.name}」を追加しました`, 2500);
  } else {
    el.profUrlIn.value = getActiveProfile()?.serverUrl || 'http://127.0.0.1:8765';
    el.profUserIn.value = 'admin';
    el.profPassIn.value = '';
    el.profileModal.hidden = false;
    window.setTimeout(() => el.profPassIn.focus(), 10);
  }
});

// Cloud Profile Login Modal
async function submitCloudLogin(): Promise<void> {
  const url = (el.profUrlIn.value.trim() || 'http://127.0.0.1:8765').replace(/\/+$/, '');
  const name = el.profUserIn.value.trim();
  const password = el.profPassIn.value;
  if (!name || !password) {
    showToast('アカウント名とパスワードを入力してください', 2500);
    return;
  }
  el.btnProfOk.disabled = true;
  try {
    const res = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, password }),
    });
    const data = (await res.json()) as { token?: string; account?: CloudAccount; error?: string };
    if (!res.ok || !data.token || !data.account) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    const existing = cloudProfiles.find((p) => p.serverUrl === url && p.account.id === data.account!.id);
    if (existing) {
      existing.account = data.account;
      existing.token = data.token;
      activeProfileId = existing.id;
    } else {
      const entry: CloudProfileEntry = {
        id: uid('prof'),
        serverUrl: url,
        token: data.token,
        account: data.account,
      };
      cloudProfiles.push(entry);
      activeProfileId = entry.id;
    }
    saveSettings({ cloudProfiles, activeProfileId });
    el.profileModal.hidden = true;
    selectedProjectId = null;
    await refreshCloudProjects();
    showToast(`${data.account.name} @ ${url} にログインしました`, 2800);
  } catch (err) {
    showToast(`ログインエラー: ${String(err)}`, 4000);
  } finally {
    el.btnProfOk.disabled = false;
  }
}

el.btnProfCancel.addEventListener('click', () => {
  el.profileModal.hidden = true;
});
el.btnProfOk.addEventListener('click', () => {
  void submitCloudLogin();
});
el.profPassIn.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void submitCloudLogin();
  else if (e.key === 'Escape') el.profileModal.hidden = true;
});

// Right Footer Project Actions
el.btnNewProject.addEventListener('click', () => {
  void promptCreateNewProject();
});

el.btnImportSbsx.addEventListener('click', async () => {
  if (!window.storyboardAPI) return;
  try {
    const res = await window.storyboardAPI.loadProjectSbsx();
    if (res.canceled) return;
    if (res.kind === 'server-invite' && res.invite) {
      await handleServerInvite(res.invite);
      return;
    }
    if (!res.project) return;
    await importSbsxProject(res.project, false);
  } catch (err) {
    showToast(`.sbsx 読み込みエラー: ${String(err)}`, 4500);
  }
});

el.btnOpenSelected.addEventListener('click', () => {
  if (selectedProjectId) void openProject(selectedProjectId);
});

async function refreshBlenderStatus(): Promise<void> {
  if (!window.storyboardAPI) return;
  try {
    const st = await window.storyboardAPI.getBlenderStatus();
    el.pmBlenderDot.className = 'dot ' + (st.running ? 'ok' : st.lastError ? 'bad' : '');
    el.pmBlenderText.textContent = st.running
      ? `Blender ${st.blenderVersion ?? ''} 稼働中`
      : st.blenderPath
      ? 'Blender 準備完了'
      : 'Blender 未配置';
  } catch {
    el.pmBlenderDot.className = 'dot bad';
    el.pmBlenderText.textContent = 'バックエンドエラー';
  }
}

window.storyboardAPI?.onLauncherRefreshLocal(() => {
  if (activeMode === 'local') void refreshFoldersAndLocalProjects();
  else void refreshCloudProjects();
});

// Destination Picker Modal for External .sbsx Launch
type DestChoice = { mode: 'local'; folderId: string } | { mode: 'cloud'; profileId: string };
let destSelection: DestChoice | null = null;
let destResolver: ((choice: DestChoice | null) => void) | null = null;

function renderDestLists(): void {
  el.destLocalList.innerHTML = '';
  for (const f of folders) {
    const isSel = destSelection?.mode === 'local' && destSelection.folderId === f.id;
    const item = document.createElement('div');
    item.className = 'list-card' + (isSel ? ' active' : '');
    item.onclick = () => {
      destSelection = { mode: 'local', folderId: f.id };
      renderDestLists();
    };
    item.innerHTML = `<div class="list-card-info"><div class="list-card-title"><span>📁 ${escapeHtml(f.name)}</span></div><div class="list-card-sub" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</div></div>`;
    el.destLocalList.appendChild(item);
  }

  el.destCloudList.innerHTML = '';
  if (!cloudProfiles.length) {
    el.destCloudList.innerHTML =
      '<div class="dest-empty">登録済みのクラウド接続先がありません（クラウドタブから追加できます）</div>';
  } else {
    for (const p of cloudProfiles) {
      const isSel = destSelection?.mode === 'cloud' && destSelection.profileId === p.id;
      const item = document.createElement('div');
      item.className = 'list-card' + (isSel ? ' active' : '');
      item.onclick = () => {
        destSelection = { mode: 'cloud', profileId: p.id };
        renderDestLists();
      };
      item.innerHTML = `<div class="list-card-info"><div class="list-card-title"><span class="user-dot" style="background:${p.account.color}"></span><span>${escapeHtml(p.account.name)}</span></div><div class="list-card-sub" title="${escapeHtml(p.serverUrl)}">${escapeHtml(p.serverUrl)}</div></div>`;
      el.destCloudList.appendChild(item);
    }
  }

  el.btnDestOk.disabled = !destSelection;
}

function openSbsxDestModal(projTitle: string, filepath: string): Promise<DestChoice | null> {
  return new Promise((resolve) => {
    destResolver = resolve;
    el.destProjTitle.textContent = projTitle || '無題のプロジェクト';
    el.destProjFile.textContent = filepath;
    if (activeMode === 'cloud' && activeProfileId && cloudProfiles.some((p) => p.id === activeProfileId)) {
      destSelection = { mode: 'cloud', profileId: activeProfileId };
    } else {
      const def = getActiveFolder();
      destSelection = def ? { mode: 'local', folderId: def.id } : null;
    }
    renderDestLists();
    el.sbsxDestModal.hidden = false;
  });
}

function closeSbsxDestModal(choice: DestChoice | null): void {
  el.sbsxDestModal.hidden = true;
  const r = destResolver;
  destResolver = null;
  if (r) r(choice);
}

el.btnDestCancel.addEventListener('click', () => closeSbsxDestModal(null));
el.btnDestOk.addEventListener('click', () => closeSbsxDestModal(destSelection));
el.btnDestAddFolder.addEventListener('click', async () => {
  if (!window.storyboardAPI) return;
  const picked = await window.storyboardAPI.pickLocalFolderDialog();
  if (picked.canceled || !picked.folderPath) return;
  const added = await window.storyboardAPI.addLocalFolder(
    picked.folderPath,
    picked.defaultName || '新しいフォルダ'
  );
  folders = await window.storyboardAPI.listLocalFolders();
  destSelection = { mode: 'local', folderId: added.id };
  renderDestLists();
});

// One-Time Invite .sbsx Registration Flow
let activeInvite: ServerInviteData | null = null;

function closeInviteModal(): void {
  el.inviteModal.hidden = true;
  activeInvite = null;
}

async function handleServerInvite(invite: ServerInviteData): Promise<void> {
  if (!invite.serverUrl || !invite.inviteToken) {
    showToast('招待ファイルの内容が不正です', 4000);
    return;
  }
  showToast('招待ファイルの有効性をサーバーへ確認しています…', 8000);
  try {
    const res = await fetch(`${invite.serverUrl}/api/invites/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteToken: invite.inviteToken }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      invite?: { label?: string; expiresAt?: number };
      error?: string;
    };
    if (!res.ok || !data.ok) {
      showToast(data.error || `この招待ファイルは使用できません (HTTP ${res.status})`, 5500);
      return;
    }
    el.toast.hidden = true;
    activeInvite = invite;
    el.invModalLabel.textContent = data.invite?.label || invite.label || 'サーバー招待';
    el.invModalUrl.textContent = invite.serverUrl;
    el.invUserIn.value = '';
    el.invPassIn.value = '';
    el.invPass2In.value = '';
    el.invModalErr.hidden = true;
    el.inviteModal.hidden = false;
    window.setTimeout(() => el.invUserIn.focus(), 10);
  } catch (err) {
    showToast(`招待先サーバーへ接続できませんでした: ${String(err)}`, 5000);
  }
}

async function submitInviteRegistration(): Promise<void> {
  if (!activeInvite) return;
  el.invModalErr.hidden = true;
  const name = el.invUserIn.value.trim();
  const password = el.invPassIn.value;
  const password2 = el.invPass2In.value;

  if (!name) {
    el.invModalErr.textContent = 'ユーザー名を入力してください';
    el.invModalErr.hidden = false;
    return;
  }
  if (password.length < 4) {
    el.invModalErr.textContent = 'パスワードは4文字以上にしてください';
    el.invModalErr.hidden = false;
    return;
  }
  if (password !== password2) {
    el.invModalErr.textContent = '確認用パスワードが一致しません';
    el.invModalErr.hidden = false;
    return;
  }

  el.btnInvOk.disabled = true;
  try {
    const res = await fetch(`${activeInvite.serverUrl}/api/invites/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inviteToken: activeInvite.inviteToken,
        name,
        password,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      account?: CloudAccount;
      error?: string;
    };
    if (!res.ok || !data.token || !data.account) {
      el.invModalErr.textContent = data.error || `登録エラー (HTTP ${res.status})`;
      el.invModalErr.hidden = false;
      if (res.status === 410) {
        showToast(data.error || 'この招待ファイルは既に使用済みです', 5000);
        closeInviteModal();
      }
      return;
    }

    const url = activeInvite.serverUrl;
    const entry: CloudProfileEntry = {
      id: uid('prof'),
      serverUrl: url,
      token: data.token,
      account: data.account,
    };
    cloudProfiles.push(entry);
    activeMode = 'cloud';
    activeProfileId = entry.id;
    detailTargetId = null;
    selectedProjectId = null;
    saveSettings({ activeMode, cloudProfiles, activeProfileId });
    closeInviteModal();
    await refreshCloudProjects();
    showToast(`アカウント「${data.account.name}」を登録し、サーバーを追加しました`, 3800);
  } catch (err) {
    el.invModalErr.textContent = `通信エラー: ${String(err)}`;
    el.invModalErr.hidden = false;
  } finally {
    el.btnInvOk.disabled = false;
  }
}

el.btnInvCancel.addEventListener('click', closeInviteModal);
el.btnInvOk.addEventListener('click', () => void submitInviteRegistration());
el.invPass2In.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void submitInviteRegistration();
  else if (e.key === 'Escape') closeInviteModal();
});

async function handleExternalProjectFile(filepath: string): Promise<void> {
  if (!window.storyboardAPI) return;
  const low = filepath.toLowerCase();
  try {
    if (low.endsWith('.sbsp')) {
      const res = await window.storyboardAPI.openProjectSbspPath(filepath);
      await window.storyboardAPI.openBoardWindow({
        mode: 'local',
        projectId: res.projectId,
        folderPath: res.folderPath,
        title: res.project.title,
        project: res.project,
      });
      return;
    }

    if (low.endsWith('.sbsx')) {
      const res = await window.storyboardAPI.openProjectSbsxPath(filepath);
      if (res.kind === 'server-invite' && res.invite) {
        await handleServerInvite(res.invite);
        return;
      }
      if (!res.project) return;
      folders = await window.storyboardAPI.listLocalFolders();
      const choice = await openSbsxDestModal(res.project.title, filepath);
      if (!choice) return;

      if (choice.mode === 'local') {
        activeMode = 'local';
        activeFolderId = choice.folderId;
        saveSettings({ activeMode, activeFolderId });
        await refreshFoldersAndLocalProjects();
        await importSbsxProject(res.project, true);
      } else {
        activeMode = 'cloud';
        activeProfileId = choice.profileId;
        saveSettings({ activeMode, activeProfileId });
        await refreshCloudProjects();
        await importSbsxProject(res.project, true);
      }
    }
  } catch (err) {
    showToast(`ファイル起動エラー: ${String(err)}`, 4500);
  }
}

window.storyboardAPI?.onLauncherOpenSbsx((filepath) => {
  void handleExternalProjectFile(filepath);
});

// Boot: load persistent settings from %LOCALAPPDATA%\Storyboard Studio\settings.json
initWindowControls();
void (async () => {
  if (window.storyboardAPI) {
    try {
      const [info, saved] = await Promise.all([
        window.storyboardAPI.getAppInfo(),
        window.storyboardAPI.getAppSettings(),
      ]);
      if (info?.version) el.pmAppVersion.textContent = `v${info.version}`;
      if (saved) {
        activeMode = saved.activeMode === 'cloud' ? 'cloud' : 'local';
        activeFolderId = saved.activeFolderId || 'default';
        cloudProfiles = Array.isArray(saved.cloudProfiles) ? saved.cloudProfiles : [];
        activeProfileId = saved.activeProfileId || cloudProfiles[0]?.id || null;
        viewMode = saved.viewMode === 'list' ? 'list' : 'grid';
        sortProjBy = saved.sortProjBy === 'name' ? 'name' : 'date';
        sortLibAsc = saved.sortLibAsc !== false;
        applyCardScale(saved.cardScale);
      }
      // One-time migration from legacy localStorage if cloudProfiles was empty
      if (!cloudProfiles.length) {
        try {
          const raw = localStorage.getItem('sbs.cloudProfiles');
          if (raw) {
            const parsed = JSON.parse(raw) as CloudProfileEntry[];
            if (Array.isArray(parsed) && parsed.length) {
              cloudProfiles = parsed;
              activeProfileId = localStorage.getItem('sbs.activeCloudProfileId') || parsed[0]?.id || null;
              saveSettings({ cloudProfiles, activeProfileId });
            }
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  await Promise.all([
    refreshFoldersAndLocalProjects(),
    activeMode === 'cloud' ? refreshCloudProjects() : Promise.resolve(),
    refreshBlenderStatus(),
    (async () => {
      if (!window.storyboardAPI) return;
      try {
        const upd = await window.storyboardAPI.checkAppUpdate();
        if (upd.available && upd.latestVersion && upd.releaseUrl) {
          el.btnUpdateBanner.textContent = `🔔 v${upd.latestVersion} に更新`;
          el.btnUpdateBanner.hidden = false;
          el.btnUpdateBanner.onclick = () => void window.storyboardAPI?.openExternalUrl(upd.releaseUrl!);
        }
      } catch {
        // ignore offline update check errors
      }
    })(),
  ]);

  const startupFile = await window.storyboardAPI?.consumeStartupFile();
  if (startupFile && window.storyboardAPI) {
    await handleExternalProjectFile(startupFile);
  }
})();
