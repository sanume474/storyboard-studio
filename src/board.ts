import './board.css';
import { CloudClient, type OnlineUser } from './cloud';
import { initWindowControls } from './winControls';
import {
  createInitialCut,
  createInitialProject,
  createInitialSceneEntry,
} from './defaults';
import type {
  BoardLaunchPayload,
  CutEntry,
  CutLock,
  EditorCutUpdate,
  ProjectData,
  SceneEntry,
} from './types';

let project: ProjectData = createInitialProject();
let currentMode: 'local' | 'cloud' = 'local';
let localProjectId: string | null = null;
let localFolderPath: string | undefined = undefined;
let toastTimer: number | null = null;
let dragSource: { sceneIdx: number; cutIdx: number } | null = null;
let localSaveTimer: number | null = null;

// Collaboration state
let cutLocks: Record<string, CutLock> = {};
let onlineUsers: OnlineUser[] = [];
let editing3DCutId: string | null = null;
let focusedTextCutId: string | null = null;
const textDebounceTimers = new Map<string, number>();

// Serialized queue for background .blend keyframe syncing per scene (deferred while 3D editing)
const syncQueue = new Set<string>();
let syncRunning = false;

const el = {
  btnBackLauncher: document.getElementById('btnBackLauncher') as HTMLButtonElement,
  projectTitle: document.getElementById('projectTitle') as HTMLInputElement,
  boardBody: document.getElementById('boardBody') as HTMLDivElement,
  btnAddScene: document.getElementById('btnAddScene') as HTMLButtonElement,
  statusDot: document.getElementById('statusDot') as HTMLSpanElement,
  statusText: document.getElementById('statusText') as HTMLSpanElement,
  toast: document.getElementById('toast') as HTMLDivElement,
  cloudPill: document.getElementById('cloudPill') as HTMLSpanElement,
  onlineUsers: document.getElementById('onlineUsers') as HTMLDivElement,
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

function cutFrame(cutIndex: number): number {
  return 1 + cutIndex * 30;
}

function myUserId(): string | null {
  return cloud.getAccount()?.id ?? null;
}

function isLockedByOther(cutId: string): CutLock | null {
  const lk = cutLocks[cutId];
  if (!lk) return null;
  if (lk.userId === myUserId()) return null;
  return lk;
}

function findCutLocation(cutId: string): { scene: SceneEntry; cut: CutEntry; sIdx: number; cIdx: number } | null {
  for (let sIdx = 0; sIdx < project.scenes.length; sIdx++) {
    const scene = project.scenes[sIdx];
    for (let cIdx = 0; cIdx < scene.cuts.length; cIdx++) {
      if (scene.cuts[cIdx].id === cutId) {
        return { scene, cut: scene.cuts[cIdx], sIdx, cIdx };
      }
    }
  }
  return null;
}

function renumberAll(): void {
  project.scenes = project.scenes.filter((s) => s.cuts.length > 0);
  if (project.scenes.length === 0) {
    project.scenes.push(createInitialSceneEntry(1));
  }
  project.scenes.forEach((scene, sIdx) => {
    scene.name = `S${sIdx + 1}`;
    scene.cuts.forEach((cut, cIdx) => {
      cut.cutNumber = `C${String(cIdx + 1).padStart(2, '0')}`;
    });
  });
}

function scheduleLocalAutoSave(): void {
  if (currentMode !== 'local' || !localProjectId || !window.storyboardAPI) return;
  if (localSaveTimer !== null) window.clearTimeout(localSaveTimer);
  const pid = localProjectId;
  const fpath = localFolderPath;
  localSaveTimer = window.setTimeout(() => {
    localSaveTimer = null;
    void window.storyboardAPI?.saveLocalProject(fpath, pid, project);
  }, 350);
}

function notifyEditorMetaIfOpen(): void {
  if (!editing3DCutId || !window.storyboardAPI) return;
  const loc = findCutLocation(editing3DCutId);
  if (!loc) return;
  void window.storyboardAPI.updateEditorMeta({
    cutId: loc.cut.id,
    sceneId: loc.scene.id,
    sceneName: loc.scene.name,
    cutNumber: loc.cut.cutNumber,
    frame: cutFrame(loc.cIdx),
  });
}

function queueBlendSync(...sceneIds: string[]): void {
  for (const id of sceneIds) {
    if (id) syncQueue.add(id);
  }
  if (editing3DCutId) return;
  void drainBlendSync();
}

async function drainBlendSync(): Promise<void> {
  if (syncRunning || !window.storyboardAPI || editing3DCutId) return;
  syncRunning = true;
  try {
    while (syncQueue.size > 0 && !editing3DCutId) {
      const nextId = syncQueue.values().next().value as string;
      syncQueue.delete(nextId);
      const scene = project.scenes.find((s) => s.id === nextId);
      if (!scene || !scene.cuts.length) continue;
      try {
        await window.storyboardAPI.syncSceneBlend({
          sceneId: scene.id,
          style: scene.renderStyle,
          width: scene.renderWidth,
          height: scene.renderHeight,
          cuts: scene.cuts.map((c, idx) => ({
            cutNumber: c.cutNumber,
            frame: cutFrame(idx),
            cameraId: c.cameraId,
            scene: c.sceneState,
          })),
        });
      } catch (err) {
        console.error('Background .blend sync failed:', err);
      }
    }
  } finally {
    syncRunning = false;
    void refreshBlenderStatus();
  }
}

const cloud = new CloudClient({
  onConnectionChange: (connected, projId) => {
    if (currentMode === 'local') {
      el.cloudPill.textContent = '💻 ローカル';
      el.cloudPill.classList.remove('online');
      return;
    }
    if (connected && projId) {
      el.cloudPill.textContent = '☁ クラウド共同編集中';
      el.cloudPill.classList.add('online');
    } else if (projId) {
      el.cloudPill.textContent = '☁ 再接続中…';
      el.cloudPill.classList.remove('online');
    } else {
      el.cloudPill.textContent = 'オフライン';
      el.cloudPill.classList.remove('online');
      cutLocks = {};
      onlineUsers = [];
      renderOnlineUsers();
      renderBoard();
    }
  },
  onInit: (remoteProject, locks, users) => {
    cutLocks = locks;
    onlineUsers = users;
    if (remoteProject && Array.isArray(remoteProject.scenes) && remoteProject.scenes.length) {
      project = remoteProject;
      renumberAll();
    }
    document.title = `Storyboard Studio — ${project.title}`;
    renderOnlineUsers();
    renderBoard();
  },
  onPresence: (users) => {
    onlineUsers = users;
    renderOnlineUsers();
  },
  onLocksUpdated: (locks) => {
    cutLocks = locks;
    renderBoard();
  },
  onLockDenied: (_cutId, holder) => {
    showToast(`${holder.userName} さんが編集中のためロックできません`, 2800);
    renderBoard();
  },
  onCutTextUpdated: (cutId, detail, dialogue) => {
    const loc = findCutLocation(cutId);
    if (!loc) return;
    loc.cut.detail = detail;
    loc.cut.dialogue = dialogue;
    const row = el.boardBody.querySelector<HTMLElement>(`.cut-row[data-cut-id="${cutId}"]`);
    if (row) {
      const detTa = row.querySelector<HTMLTextAreaElement>('textarea.ta-detail');
      const diaTa = row.querySelector<HTMLTextAreaElement>('textarea.ta-dialogue');
      if (detTa && document.activeElement !== detTa) detTa.value = detail;
      if (diaTa && document.activeElement !== diaTa) diaTa.value = dialogue;
    }
  },
  onCut3DUpdated: (msg) => {
    const loc = findCutLocation(msg.cutId);
    if (!loc) return;
    loc.cut.cameraId = msg.cameraId;
    loc.cut.sceneState = msg.sceneState;
    loc.scene.renderStyle = msg.renderStyle;
    loc.scene.renderWidth = msg.renderWidth;
    loc.scene.renderHeight = msg.renderHeight;
    if (msg.thumbnailBase64 !== undefined) {
      loc.cut.thumbnailBase64 = msg.thumbnailBase64;
    }
    renderBoard();
    queueBlendSync(loc.scene.id);
  },
  onTitleUpdated: (title) => {
    project.title = title;
    document.title = `Storyboard Studio — ${title}`;
    if (document.activeElement !== el.projectTitle) {
      el.projectTitle.value = title;
    }
  },
  onStructureUpdated: (remoteProject, byUserId) => {
    const myId = myUserId();
    const myLockedContent = new Map<string, CutEntry>();
    if (myId) {
      for (const sc of project.scenes) {
        for (const c of sc.cuts) {
          if (cutLocks[c.id]?.userId === myId || c.id === editing3DCutId || c.id === focusedTextCutId) {
            myLockedContent.set(c.id, c);
          }
        }
      }
    }

    project = remoteProject;
    for (const sc of project.scenes) {
      for (let i = 0; i < sc.cuts.length; i++) {
        const localOwned = myLockedContent.get(sc.cuts[i].id);
        if (localOwned) {
          sc.cuts[i] = { ...sc.cuts[i], ...localOwned };
        }
      }
    }

    renumberAll();
    renderBoard();
    notifyEditorMetaIfOpen();
    queueBlendSync(...project.scenes.map((s) => s.id));
    if (byUserId && byUserId !== myId) {
      showToast('他メンバーによりカット順・構成が更新されました', 2200);
    }
  },
  onError: (message) => {
    showToast(message, 4000);
  },
});

function renderOnlineUsers(): void {
  el.onlineUsers.innerHTML = '';
  for (const u of onlineUsers) {
    const span = document.createElement('span');
    span.className = 'user-badge';
    span.style.background = u.color;
    span.textContent = u.userName + (u.userId === myUserId() ? ' (自分)' : '');
    el.onlineUsers.appendChild(span);
  }
}

function applyBoardLaunchPayload(payload: BoardLaunchPayload): void {
  cloud.disconnect();
  cutLocks = {};
  onlineUsers = [];
  editing3DCutId = null;
  focusedTextCutId = null;

  currentMode = payload.mode;
  if (payload.mode === 'local') {
    localProjectId = payload.projectId;
    localFolderPath = payload.folderPath;
    project = payload.project ? JSON.parse(JSON.stringify(payload.project)) : createInitialProject();
    renumberAll();
    el.cloudPill.textContent = '💻 ローカル';
    el.cloudPill.classList.remove('online');
    document.title = `Storyboard Studio — ${project.title}`;
    renderOnlineUsers();
    renderBoard();
  } else {
    localProjectId = null;
    if (payload.serverUrl) cloud.setServerUrl(payload.serverUrl);
    if (payload.authToken) cloud.setAuthToken(payload.authToken);
    if (payload.account) cloud.selectAccount(payload.account);
    el.cloudPill.textContent = '☁ 接続中…';
    el.cloudPill.classList.remove('online');
    document.title = `Storyboard Studio — ${payload.title}`;
    cloud.connectRoom(payload.projectId);
  }
}

function moveCut(fromS: number, fromC: number, toS: number, toC: number): void {
  const srcScene = project.scenes[fromS];
  const dstScene = project.scenes[toS];
  if (!srcScene || !dstScene) return;
  if (fromS === toS && (fromC === toC || fromC + 1 === toC)) return;

  const srcId = srcScene.id;
  const dstId = dstScene.id;

  const [cut] = srcScene.cuts.splice(fromC, 1);
  if (!cut) return;

  let insertIdx = toC;
  if (fromS === toS && fromC < toC) {
    insertIdx -= 1;
  }
  insertIdx = Math.max(0, Math.min(dstScene.cuts.length, insertIdx));
  dstScene.cuts.splice(insertIdx, 0, cut);

  renumberAll();
  renderBoard();
  notifyEditorMetaIfOpen();
  queueBlendSync(srcId, dstId);
  scheduleLocalAutoSave();

  if (cloud.isConnected()) {
    cloud.sendMoveCut(cut.id, dstId, toC);
  }
}

function stepMoveCut(sIdx: number, cIdx: number, dir: -1 | 1): void {
  const scene = project.scenes[sIdx];
  if (!scene) return;

  if (dir === -1) {
    if (cIdx > 0) {
      moveCut(sIdx, cIdx, sIdx, cIdx - 1);
    } else if (sIdx > 0) {
      const prevScene = project.scenes[sIdx - 1];
      moveCut(sIdx, cIdx, sIdx - 1, prevScene.cuts.length);
    }
  } else {
    if (cIdx < scene.cuts.length - 1) {
      moveCut(sIdx, cIdx, sIdx, cIdx + 2);
    } else if (sIdx < project.scenes.length - 1) {
      moveCut(sIdx, cIdx, sIdx + 1, 0);
    }
  }
}

async function openCutEditor(scene: SceneEntry, cut: CutEntry, cutIndex: number): Promise<void> {
  if (!window.storyboardAPI) return;
  const holder = isLockedByOther(cut.id);
  if (holder) {
    showToast(`${holder.userName} さんが編集中のため開けません`, 2500);
    return;
  }

  if (editing3DCutId && editing3DCutId !== cut.id && editing3DCutId !== focusedTextCutId) {
    cloud.unlockCut(editing3DCutId);
  }
  editing3DCutId = cut.id;
  if (cloud.isConnected()) {
    cloud.lockCut(cut.id);
  }

  await window.storyboardAPI.openEditor({
    sceneId: scene.id,
    sceneName: scene.name,
    cutId: cut.id,
    cutNumber: cut.cutNumber,
    frame: cutFrame(cutIndex),
    cameraId: cut.cameraId,
    renderStyle: scene.renderStyle,
    renderWidth: scene.renderWidth,
    renderHeight: scene.renderHeight,
    sceneState: cut.sceneState,
    thumbnailBase64: cut.thumbnailBase64,
  });
}

function totalCutCount(): number {
  return project.scenes.reduce((acc, s) => acc + s.cuts.length, 0);
}

function renderBoard(): void {
  if (document.activeElement !== el.projectTitle) {
    el.projectTitle.value = project.title;
  }

  const activeEl = document.activeElement;
  let activeKey: { cutId: string; field: 'detail' | 'dialogue'; selStart: number; selEnd: number } | null = null;
  if (activeEl instanceof HTMLTextAreaElement && activeEl.dataset.cutId && activeEl.dataset.field) {
    activeKey = {
      cutId: activeEl.dataset.cutId,
      field: activeEl.dataset.field as 'detail' | 'dialogue',
      selStart: activeEl.selectionStart,
      selEnd: activeEl.selectionEnd,
    };
  }

  el.boardBody.innerHTML = '';
  const totalCuts = totalCutCount();
  const myId = myUserId();

  project.scenes.forEach((scene, sIdx) => {
    const group = document.createElement('section');
    group.className = 'scene-group';

    scene.cuts.forEach((cut, cIdx) => {
      const lock = cutLocks[cut.id] || null;
      const lockedOther = lock && lock.userId !== myId ? lock : null;
      const lockedSelf = lock && lock.userId === myId ? lock : null;

      const row = document.createElement('div');
      row.className = 'cut-row' + (lockedOther ? ' locked-other' : lockedSelf ? ' locked-self' : '');
      row.dataset.cutId = cut.id;
      row.draggable = true;

      row.addEventListener('dragstart', (e) => {
        if ((e.target as HTMLElement).closest('textarea, input, button')) {
          e.preventDefault();
          return;
        }
        dragSource = { sceneIdx: sIdx, cutIdx: cIdx };
        row.classList.add('dragging');
        e.dataTransfer?.setData('text/plain', `${sIdx}:${cIdx}`);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });

      row.addEventListener('dragend', () => {
        dragSource = null;
        row.classList.remove('dragging', 'drop-before', 'drop-after');
      });

      row.addEventListener('dragover', (e) => {
        if (!dragSource) return;
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height * 0.5;
        row.classList.toggle('drop-after', after);
        row.classList.toggle('drop-before', !after);
      });

      row.addEventListener('dragleave', () => {
        row.classList.remove('drop-before', 'drop-after');
      });

      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const after = row.classList.contains('drop-after');
        row.classList.remove('drop-before', 'drop-after');
        if (!dragSource) return;
        const { sceneIdx: fromS, cutIdx: fromC } = dragSource;
        dragSource = null;
        moveCut(fromS, fromC, sIdx, after ? cIdx + 1 : cIdx);
      });

      // Col 1: Scene
      const colScene = document.createElement('div');
      colScene.className = 'cell-scene' + (cIdx > 0 ? ' continued' : '');
      if (cIdx === 0) {
        const lbl = document.createElement('div');
        lbl.className = 'scene-label';
        lbl.textContent = scene.name;

        const acts = document.createElement('div');
        acts.className = 'scene-actions';

        const btnAddCut = document.createElement('button');
        btnAddCut.type = 'button';
        btnAddCut.className = 'btn xs primary';
        btnAddCut.textContent = '＋カット';
        btnAddCut.onclick = () => {
          const prev = scene.cuts[scene.cuts.length - 1];
          const newCut = createInitialCut('', prev?.sceneState);
          scene.cuts.push(newCut);
          renumberAll();
          renderBoard();
          queueBlendSync(scene.id);
          scheduleLocalAutoSave();
          if (cloud.isConnected()) cloud.sendAddCut(scene.id, newCut);
        };

        const sceneHasOtherLock = scene.cuts.some((c) => !!isLockedByOther(c.id));
        const btnDelScene = document.createElement('button');
        btnDelScene.type = 'button';
        btnDelScene.className = 'btn xs danger';
        btnDelScene.textContent = '削除';
        btnDelScene.disabled = project.scenes.length <= 1 || sceneHasOtherLock;
        btnDelScene.onclick = () => {
          if (project.scenes.length <= 1 || sceneHasOtherLock) return;
          if (!window.confirm(`${scene.name} を削除しますか？`)) return;
          const delId = scene.id;
          project.scenes.splice(sIdx, 1);
          renumberAll();
          renderBoard();
          scheduleLocalAutoSave();
          if (cloud.isConnected()) cloud.sendDeleteScene(delId);
        };

        acts.append(btnAddCut, btnDelScene);
        colScene.append(lbl, acts);
      } else {
        colScene.textContent = '│';
      }

      // Col 2: Cut
      const colCut = document.createElement('div');
      colCut.className = 'cell-cut';

      const grip = document.createElement('div');
      grip.className = 'cut-grip';
      grip.title = 'ドラッグして別カット・別シーンへ移動（ロック中でも移動可）';
      grip.textContent = '⠿';

      const cutLbl = document.createElement('div');
      cutLbl.className = 'cut-label';
      cutLbl.textContent = cut.cutNumber;

      const cutActs = document.createElement('div');
      cutActs.className = 'cut-actions';

      const isVeryFirst = sIdx === 0 && cIdx === 0;
      const isVeryLast = sIdx === project.scenes.length - 1 && cIdx === scene.cuts.length - 1;

      const btnUp = document.createElement('button');
      btnUp.type = 'button';
      btnUp.className = 'btn xs';
      btnUp.textContent = '▲';
      btnUp.title = '上へ移動（シーンまたぎ可）';
      btnUp.disabled = isVeryFirst;
      btnUp.onclick = () => stepMoveCut(sIdx, cIdx, -1);

      const btnDn = document.createElement('button');
      btnDn.type = 'button';
      btnDn.className = 'btn xs';
      btnDn.textContent = '▼';
      btnDn.title = '下へ移動（シーンまたぎ可）';
      btnDn.disabled = isVeryLast;
      btnDn.onclick = () => stepMoveCut(sIdx, cIdx, 1);

      const btnDup = document.createElement('button');
      btnDup.type = 'button';
      btnDup.className = 'btn xs';
      btnDup.textContent = '複';
      btnDup.title = 'このカットを複製';
      btnDup.onclick = () => {
        const copy = createInitialCut('', cut.sceneState);
        copy.cameraId = cut.cameraId;
        copy.thumbnailBase64 = cut.thumbnailBase64;
        copy.detail = cut.detail;
        copy.dialogue = cut.dialogue;
        scene.cuts.splice(cIdx + 1, 0, copy);
        renumberAll();
        renderBoard();
        queueBlendSync(scene.id);
        scheduleLocalAutoSave();
        if (cloud.isConnected()) cloud.sendAddCut(scene.id, copy, cIdx + 1);
      };

      const btnDelCut = document.createElement('button');
      btnDelCut.type = 'button';
      btnDelCut.className = 'btn xs danger';
      btnDelCut.textContent = '×';
      btnDelCut.title = lockedOther ? `${lockedOther.userName} さんが編集中のため削除不可` : 'カットを削除';
      btnDelCut.disabled = totalCuts <= 1 || !!lockedOther;
      btnDelCut.onclick = () => {
        if (totalCuts <= 1 || lockedOther) return;
        const delCutId = cut.id;
        scene.cuts.splice(cIdx, 1);
        renumberAll();
        renderBoard();
        scheduleLocalAutoSave();
        if (project.scenes.some((s) => s.id === scene.id)) {
          queueBlendSync(scene.id);
        }
        if (cloud.isConnected()) cloud.sendDeleteCut(delCutId);
      };

      cutActs.append(btnUp, btnDn, btnDup, btnDelCut);
      colCut.append(grip, cutLbl, cutActs);

      // Col 3: Storyboard Thumbnail + Lock Banner
      const colThumb = document.createElement('div');
      if (lock) {
        const banner = document.createElement('div');
        banner.className = 'lock-banner';
        banner.style.background = lock.color;
        banner.textContent = lockedOther ? `🔒 ${lock.userName} が編集中` : `✏️ 自分が編集中`;
        colThumb.appendChild(banner);
      }

      const thumbBox = document.createElement('div');
      thumbBox.className = 'thumb-box' + (lockedOther ? ' locked' : '');
      thumbBox.title = lockedOther
        ? `${lockedOther.userName} さんが編集中のためロックされています`
        : 'ダブルクリックして3Dレイアウト編集画面を開く';
      thumbBox.addEventListener('dblclick', () => void openCutEditor(scene, cut, cIdx));

      if (cut.thumbnailBase64) {
        const img = document.createElement('img');
        img.src = `data:image/png;base64,${cut.thumbnailBase64}`;
        img.alt = `${scene.name} ${cut.cutNumber}`;
        thumbBox.appendChild(img);
      } else {
        const empty = document.createElement('div');
        empty.className = 'thumb-empty';
        empty.innerHTML = lockedOther
          ? `🔒 ${lockedOther.userName} が編集中`
          : '未レンダリング<br><strong>ダブルクリック</strong>で3D編集画面を開く';
        thumbBox.appendChild(empty);
      }

      if (!lockedOther) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn small primary thumb-edit-btn';
        editBtn.textContent = '3D編集';
        editBtn.onclick = (e) => {
          e.stopPropagation();
          void openCutEditor(scene, cut, cIdx);
        };
        thumbBox.appendChild(editBtn);
      }
      colThumb.appendChild(thumbBox);

      const bindTextEvents = (ta: HTMLTextAreaElement, field: 'detail' | 'dialogue') => {
        ta.dataset.cutId = cut.id;
        ta.dataset.field = field;
        ta.disabled = !!lockedOther;

        ta.addEventListener('focus', () => {
          if (isLockedByOther(cut.id)) {
            ta.blur();
            return;
          }
          focusedTextCutId = cut.id;
          if (cloud.isConnected()) cloud.lockCut(cut.id);
        });

        ta.addEventListener('input', () => {
          if (field === 'detail') cut.detail = ta.value;
          else cut.dialogue = ta.value;
          scheduleLocalAutoSave();
          if (cloud.isConnected()) {
            const prevTimer = textDebounceTimers.get(cut.id);
            if (prevTimer !== undefined) window.clearTimeout(prevTimer);
            const t = window.setTimeout(() => {
              textDebounceTimers.delete(cut.id);
              cloud.sendCutText(cut.id, cut.detail, cut.dialogue);
            }, 600);
            textDebounceTimers.set(cut.id, t);
          }
        });

        ta.addEventListener('blur', () => {
          const prevTimer = textDebounceTimers.get(cut.id);
          if (prevTimer !== undefined) {
            window.clearTimeout(prevTimer);
            textDebounceTimers.delete(cut.id);
            if (cloud.isConnected()) cloud.sendCutText(cut.id, cut.detail, cut.dialogue);
          }
          window.setTimeout(() => {
            const nowActive = document.activeElement as HTMLElement | null;
            const stillSameCut = nowActive instanceof HTMLTextAreaElement && nowActive.dataset.cutId === cut.id;
            if (!stillSameCut) {
              if (focusedTextCutId === cut.id) focusedTextCutId = null;
              if (editing3DCutId !== cut.id && cloud.isConnected()) {
                cloud.unlockCut(cut.id);
              }
            }
          }, 60);
        });
      };

      // Col 4: Detail
      const colDetail = document.createElement('div');
      colDetail.className = 'cell-text';
      const detailTa = document.createElement('textarea');
      detailTa.className = 'ta-detail';
      detailTa.placeholder = lockedOther ? `${lockedOther.userName} が編集中…` : 'アクション・カメラワーク・演出メモを入力…';
      detailTa.value = cut.detail;
      bindTextEvents(detailTa, 'detail');
      colDetail.appendChild(detailTa);

      // Col 5: Dialogue
      const colDialog = document.createElement('div');
      colDialog.className = 'cell-text';
      const dialogTa = document.createElement('textarea');
      dialogTa.className = 'ta-dialogue';
      dialogTa.placeholder = lockedOther ? `${lockedOther.userName} が編集中…` : 'セリフ・モノローグ・SE を入力…';
      dialogTa.value = cut.dialogue;
      bindTextEvents(dialogTa, 'dialogue');
      colDialog.appendChild(dialogTa);

      row.append(colScene, colCut, colThumb, colDetail, colDialog);
      group.appendChild(row);
    });

    el.boardBody.appendChild(group);
  });

  if (activeKey) {
    const sel = `.cut-row[data-cut-id="${activeKey.cutId}"] textarea[data-field="${activeKey.field}"]`;
    const ta = el.boardBody.querySelector<HTMLTextAreaElement>(sel);
    if (ta && !ta.disabled) {
      ta.focus();
      ta.setSelectionRange(activeKey.selStart, activeKey.selEnd);
    }
  }
}

async function refreshBlenderStatus(): Promise<void> {
  if (!window.storyboardAPI) return;
  try {
    const st = await window.storyboardAPI.getBlenderStatus();
    el.statusDot.className = 'dot ' + (st.running ? 'ok' : st.lastError ? 'bad' : '');
    if (st.running) {
      el.statusText.textContent = `Blender ${st.blenderVersion ?? ''} 稼働中`;
    } else if (st.lastError) {
      el.statusText.textContent = 'Blender エラー';
    } else {
      el.statusText.textContent = st.blenderPath ? 'Blender 待機中' : 'Blender 未配置';
    }
  } catch {
    el.statusDot.className = 'dot bad';
    el.statusText.textContent = 'バックエンドエラー';
  }
}

function applyCutUpdateFromEditor(update: EditorCutUpdate): void {
  const loc = findCutLocation(update.cutId);
  if (!loc) return;
  loc.scene.renderStyle = update.renderStyle;
  loc.scene.renderWidth = update.renderWidth;
  loc.scene.renderHeight = update.renderHeight;
  loc.cut.cameraId = update.cameraId;
  loc.cut.sceneState = update.sceneState;
  if (update.thumbnailBase64 !== undefined) {
    loc.cut.thumbnailBase64 = update.thumbnailBase64;
  }
  renderBoard();
  queueBlendSync(loc.scene.id);
  scheduleLocalAutoSave();

  if (cloud.isConnected()) {
    cloud.sendCut3D({
      cutId: loc.cut.id,
      cameraId: loc.cut.cameraId,
      renderStyle: loc.scene.renderStyle,
      renderWidth: loc.scene.renderWidth,
      renderHeight: loc.scene.renderHeight,
      sceneState: loc.cut.sceneState,
      thumbnailBase64: update.thumbnailBase64,
    });
  }
}

// Header events
el.btnBackLauncher.addEventListener('click', () => {
  void window.storyboardAPI?.focusLauncher();
});

el.projectTitle.addEventListener('change', () => {
  project.title = el.projectTitle.value.trim() || '無題の絵コンテプロジェクト';
  document.title = `Storyboard Studio — ${project.title}`;
  scheduleLocalAutoSave();
  if (cloud.isConnected()) cloud.sendTitle(project.title);
});

el.btnAddScene.addEventListener('click', () => {
  const newScene = createInitialSceneEntry(project.scenes.length + 1);
  project.scenes.push(newScene);
  renumberAll();
  renderBoard();
  queueBlendSync(newScene.id);
  scheduleLocalAutoSave();
  if (cloud.isConnected()) cloud.sendAddScene(newScene);
});

// IPC events
window.storyboardAPI?.onBoardLoadProject((payload) => {
  applyBoardLaunchPayload(payload);
});

window.storyboardAPI?.onBoardCutUpdated((update) => {
  applyCutUpdateFromEditor(update);
});

window.storyboardAPI?.onBoardEditorClosed(({ cutId }) => {
  if (editing3DCutId === cutId) {
    editing3DCutId = null;
    if (focusedTextCutId !== cutId && cloud.isConnected()) {
      cloud.unlockCut(cutId);
    }
    void drainBlendSync();
  }
});

// Boot
initWindowControls();
void (async () => {
  const initial = await window.storyboardAPI?.getInitialBoardProject();
  if (initial) {
    applyBoardLaunchPayload(initial);
  } else {
    renumberAll();
    renderBoard();
  }
  await refreshBlenderStatus();
})();
