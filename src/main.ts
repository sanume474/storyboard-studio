import './styles.css';
import { PlanCanvas } from './canvas2d';
import { InteractivePreview3D } from './preview3d';
import { initWindowControls } from './winControls';
import type {
  ActorPose,
  CameraItem,
  CollectionItem,
  EditorCutPayload,
  PropKind,
  RenderRequest,
  RenderStyle,
  SceneData,
  SelectedRef,
} from './types';

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

interface LibraryGroup {
  id: string;
  label: string;
  open: boolean;
  items: { key: string; label: string }[];
}

const LIBRARY_GROUPS: LibraryGroup[] = [
  {
    id: 'grp_cam',
    label: '📷 カメラ・撮影',
    open: true,
    items: [{ key: 'camera', label: '📷 カメラ' }],
  },
  {
    id: 'grp_cast',
    label: '🧍 人物・キャスト',
    open: true,
    items: [
      { key: 'actor_stand', label: '🧍 立ちキャラ' },
      { key: 'actor_sit', label: '🪑 座りキャラ' },
    ],
  },
  {
    id: 'grp_arch',
    label: '🧱 建築・セット',
    open: true,
    items: [{ key: 'wall', label: '🧱 壁' }],
  },
  {
    id: 'grp_props',
    label: '🛋 家具・小道具',
    open: true,
    items: [
      { key: 'table', label: '🪑 テーブル' },
      { key: 'chair', label: '💺 椅子' },
      { key: 'sofa', label: '🛋 ソファ' },
      { key: 'bed', label: '🛏 ベッド' },
      { key: 'box', label: '📦 ボックス' },
    ],
  },
];

function defaultCollections(): CollectionItem[] {
  return [
    { id: 'col_cameras', name: 'Cameras', visible: true, locked: false, collapsed: false },
    { id: 'col_actors', name: 'Actors', visible: true, locked: false, collapsed: false },
    { id: 'col_arch', name: 'Architecture', visible: true, locked: false, collapsed: false },
    { id: 'col_props', name: 'Props', visible: true, locked: false, collapsed: false },
  ];
}

function createInitialScene(): SceneData {
  return {
    collections: defaultCollections(),
    cameras: [
      {
        id: 'cam_1',
        name: 'Cam A',
        x: 0,
        y: -4.2,
        height: 1.5,
        rot: 0,
        tilt: -4,
        roll: 0,
        focal: 35,
        sensorWidth: 36,
        collectionId: 'col_cameras',
        visible: true,
        locked: false,
      },
    ],
    actors: [
      {
        id: 'act_1',
        name: 'Actor 1',
        x: -0.6,
        y: 0.4,
        z: 0,
        rot: 155,
        height: 1.72,
        pose: 'stand',
        collectionId: 'col_actors',
        visible: true,
        locked: false,
      },
      {
        id: 'act_2',
        name: 'Actor 2',
        x: 0.85,
        y: 0.9,
        z: 0,
        rot: 210,
        height: 1.65,
        pose: 'sit',
        collectionId: 'col_actors',
        visible: true,
        locked: false,
      },
    ],
    walls: [
      { id: 'wall_1', name: '壁 1', x1: -4, y1: 3, x2: 4, y2: 3, height: 2.8, thickness: 0.16, collectionId: 'col_arch', visible: true, locked: false },
      { id: 'wall_2', name: '壁 2', x1: -4, y1: -3, x2: -4, y2: 3, height: 2.8, thickness: 0.16, collectionId: 'col_arch', visible: true, locked: false },
    ],
    props: [
      {
        id: 'prop_1',
        name: 'テーブル',
        kind: 'table',
        x: 0.9,
        y: 0.1,
        z: 0,
        rot: 0,
        width: 1.3,
        depth: 0.75,
        height: 0.74,
        collectionId: 'col_props',
        visible: true,
        locked: false,
      },
      {
        id: 'prop_2',
        name: '椅子',
        kind: 'chair',
        x: 0.85,
        y: 0.9,
        z: 0,
        rot: 180,
        width: 0.5,
        depth: 0.5,
        height: 0.86,
        collectionId: 'col_props',
        visible: true,
        locked: false,
      },
    ],
  };
}

let scene: SceneData = createInitialScene();
let selected: SelectedRef = { type: 'camera', id: 'cam_1' };
let activeCameraId: string | null = 'cam_1';
let renderStyle: RenderStyle = 'workbench';
let renderSize = { width: 768, height: 432 };
let lastImageDataUrl: string | null = null;
let lastImageBase64: string | null = null;
let isInteracting = false;
let editContext: { sceneId: string; sceneName: string; cutId: string; cutNumber: string; frame: number } | null = null;

const undoStack: string[] = [];
const redoStack: string[] = [];

function snapshot(): string {
  return JSON.stringify(scene);
}

function pushUndo(): void {
  undoStack.push(snapshot());
  if (undoStack.length > 60) undoStack.shift();
  redoStack.length = 0;
}

let renderInFlight = false;
let renderQueued = false;
let debounceTimer: number | null = null;
let wheelCommitTimer: number | null = null;

const el = {
  planCanvas: document.getElementById('planCanvas') as HTMLCanvasElement,
  libGroups: document.getElementById('libGroups') as HTMLDivElement,
  outlinerTree: document.getElementById('outlinerTree') as HTMLDivElement,
  btnAddCollection: document.getElementById('btnAddCollection') as HTMLButtonElement,
  objCount: document.getElementById('objCount') as HTMLSpanElement,
  inspBody: document.getElementById('inspBody') as HTMLDivElement,
  btnDeleteSelected: document.getElementById('btnDeleteSelected') as HTMLButtonElement,
  vfViewport: document.getElementById('vfViewport') as HTMLDivElement,
  vf3d: document.getElementById('vf3d') as HTMLCanvasElement,
  vfCamSelect: document.getElementById('vfCamSelect') as HTMLSelectElement,
  vfStyle: document.getElementById('vfStyle') as HTMLSelectElement,
  vfAspect: document.getElementById('vfAspect') as HTMLSelectElement,
  vfImg: document.getElementById('vfImg') as HTMLImageElement,
  vfPlaceholder: document.getElementById('vfPlaceholder') as HTMLDivElement,
  vfModeBadge: document.getElementById('vfModeBadge') as HTMLDivElement,
  vfOverlay: document.getElementById('vfOverlay') as HTMLDivElement,
  vfSpinner: document.getElementById('vfSpinner') as HTMLDivElement,
  vfHeightLbl: document.getElementById('vfHeightLbl') as HTMLSpanElement,
  btnCamUp: document.getElementById('btnCamUp') as HTMLButtonElement,
  btnCamDown: document.getElementById('btnCamDown') as HTMLButtonElement,
  statusDot: document.getElementById('statusDot') as HTMLSpanElement,
  statusText: document.getElementById('statusText') as HTMLSpanElement,
  btnRenderNow: document.getElementById('btnRenderNow') as HTMLButtonElement,
  btnSavePng: document.getElementById('btnSavePng') as HTMLButtonElement,
  btnRestartBlender: document.getElementById('btnRestartBlender') as HTMLButtonElement,
  btnUndo: document.getElementById('btnUndo') as HTMLButtonElement,
  btnRedo: document.getElementById('btnRedo') as HTMLButtonElement,
  btnSaveJson: document.getElementById('btnSaveJson') as HTMLButtonElement,
  btnLoadJson: document.getElementById('btnLoadJson') as HTMLButtonElement,
  fileLoadJson: document.getElementById('fileLoadJson') as HTMLInputElement,
  btnZoomIn: document.getElementById('btnZoomIn') as HTMLButtonElement,
  btnZoomOut: document.getElementById('btnZoomOut') as HTMLButtonElement,
  btnZoomFit: document.getElementById('btnZoomFit') as HTMLButtonElement,
  toast: document.getElementById('toast') as HTMLDivElement,
  cutContextBadge: document.getElementById('cutContextBadge') as HTMLSpanElement | null,
};

function syncToParent(thumbB64?: string | null): void {
  if (!editContext || !window.storyboardAPI) return;
  void window.storyboardAPI.syncCutToBoard({
    sceneId: editContext.sceneId,
    sceneName: editContext.sceneName,
    cutId: editContext.cutId,
    cutNumber: editContext.cutNumber,
    frame: editContext.frame,
    cameraId: activeCameraId,
    renderStyle,
    renderWidth: renderSize.width,
    renderHeight: renderSize.height,
    sceneState: JSON.parse(JSON.stringify(scene)) as SceneData,
    thumbnailBase64: thumbB64 !== undefined ? thumbB64 : lastImageBase64,
  });
}

function applyEditorPayload(payload: EditorCutPayload): void {
  editContext = {
    sceneId: payload.sceneId,
    sceneName: payload.sceneName,
    cutId: payload.cutId,
    cutNumber: payload.cutNumber,
    frame: payload.frame,
  };
  scene = JSON.parse(JSON.stringify(payload.sceneState)) as SceneData;
  if (!Array.isArray(scene.collections) || !scene.collections.length) {
    scene.collections = defaultCollections();
  }
  activeCameraId = payload.cameraId || scene.cameras[0]?.id || null;
  selected = activeCameraId ? { type: 'camera', id: activeCameraId } : null;
  renderStyle = payload.renderStyle || 'freestyle';
  renderSize = { width: payload.renderWidth || 768, height: payload.renderHeight || 432 };
  el.vfStyle.value = renderStyle;
  const aspectVal = `${renderSize.width}x${renderSize.height}`;
  if (Array.from(el.vfAspect.options).some((o) => o.value === aspectVal)) {
    el.vfAspect.value = aspectVal;
  }
  preview3d.setAspect(renderSize.width, renderSize.height);
  preview3d.setStyle(renderStyle);

  if (el.cutContextBadge) {
    el.cutContextBadge.textContent = `${payload.sceneName} · ${payload.cutNumber}`;
  }
  document.title = `レイアウト編集 — ${payload.sceneName} / ${payload.cutNumber}`;

  undoStack.length = 0;
  redoStack.length = 0;

  if (payload.thumbnailBase64) {
    lastImageBase64 = payload.thumbnailBase64;
    lastImageDataUrl = `data:image/png;base64,${payload.thumbnailBase64}`;
    el.vfImg.src = lastImageDataUrl;
    el.vfImg.hidden = false;
    el.vfPlaceholder.hidden = true;
    el.vfViewport.classList.remove('live');
    el.vfModeBadge.textContent = `静止画 (${styleLabel(renderStyle)})`;
  } else {
    lastImageBase64 = null;
    lastImageDataUrl = null;
    el.vfImg.hidden = true;
  }

  refreshAll(false);
  resizePreview3D();
  preview3d.renderOnce();
  if (!payload.thumbnailBase64) {
    scheduleRender(120);
  }
}

const preview3d = new InteractivePreview3D(el.vf3d);

function resizePreview3D(): void {
  const rect = el.vfViewport.getBoundingClientRect();
  preview3d.resize(rect.width, rect.height);
  if (isInteracting || el.vfViewport.classList.contains('live')) {
    preview3d.renderOnce();
  }
}
window.addEventListener('resize', resizePreview3D);

function getActiveCamera(): CameraItem | null {
  return scene.cameras.find((c) => c.id === activeCameraId) || scene.cameras[0] || null;
}

function updateHeightBadge(): void {
  const cam = getActiveCamera();
  el.vfHeightLbl.textContent = cam ? `${cam.height.toFixed(2)}m` : '--';
}

function styleLabel(style: RenderStyle): string {
  return style === 'freestyle' ? '漫画線画' : 'Workbench';
}

function beginLivePreview(): void {
  isInteracting = true;
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  el.vfViewport.classList.add('live');
  el.vfPlaceholder.hidden = true;
  el.vfModeBadge.textContent = `LIVE 30fps (${styleLabel(renderStyle)})`;
  preview3d.setStyle(renderStyle);
  preview3d.updateState(scene, activeCameraId);
  preview3d.startInteractive();
  updateHeightBadge();
}

function updateLivePreview(): void {
  preview3d.updateState(scene, activeCameraId);
  updateHeightBadge();
  const cam = getActiveCamera();
  if (cam) {
    el.vfOverlay.textContent = `${cam.name} · ${Math.round(cam.focal)}mm · Pan ${Math.round(cam.rot)}° · Tilt ${Math.round(cam.tilt)}° · H ${cam.height.toFixed(2)}m`;
  }
}

function endLivePreviewAndRender(): void {
  isInteracting = false;
  preview3d.updateState(scene, activeCameraId);
  preview3d.stopInteractive();
  el.vfModeBadge.textContent = `Blender 生成中 (${styleLabel(renderStyle)})`;
  scheduleRender(60);
}

const plan = new PlanCanvas(el.planCanvas, {
  getScene: () => scene,
  getSelected: () => selected,
  onSelect: (ref) => {
    selected = ref;
    if (ref?.type === 'camera') {
      activeCameraId = ref.id;
      syncCameraSelector();
      updateHeightBadge();
      preview3d.updateState(scene, activeCameraId);
      scheduleRender(50);
    }
    renderOutliner();
    renderInspector();
    plan.draw();
  },
  onInteractStart: () => {
    beginLivePreview();
  },
  onChangeLive: () => {
    updateLivePreview();
    renderInspector();
  },
  onCommit: () => {
    pushUndo();
    renderOutliner();
    renderInspector();
    endLivePreviewAndRender();
  },
});

// Direct Viewfinder drag controls
let vfDrag: {
  mode: 'angle' | 'height';
  cam: CameraItem;
  startX: number;
  startY: number;
  origRot: number;
  origTilt: number;
  origHeight: number;
} | null = null;

el.vfViewport.addEventListener('contextmenu', (e) => e.preventDefault());

el.vfViewport.addEventListener('pointerdown', (e) => {
  if ((e.target as HTMLElement).closest('.vf-height-pad')) return;
  const cam = getActiveCamera();
  if (!cam) return;
  if (e.button !== 0 && e.button !== 2) return;

  const isHeight = e.button === 2 || e.shiftKey || e.altKey;
  vfDrag = {
    mode: isHeight ? 'height' : 'angle',
    cam,
    startX: e.clientX,
    startY: e.clientY,
    origRot: cam.rot,
    origTilt: cam.tilt,
    origHeight: cam.height,
  };
  el.vfViewport.classList.add('dragging');
  if (isHeight) el.vfViewport.classList.add('dragging-height');
  el.vfViewport.setPointerCapture(e.pointerId);
  beginLivePreview();
});

el.vfViewport.addEventListener('pointermove', (e) => {
  if (!vfDrag) return;
  const dx = e.clientX - vfDrag.startX;
  const dy = e.clientY - vfDrag.startY;
  const c = vfDrag.cam;

  if (vfDrag.mode === 'height') {
    const nextH = vfDrag.origHeight - dy * 0.012;
    c.height = Math.max(0.15, Math.min(15, Math.round(nextH * 20) / 20));
  } else {
    c.rot = ((vfDrag.origRot + dx * 0.35) % 360 + 360) % 360;
    c.tilt = Math.max(-85, Math.min(85, vfDrag.origTilt - dy * 0.25));
  }

  plan.draw();
  updateLivePreview();
  if (selected?.type === 'camera' && selected.id === c.id) {
    renderInspector();
  }
});

const finishVfDrag = (e: PointerEvent) => {
  if (!vfDrag) return;
  vfDrag = null;
  el.vfViewport.classList.remove('dragging', 'dragging-height');
  if (el.vfViewport.hasPointerCapture(e.pointerId)) {
    el.vfViewport.releasePointerCapture(e.pointerId);
  }
  pushUndo();
  renderOutliner();
  renderInspector();
  endLivePreviewAndRender();
};

el.vfViewport.addEventListener('pointerup', finishVfDrag);
el.vfViewport.addEventListener('pointercancel', finishVfDrag);

el.vfViewport.addEventListener('wheel', (e) => {
  e.preventDefault();
  const cam = getActiveCamera();
  if (!cam) return;
  if (!isInteracting) beginLivePreview();
  const step = e.deltaY < 0 ? 2 : -2;
  cam.focal = Math.max(10, Math.min(200, Math.round(cam.focal + step)));
  syncCameraSelector();
  plan.draw();
  updateLivePreview();
  if (selected?.type === 'camera' && selected.id === cam.id) renderInspector();

  if (wheelCommitTimer !== null) window.clearTimeout(wheelCommitTimer);
  wheelCommitTimer = window.setTimeout(() => {
    wheelCommitTimer = null;
    pushUndo();
    renderOutliner();
    endLivePreviewAndRender();
  }, 220);
}, { passive: false });

function nudgeCameraHeight(delta: number): void {
  const cam = getActiveCamera();
  if (!cam) return;
  pushUndo();
  cam.height = Math.max(0.15, Math.min(15, Math.round((cam.height + delta) * 20) / 20));
  updateHeightBadge();
  preview3d.updateState(scene, activeCameraId);
  preview3d.renderOnce();
  if (selected?.type === 'camera' && selected.id === cam.id) renderInspector();
  scheduleRender(120);
}
el.btnCamUp.addEventListener('click', () => nudgeCameraHeight(0.15));
el.btnCamDown.addEventListener('click', () => nudgeCameraHeight(-0.15));

function ensureCollection(id: string, fallbackName: string): string {
  if (!scene.collections.some((c) => c.id === id)) {
    scene.collections.push({ id, name: fallbackName, visible: true, locked: false, collapsed: false });
  }
  return id;
}

function buildLibraryUI(): void {
  el.libGroups.innerHTML = '';
  for (const grp of LIBRARY_GROUPS) {
    const details = document.createElement('details');
    details.className = 'lib-group';
    if (grp.open) details.open = true;
    const summary = document.createElement('summary');
    summary.textContent = grp.label;
    const grid = document.createElement('div');
    grid.className = 'lib-grid';
    for (const item of grp.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lib-btn';
      btn.textContent = item.label;
      btn.addEventListener('click', () => addItem(item.key));
      grid.appendChild(btn);
    }
    details.append(summary, grid);
    el.libGroups.appendChild(details);
  }
}

function addItem(kind: string): void {
  pushUndo();
  if (kind === 'camera') {
    const colId = ensureCollection('col_cameras', 'Cameras');
    const n = scene.cameras.length + 1;
    const letter = String.fromCharCode(64 + Math.min(26, n));
    const id = uid('cam');
    scene.cameras.push({
      id,
      name: `Cam ${letter}`,
      x: 1.2 * ((n - 1) % 3),
      y: -3.5,
      height: 1.5,
      rot: 0,
      tilt: 0,
      roll: 0,
      focal: 35,
      sensorWidth: 36,
      collectionId: colId,
      visible: true,
      locked: false,
    });
    selected = { type: 'camera', id };
    activeCameraId = id;
  } else if (kind === 'actor_stand' || kind === 'actor_sit') {
    const colId = ensureCollection('col_actors', 'Actors');
    const n = scene.actors.length + 1;
    const id = uid('act');
    scene.actors.push({
      id,
      name: `Actor ${n}`,
      x: (n - 1) * 0.8 - 0.5,
      y: 0,
      z: 0,
      rot: 180,
      height: 1.7,
      pose: kind === 'actor_sit' ? 'sit' : 'stand',
      collectionId: colId,
      visible: true,
      locked: false,
    });
    selected = { type: 'actor', id };
  } else if (kind === 'wall') {
    const colId = ensureCollection('col_arch', 'Architecture');
    const n = scene.walls.length;
    const offset = (n % 4) * 0.5;
    const id = uid('wall');
    scene.walls.push({
      id,
      name: `壁 ${n + 1}`,
      x1: -1.5 + offset,
      y1: 1.5 - offset,
      x2: 1.5 + offset,
      y2: 1.5 - offset,
      height: 2.8,
      thickness: 0.16,
      collectionId: colId,
      visible: true,
      locked: false,
    });
    selected = { type: 'wall', id };
  } else {
    const colId = ensureCollection('col_props', 'Props');
    const presets: Record<PropKind, { name: string; w: number; d: number; h: number }> = {
      table: { name: 'テーブル', w: 1.4, d: 0.8, h: 0.74 },
      chair: { name: '椅子', w: 0.5, d: 0.5, h: 0.86 },
      sofa: { name: 'ソファ', w: 2.0, d: 0.9, h: 0.85 },
      bed: { name: 'ベッド', w: 1.4, d: 2.0, h: 0.55 },
      box: { name: 'ボックス', w: 0.8, d: 0.8, h: 0.8 },
    };
    const pk = (kind in presets ? kind : 'box') as PropKind;
    const p = presets[pk];
    const id = uid('prop');
    scene.props.push({
      id,
      name: p.name,
      kind: pk,
      x: 0,
      y: 0,
      z: 0,
      rot: 0,
      width: p.w,
      depth: p.d,
      height: p.h,
      collectionId: colId,
      visible: true,
      locked: false,
    });
    selected = { type: 'prop', id };
  }
  refreshAll(true);
}

function deleteSelected(): void {
  if (!selected) return;
  pushUndo();
  const s = selected;
  if (s.type === 'camera') {
    scene.cameras = scene.cameras.filter((c) => c.id !== s.id);
    if (activeCameraId === s.id) activeCameraId = scene.cameras[0]?.id ?? null;
  } else if (s.type === 'actor') {
    scene.actors = scene.actors.filter((a) => a.id !== s.id);
  } else if (s.type === 'wall') {
    scene.walls = scene.walls.filter((w) => w.id !== s.id);
  } else if (s.type === 'prop') {
    scene.props = scene.props.filter((p) => p.id !== s.id);
  }
  selected = null;
  refreshAll(true);
}

function syncCameraSelector(): void {
  el.vfCamSelect.innerHTML = '';
  for (const c of scene.cameras) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.name} (${Math.round(c.focal)}mm)`;
    el.vfCamSelect.appendChild(opt);
  }
  if (!scene.cameras.some((c) => c.id === activeCameraId)) {
    activeCameraId = scene.cameras[0]?.id ?? null;
  }
  if (activeCameraId) el.vfCamSelect.value = activeCameraId;
  updateHeightBadge();
}

interface OutlinerEntry {
  ref: NonNullable<SelectedRef>;
  collectionId: string;
  label: string;
  tag: string;
  visible: boolean;
  locked: boolean;
  toggleVisible: () => void;
  toggleLocked: () => void;
}

function collectOutlinerEntries(): OutlinerEntry[] {
  const entries: OutlinerEntry[] = [];
  scene.cameras.forEach((c) =>
    entries.push({
      ref: { type: 'camera', id: c.id },
      collectionId: c.collectionId || 'col_cameras',
      label: `📷 ${c.name}`,
      tag: `${Math.round(c.focal)}mm`,
      visible: c.visible !== false,
      locked: !!c.locked,
      toggleVisible: () => { c.visible = c.visible === false; },
      toggleLocked: () => { c.locked = !c.locked; },
    })
  );
  scene.actors.forEach((a) =>
    entries.push({
      ref: { type: 'actor', id: a.id },
      collectionId: a.collectionId || 'col_actors',
      label: `🧍 ${a.name}`,
      tag: a.pose,
      visible: a.visible !== false,
      locked: !!a.locked,
      toggleVisible: () => { a.visible = a.visible === false; },
      toggleLocked: () => { a.locked = !a.locked; },
    })
  );
  scene.walls.forEach((w, idx) => {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1).toFixed(1);
    entries.push({
      ref: { type: 'wall', id: w.id },
      collectionId: w.collectionId || 'col_arch',
      label: `🧱 ${w.name || `壁 ${idx + 1}`}`,
      tag: `${len}m`,
      visible: w.visible !== false,
      locked: !!w.locked,
      toggleVisible: () => { w.visible = w.visible === false; },
      toggleLocked: () => { w.locked = !w.locked; },
    });
  });
  scene.props.forEach((p) =>
    entries.push({
      ref: { type: 'prop', id: p.id },
      collectionId: p.collectionId || 'col_props',
      label: `📦 ${p.name}`,
      tag: p.kind,
      visible: p.visible !== false,
      locked: !!p.locked,
      toggleVisible: () => { p.visible = p.visible === false; },
      toggleLocked: () => { p.locked = !p.locked; },
    })
  );
  return entries;
}

function renderOutliner(): void {
  el.outlinerTree.innerHTML = '';
  const entries = collectOutlinerEntries();
  el.objCount.textContent = String(entries.length);

  const rootHdr = document.createElement('div');
  rootHdr.className = 'ol-root';
  rootHdr.textContent = '🎬 Scene Collection';
  el.outlinerTree.appendChild(rootHdr);

  for (const col of scene.collections) {
    const members = entries.filter((e) => e.collectionId === col.id);

    const colRow = document.createElement('div');
    colRow.className = 'ol-col-row';

    const caret = document.createElement('button');
    caret.type = 'button';
    caret.className = 'ol-caret';
    caret.textContent = col.collapsed ? '▸' : '▾';
    caret.onclick = () => {
      col.collapsed = !col.collapsed;
      renderOutliner();
    };

    const nameSpan = document.createElement('span');
    nameSpan.className = 'ol-col-name';
    nameSpan.textContent = `📁 ${col.name}`;

    const cntSpan = document.createElement('span');
    cntSpan.className = 'ol-col-cnt';
    cntSpan.textContent = String(members.length);

    const visBtn = document.createElement('button');
    visBtn.type = 'button';
    visBtn.className = 'ol-icon-btn' + (col.visible ? '' : ' off');
    visBtn.title = col.visible ? 'グループを非表示' : 'グループを表示';
    visBtn.textContent = col.visible ? '👁' : '🚫';
    visBtn.onclick = () => {
      pushUndo();
      col.visible = !col.visible;
      refreshAll(true);
    };

    const lockBtn = document.createElement('button');
    lockBtn.type = 'button';
    lockBtn.className = 'ol-icon-btn' + (col.locked ? ' active' : ' off');
    lockBtn.title = col.locked ? 'ロック解除' : 'グループをロック';
    lockBtn.textContent = col.locked ? '🔒' : '🔓';
    lockBtn.onclick = () => {
      pushUndo();
      col.locked = !col.locked;
      renderOutliner();
    };

    colRow.append(caret, nameSpan, cntSpan, visBtn, lockBtn);
    el.outlinerTree.appendChild(colRow);

    if (!col.collapsed) {
      const childWrap = document.createElement('div');
      childWrap.className = 'ol-children';
      for (const m of members) {
        const row = document.createElement('div');
        row.className = 'ol-item-row';
        if (selected && selected.type === m.ref.type && selected.id === m.ref.id) {
          row.classList.add('selected');
        }
        if (!m.visible || !col.visible) row.classList.add('hidden-item');

        const selBtn = document.createElement('button');
        selBtn.type = 'button';
        selBtn.className = 'ol-item-btn';
        selBtn.innerHTML = `<span>${escapeHtml(m.label)}</span><span class="obj-tag">${m.tag}</span>`;
        selBtn.onclick = () => {
          selected = m.ref;
          if (m.ref.type === 'camera') {
            activeCameraId = m.ref.id;
            syncCameraSelector();
            scheduleRender(50);
          }
          renderOutliner();
          renderInspector();
          plan.draw();
        };

        const itemVis = document.createElement('button');
        itemVis.type = 'button';
        itemVis.className = 'ol-icon-btn' + (m.visible ? '' : ' off');
        itemVis.title = m.visible ? '非表示' : '表示';
        itemVis.textContent = m.visible ? '👁' : '🚫';
        itemVis.onclick = () => {
          pushUndo();
          m.toggleVisible();
          refreshAll(true);
        };

        const itemLock = document.createElement('button');
        itemLock.type = 'button';
        itemLock.className = 'ol-icon-btn' + (m.locked ? ' active' : ' off');
        itemLock.title = m.locked ? 'ロック解除' : 'ロック';
        itemLock.textContent = m.locked ? '🔒' : '🔓';
        itemLock.onclick = () => {
          pushUndo();
          m.toggleLocked();
          renderOutliner();
        };

        row.append(selBtn, itemVis, itemLock);
        childWrap.appendChild(row);
      }
      el.outlinerTree.appendChild(childWrap);
    }
  }
}

function renderInspector(): void {
  if (el.inspBody.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT') {
    return;
  }
  el.inspBody.innerHTML = '';
  el.btnDeleteSelected.hidden = !selected;

  if (!selected) {
    el.inspBody.innerHTML = '<p class="empty-msg">平面図またはアウトライナーからオブジェクトを選択してください。</p>';
    return;
  }

  const addText = (label: string, value: string, onChange: (v: string) => void) => {
    const row = document.createElement('div');
    row.className = 'field';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = value;
    inp.addEventListener('change', () => {
      pushUndo();
      onChange(inp.value);
      refreshAll(true);
    });
    row.append(lbl, inp);
    el.inspBody.appendChild(row);
  };

  const addNum = (label: string, value: number, step: number, onChange: (v: number) => void, min?: number, max?: number) => {
    const row = document.createElement('div');
    row.className = 'field';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.step = String(step);
    if (min !== undefined) inp.min = String(min);
    if (max !== undefined) inp.max = String(max);
    inp.value = String(Number(value.toFixed(2)));
    inp.addEventListener('change', () => {
      const n = Number(inp.value);
      if (Number.isNaN(n)) return;
      pushUndo();
      onChange(n);
      refreshAll(true);
    });
    row.append(lbl, inp);
    el.inspBody.appendChild(row);
  };

  const addSelect = (label: string, value: string, options: [string, string][], onChange: (v: string) => void) => {
    const row = document.createElement('div');
    row.className = 'field';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const sel = document.createElement('select');
    for (const [val, txt] of options) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      sel.appendChild(o);
    }
    sel.value = value;
    sel.addEventListener('change', () => {
      pushUndo();
      onChange(sel.value);
      refreshAll(true);
    });
    row.append(lbl, sel);
    el.inspBody.appendChild(row);
  };

  const colOpts: [string, string][] = scene.collections.map((c) => [c.id, c.name]);

  if (selected.type === 'camera') {
    const c = scene.cameras.find((o) => o.id === selected!.id);
    if (!c) return;
    addText('名前', c.name, (v) => (c.name = v));
    addSelect('グループ', c.collectionId || 'col_cameras', colOpts, (v) => (c.collectionId = v));
    addNum('焦点距離 (mm)', c.focal, 1, (v) => (c.focal = Math.max(8, Math.min(300, v))), 8, 300);
    addNum('センサー幅 (mm)', c.sensorWidth, 0.5, (v) => (c.sensorWidth = Math.max(10, Math.min(70, v))), 10, 70);
    addNum('X 座標 (m)', c.x, 0.1, (v) => (c.x = v));
    addNum('Y 座標 (m)', c.y, 0.1, (v) => (c.y = v));
    addNum('高さ Z (m)', c.height, 0.05, (v) => (c.height = Math.max(0.1, v)), 0.1, 20);
    addNum('パン角度 (°)', c.rot, 5, (v) => (c.rot = v));
    addNum('チルト角 (°)', c.tilt, 2, (v) => (c.tilt = Math.max(-89, Math.min(89, v))), -89, 89);
    addNum('ロール角 (°)', c.roll, 2, (v) => (c.roll = Math.max(-90, Math.min(90, v))), -90, 90);
  } else if (selected.type === 'actor') {
    const a = scene.actors.find((o) => o.id === selected!.id);
    if (!a) return;
    addText('名前', a.name, (v) => (a.name = v));
    addSelect('グループ', a.collectionId || 'col_actors', colOpts, (v) => (a.collectionId = v));
    addSelect('ポーズ', a.pose, [['stand', '立ち (Stand)'], ['sit', '座り (Sit)']], (v) => (a.pose = v as ActorPose));
    addNum('身長 (m)', a.height, 0.05, (v) => (a.height = Math.max(0.6, Math.min(2.4, v))), 0.6, 2.4);
    addNum('X 座標 (m)', a.x, 0.1, (v) => (a.x = v));
    addNum('Y 座標 (m)', a.y, 0.1, (v) => (a.y = v));
    addNum('高さ Z (m)', a.z, 0.05, (v) => (a.z = v));
    addNum('向き (°)', a.rot, 5, (v) => (a.rot = v));
  } else if (selected.type === 'prop') {
    const p = scene.props.find((o) => o.id === selected!.id);
    if (!p) return;
    addText('名前', p.name, (v) => (p.name = v));
    addSelect('グループ', p.collectionId || 'col_props', colOpts, (v) => (p.collectionId = v));
    addSelect('種類', p.kind, [
      ['table', 'テーブル'],
      ['chair', '椅子'],
      ['sofa', 'ソファ'],
      ['bed', 'ベッド'],
      ['box', 'ボックス'],
    ], (v) => (p.kind = v as PropKind));
    addNum('X 座標 (m)', p.x, 0.1, (v) => (p.x = v));
    addNum('Y 座標 (m)', p.y, 0.1, (v) => (p.y = v));
    addNum('高さ Z (m)', p.z, 0.05, (v) => (p.z = v));
    addNum('向き (°)', p.rot, 5, (v) => (p.rot = v));
    addNum('幅 (m)', p.width, 0.1, (v) => (p.width = Math.max(0.15, v)), 0.15);
    addNum('奥行 (m)', p.depth, 0.1, (v) => (p.depth = Math.max(0.15, v)), 0.15);
    addNum('高さ (m)', p.height, 0.1, (v) => (p.height = Math.max(0.15, v)), 0.15);
  } else if (selected.type === 'wall') {
    const w = scene.walls.find((o) => o.id === selected!.id);
    if (!w) return;
    addText('名前', w.name || '壁', (v) => (w.name = v));
    addSelect('グループ', w.collectionId || 'col_arch', colOpts, (v) => (w.collectionId = v));
    addNum('壁の高さ (m)', w.height, 0.1, (v) => (w.height = Math.max(0.3, v)), 0.3, 12);
    addNum('壁の厚み (m)', w.thickness, 0.02, (v) => (w.thickness = Math.max(0.05, v)), 0.05, 1);
    addNum('始点 X (m)', w.x1, 0.1, (v) => (w.x1 = v));
    addNum('始点 Y (m)', w.y1, 0.1, (v) => (w.y1 = v));
    addNum('終点 X (m)', w.x2, 0.1, (v) => (w.x2 = v));
    addNum('終点 Y (m)', w.y2, 0.1, (v) => (w.y2 = v));
  }
}

function refreshAll(triggerRender: boolean): void {
  syncCameraSelector();
  renderOutliner();
  renderInspector();
  plan.draw();
  preview3d.setStyle(renderStyle);
  preview3d.updateState(scene, activeCameraId);
  if (triggerRender) {
    preview3d.renderOnce();
    syncToParent();
    scheduleRender(100);
  }
}

function scheduleRender(delayMs = 100): void {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    if (!isInteracting) void runRender();
  }, delayMs);
}

async function runRender(): Promise<void> {
  if (!window.storyboardAPI) return;
  if (renderInFlight) {
    renderQueued = true;
    return;
  }
  renderInFlight = true;
  el.vfSpinner.hidden = false;

  try {
    const req: RenderRequest = {
      scene,
      cameraId: activeCameraId,
      style: renderStyle,
      width: renderSize.width,
      height: renderSize.height,
    };
    const res = await window.storyboardAPI.renderScene(req);
    lastImageBase64 = res.imageBase64;
    lastImageDataUrl = `data:image/png;base64,${res.imageBase64}`;
    el.vfImg.src = lastImageDataUrl;
    el.vfImg.hidden = false;
    el.vfPlaceholder.hidden = true;
    syncToParent(res.imageBase64);

    if (!isInteracting) {
      el.vfViewport.classList.remove('live');
      el.vfModeBadge.textContent = `静止画 (${styleLabel(renderStyle)})`;
    }

    const cam = getActiveCamera();
    const camTxt = cam ? `${cam.name} · ${Math.round(cam.focal)}mm` : 'Overview';
    el.vfOverlay.textContent = `${camTxt} · ${res.width}×${res.height} · ${res.elapsedMs}ms`;
    await refreshBlenderStatus();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    el.vfPlaceholder.hidden = false;
    el.vfPlaceholder.textContent = `レンダリングエラー: ${msg}`;
    await refreshBlenderStatus();
  } finally {
    renderInFlight = false;
    el.vfSpinner.hidden = true;
    if (renderQueued && !isInteracting) {
      renderQueued = false;
      void runRender();
    }
  }
}

async function refreshBlenderStatus(): Promise<void> {
  if (!window.storyboardAPI) {
    el.statusDot.className = 'dot bad';
    el.statusText.textContent = 'バックエンド未接続';
    return;
  }
  try {
    const st = await window.storyboardAPI.getBlenderStatus();
    el.statusDot.className = 'dot ' + (st.running ? 'ok' : st.lastError ? 'bad' : '');
    if (st.running) {
      el.statusText.textContent = `Blender ${st.blenderVersion ?? ''} 稼働中`;
    } else if (st.lastError) {
      el.statusText.textContent = 'Blender エラー';
      el.statusText.title = st.lastError;
    } else {
      el.statusText.textContent = st.blenderPath ? 'Blender 待機中' : 'Blender 未配置';
    }
  } catch {
    el.statusDot.className = 'dot bad';
    el.statusText.textContent = 'Rust バックエンドエラー';
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

// Wire UI events
el.btnAddCollection.addEventListener('click', () => {
  const n = scene.collections.length + 1;
  const name = window.prompt('新しいコレクション（グループ）名を入力してください:', `Collection ${n}`);
  if (!name || !name.trim()) return;
  pushUndo();
  scene.collections.push({
    id: uid('col'),
    name: name.trim(),
    visible: true,
    locked: false,
    collapsed: false,
  });
  renderOutliner();
  renderInspector();
});

el.btnDeleteSelected.addEventListener('click', deleteSelected);
el.vfCamSelect.addEventListener('change', () => {
  activeCameraId = el.vfCamSelect.value || null;
  updateHeightBadge();
  preview3d.updateState(scene, activeCameraId);
  preview3d.renderOnce();
  scheduleRender(30);
});
el.vfStyle.addEventListener('change', () => {
  renderStyle = (el.vfStyle.value as RenderStyle) || 'workbench';
  preview3d.setStyle(renderStyle);
  preview3d.renderOnce();
  el.vfModeBadge.textContent = `Blender 生成中 (${styleLabel(renderStyle)})`;
  scheduleRender(30);
});
el.vfAspect.addEventListener('change', () => {
  const [w, h] = el.vfAspect.value.split('x').map(Number);
  if (w > 0 && h > 0) {
    renderSize = { width: w, height: h };
    preview3d.setAspect(w, h);
    preview3d.renderOnce();
    scheduleRender(30);
  }
});
el.btnRenderNow.addEventListener('click', () => void runRender());

el.btnSavePng.addEventListener('click', () => {
  if (!lastImageDataUrl) return;
  const a = document.createElement('a');
  a.href = lastImageDataUrl;
  const cam = getActiveCamera();
  a.download = `storyboard_${(cam?.name ?? 'frame').replace(/\s+/g, '_')}.png`;
  a.click();
});

el.btnRestartBlender.addEventListener('click', async () => {
  if (!window.storyboardAPI) return;
  el.statusText.textContent = 'Blender 再起動中…';
  try {
    await window.storyboardAPI.restartBlender();
    await refreshBlenderStatus();
    scheduleRender(50);
  } catch (err) {
    el.vfPlaceholder.hidden = false;
    el.vfPlaceholder.textContent = `再起動エラー: ${String(err)}`;
    await refreshBlenderStatus();
  }
});

el.btnUndo.addEventListener('click', () => {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(snapshot());
  scene = JSON.parse(prev);
  selected = null;
  refreshAll(true);
});

el.btnRedo.addEventListener('click', () => {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(snapshot());
  scene = JSON.parse(next);
  selected = null;
  refreshAll(true);
});

el.btnSaveJson.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'storyboard_scene.json';
  a.click();
  URL.revokeObjectURL(url);
});

el.btnLoadJson.addEventListener('click', () => el.fileLoadJson.click());
el.fileLoadJson.addEventListener('change', async () => {
  const file = el.fileLoadJson.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text()) as Partial<SceneData>;
    pushUndo();
    scene = {
      collections: Array.isArray(parsed.collections) && parsed.collections.length ? parsed.collections : defaultCollections(),
      cameras: Array.isArray(parsed.cameras) ? parsed.cameras : [],
      actors: Array.isArray(parsed.actors) ? parsed.actors : [],
      walls: Array.isArray(parsed.walls) ? parsed.walls : [],
      props: Array.isArray(parsed.props) ? parsed.props : [],
    };
    selected = scene.cameras[0] ? { type: 'camera', id: scene.cameras[0].id } : null;
    activeCameraId = scene.cameras[0]?.id ?? null;
    refreshAll(true);
  } catch (err) {
    alert(`JSON読み込みに失敗しました: ${String(err)}`);
  } finally {
    el.fileLoadJson.value = '';
  }
});

el.btnZoomIn.addEventListener('click', () => plan.zoomBy(1.2));
el.btnZoomOut.addEventListener('click', () => plan.zoomBy(1 / 1.2));
el.btnZoomFit.addEventListener('click', () => plan.resetView());

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) el.btnRedo.click();
    else el.btnUndo.click();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    deleteSelected();
  }
});

// Boot
initWindowControls();
buildLibraryUI();
window.storyboardAPI?.onEditorLoadCut((payload) => {
  applyEditorPayload(payload);
});
window.storyboardAPI?.onEditorMetaUpdated((meta) => {
  if (!editContext || editContext.cutId !== meta.cutId) return;
  const changed = editContext.sceneName !== meta.sceneName || editContext.cutNumber !== meta.cutNumber;
  editContext.sceneId = meta.sceneId;
  editContext.sceneName = meta.sceneName;
  editContext.cutNumber = meta.cutNumber;
  editContext.frame = meta.frame;
  if (el.cutContextBadge) {
    el.cutContextBadge.textContent = `${meta.sceneName} · ${meta.cutNumber}`;
  }
  document.title = `レイアウト編集 — ${meta.sceneName} / ${meta.cutNumber}`;
  if (changed && el.toast) {
    el.toast.textContent = `他メンバーの並び替えにより ${meta.sceneName} · ${meta.cutNumber} へ移動しました（編集は継続されます）`;
    el.toast.hidden = false;
    window.setTimeout(() => {
      el.toast.hidden = true;
    }, 3500);
  }
});
void (async () => {
  const initial = await window.storyboardAPI?.getInitialCut();
  if (initial) {
    applyEditorPayload(initial);
  } else {
    refreshAll(false);
    resizePreview3D();
    preview3d.renderOnce();
    scheduleRender(120);
  }
  await refreshBlenderStatus();
})();
