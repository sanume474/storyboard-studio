import type {
  ActorItem,
  CameraItem,
  PropItem,
  SceneData,
  SelectedRef,
  WallItem,
} from './types';

export interface PlanCallbacks {
  getScene: () => SceneData;
  getSelected: () => SelectedRef;
  onSelect: (ref: SelectedRef) => void;
  onInteractStart: () => void;
  onChangeLive: () => void;
  onCommit: () => void;
}

type DragState =
  | { mode: 'pan'; startSx: number; startSy: number; origCx: number; origCy: number }
  | { mode: 'move'; ref: NonNullable<SelectedRef>; offsetX: number; offsetY: number; origWall?: WallItem }
  | { mode: 'rotate'; ref: NonNullable<SelectedRef>; centerX: number; centerY: number }
  | { mode: 'wall-end'; wallId: string; end: 'p1' | 'p2' }
  | null;

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export class PlanCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cb: PlanCallbacks;

  private camX = 0;
  private camY = 0;
  private ppm = 58;
  private drag: DragState = null;
  private spaceDown = false;

  constructor(canvas: HTMLCanvasElement, cb: PlanCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.cb = cb;

    this.bindEvents();
    this.resize();
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  public zoomBy(factor: number): void {
    this.ppm = Math.max(16, Math.min(220, this.ppm * factor));
    this.draw();
  }

  public resetView(): void {
    this.camX = 0;
    this.camY = 0;
    this.ppm = 58;
    this.draw();
  }

  private worldToScreen(wx: number, wy: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const sx = rect.width * 0.5 + (wx - this.camX) * this.ppm;
    const sy = rect.height * 0.5 - (wy - this.camY) * this.ppm;
    return [sx, sy];
  }

  private screenToWorld(sx: number, sy: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const wx = this.camX + (sx - rect.width * 0.5) / this.ppm;
    const wy = this.camY - (sy - rect.height * 0.5) / this.ppm;
    return [wx, wy];
  }

  private snap(v: number, step = 0.05): number {
    return Math.round(v / step) * step;
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !isTypingTarget(e.target)) {
        this.spaceDown = true;
        this.canvas.style.cursor = 'grab';
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.canvas.style.cursor = 'default';
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const [wxBefore, wyBefore] = this.screenToWorld(sx, sy);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.ppm = Math.max(16, Math.min(220, this.ppm * factor));
      const [wxAfter, wyAfter] = this.screenToWorld(sx, sy);
      this.camX += wxBefore - wxAfter;
      this.camY += wyBefore - wyAfter;
      this.draw();
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const [wx, wy] = this.screenToWorld(sx, sy);

      if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
        this.drag = { mode: 'pan', startSx: sx, startSy: sy, origCx: this.camX, origCy: this.camY };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0) return;

      const sel = this.cb.getSelected();

      // 1) Check wall endpoint handles if a wall is selected (modeless adjustment)
      if (sel?.type === 'wall') {
        const w = this.cb.getScene().walls.find((item) => item.id === sel.id);
        if (w) {
          const [s1x, s1y] = this.worldToScreen(w.x1, w.y1);
          const [s2x, s2y] = this.worldToScreen(w.x2, w.y2);
          if (Math.hypot(sx - s1x, sy - s1y) <= 11) {
            this.drag = { mode: 'wall-end', wallId: w.id, end: 'p1' };
            this.cb.onInteractStart();
            this.canvas.setPointerCapture(e.pointerId);
            return;
          }
          if (Math.hypot(sx - s2x, sy - s2y) <= 11) {
            this.drag = { mode: 'wall-end', wallId: w.id, end: 'p2' };
            this.cb.onInteractStart();
            this.canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
      }

      // 2) Check rotation handle on selected non-wall object
      if (sel && sel.type !== 'wall') {
        const handle = this.getRotateHandleWorld(sel);
        if (handle) {
          const [hx, hy] = this.worldToScreen(handle.hx, handle.hy);
          if (Math.hypot(sx - hx, sy - hy) <= 11) {
            this.drag = { mode: 'rotate', ref: sel, centerX: handle.cx, centerY: handle.cy };
            this.cb.onInteractStart();
            this.canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
      }

      // 3) Hit test scene objects
      const hit = this.hitTest(wx, wy, sx, sy);
      this.cb.onSelect(hit);
      if (hit) {
        if (hit.type === 'wall') {
          const wall = this.cb.getScene().walls.find((w) => w.id === hit.id);
          if (wall) {
            this.drag = {
              mode: 'move',
              ref: hit,
              offsetX: wx,
              offsetY: wy,
              origWall: { ...wall },
            };
            this.cb.onInteractStart();
          }
        } else {
          const pos = this.getItemPosition(hit);
          if (pos) {
            this.drag = { mode: 'move', ref: hit, offsetX: wx - pos[0], offsetY: wy - pos[1] };
            this.cb.onInteractStart();
          }
        }
        this.canvas.setPointerCapture(e.pointerId);
      }
      this.draw();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const [wx, wy] = this.screenToWorld(sx, sy);

      if (this.drag.mode === 'pan') {
        this.camX = this.drag.origCx - (sx - this.drag.startSx) / this.ppm;
        this.camY = this.drag.origCy + (sy - this.drag.startSy) / this.ppm;
        this.draw();
        return;
      }

      if (this.drag.mode === 'wall-end') {
        const wallId = this.drag.wallId;
        const w = this.cb.getScene().walls.find((item) => item.id === wallId);
        if (w) {
          const step = e.shiftKey ? 0.25 : 0.05;
          const nx = this.snap(wx, step);
          const ny = this.snap(wy, step);
          if (this.drag.end === 'p1') {
            if (Math.hypot(w.x2 - nx, w.y2 - ny) >= 0.25) {
              w.x1 = nx;
              w.y1 = ny;
            }
          } else {
            if (Math.hypot(nx - w.x1, ny - w.y1) >= 0.25) {
              w.x2 = nx;
              w.y2 = ny;
            }
          }
          this.cb.onChangeLive();
          this.draw();
        }
        return;
      }

      if (this.drag.mode === 'rotate') {
        const dx = wx - this.drag.centerX;
        const dy = wy - this.drag.centerY;
        if (Math.hypot(dx, dy) > 0.05) {
          let deg = Math.atan2(dx, dy) * R2D;
          if (e.shiftKey) deg = Math.round(deg / 15) * 15;
          else deg = Math.round(deg);
          this.setItemRotation(this.drag.ref, deg);
          this.cb.onChangeLive();
          this.draw();
        }
        return;
      }

      if (this.drag.mode === 'move') {
        const step = e.shiftKey ? 0.25 : 0.05;
        if (this.drag.ref.type === 'wall' && this.drag.origWall) {
          const wallId = this.drag.ref.id;
          const wall = this.cb.getScene().walls.find((w) => w.id === wallId);
          if (wall) {
            const dx = this.snap(wx - this.drag.offsetX, step);
            const dy = this.snap(wy - this.drag.offsetY, step);
            wall.x1 = this.drag.origWall.x1 + dx;
            wall.y1 = this.drag.origWall.y1 + dy;
            wall.x2 = this.drag.origWall.x2 + dx;
            wall.y2 = this.drag.origWall.y2 + dy;
            this.cb.onChangeLive();
            this.draw();
          }
        } else {
          const nx = this.snap(wx - this.drag.offsetX, step);
          const ny = this.snap(wy - this.drag.offsetY, step);
          this.setItemPosition(this.drag.ref, nx, ny);
          this.cb.onChangeLive();
          this.draw();
        }
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.drag) return;
      const prev = this.drag;
      this.drag = null;
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
      if (prev.mode === 'move' || prev.mode === 'rotate' || prev.mode === 'wall-end') {
        this.cb.onCommit();
      }
    });
  }

  private getItemPosition(ref: NonNullable<SelectedRef>): [number, number] | null {
    const s = this.cb.getScene();
    if (ref.type === 'camera') {
      const c = s.cameras.find((o) => o.id === ref.id);
      return c ? [c.x, c.y] : null;
    }
    if (ref.type === 'actor') {
      const a = s.actors.find((o) => o.id === ref.id);
      return a ? [a.x, a.y] : null;
    }
    if (ref.type === 'prop') {
      const p = s.props.find((o) => o.id === ref.id);
      return p ? [p.x, p.y] : null;
    }
    return null;
  }

  private setItemPosition(ref: NonNullable<SelectedRef>, x: number, y: number): void {
    const s = this.cb.getScene();
    if (ref.type === 'camera') {
      const c = s.cameras.find((o) => o.id === ref.id);
      if (c) { c.x = x; c.y = y; }
    } else if (ref.type === 'actor') {
      const a = s.actors.find((o) => o.id === ref.id);
      if (a) { a.x = x; a.y = y; }
    } else if (ref.type === 'prop') {
      const p = s.props.find((o) => o.id === ref.id);
      if (p) { p.x = x; p.y = y; }
    }
  }

  private setItemRotation(ref: NonNullable<SelectedRef>, deg: number): void {
    const norm = ((deg % 360) + 360) % 360;
    const s = this.cb.getScene();
    if (ref.type === 'camera') {
      const c = s.cameras.find((o) => o.id === ref.id);
      if (c) c.rot = norm;
    } else if (ref.type === 'actor') {
      const a = s.actors.find((o) => o.id === ref.id);
      if (a) a.rot = norm;
    } else if (ref.type === 'prop') {
      const p = s.props.find((o) => o.id === ref.id);
      if (p) p.rot = norm;
    }
  }

  private getRotateHandleWorld(ref: NonNullable<SelectedRef>): { cx: number; cy: number; hx: number; hy: number } | null {
    const s = this.cb.getScene();
    let cx = 0;
    let cy = 0;
    let rot = 0;
    let dist = 0.85;

    if (ref.type === 'camera') {
      const c = s.cameras.find((o) => o.id === ref.id);
      if (!c) return null;
      cx = c.x; cy = c.y; rot = c.rot; dist = 0.9;
    } else if (ref.type === 'actor') {
      const a = s.actors.find((o) => o.id === ref.id);
      if (!a) return null;
      cx = a.x; cy = a.y; rot = a.rot; dist = 0.7;
    } else if (ref.type === 'prop') {
      const p = s.props.find((o) => o.id === ref.id);
      if (!p) return null;
      cx = p.x; cy = p.y; rot = p.rot; dist = Math.max(p.depth * 0.5 + 0.45, 0.75);
    } else {
      return null;
    }

    const rad = rot * D2R;
    return { cx, cy, hx: cx + Math.sin(rad) * dist, hy: cy + Math.cos(rad) * dist };
  }

  private isItemVisible(item: { visible?: boolean; collectionId?: string }): boolean {
    if (item.visible === false) return false;
    if (!item.collectionId) return true;
    const col = this.cb.getScene().collections.find((c) => c.id === item.collectionId);
    return col ? col.visible : true;
  }

  private isItemLocked(item: { locked?: boolean; collectionId?: string }): boolean {
    if (item.locked) return true;
    if (!item.collectionId) return false;
    const col = this.cb.getScene().collections.find((c) => c.id === item.collectionId);
    return col ? col.locked : false;
  }

  private hitTest(wx: number, wy: number, sx: number, sy: number): SelectedRef {
    const s = this.cb.getScene();

    for (let i = s.cameras.length - 1; i >= 0; i--) {
      const c = s.cameras[i];
      if (!this.isItemVisible(c) || this.isItemLocked(c)) continue;
      const [csx, csy] = this.worldToScreen(c.x, c.y);
      if (Math.hypot(sx - csx, sy - csy) <= 18) return { type: 'camera', id: c.id };
    }

    for (let i = s.actors.length - 1; i >= 0; i--) {
      const a = s.actors[i];
      if (!this.isItemVisible(a) || this.isItemLocked(a)) continue;
      const [asx, asy] = this.worldToScreen(a.x, a.y);
      if (Math.hypot(sx - asx, sy - asy) <= 18) return { type: 'actor', id: a.id };
    }

    for (let i = s.props.length - 1; i >= 0; i--) {
      const p = s.props[i];
      if (!this.isItemVisible(p) || this.isItemLocked(p)) continue;
      const dx = wx - p.x;
      const dy = wy - p.y;
      const rad = -p.rot * D2R;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      if (Math.abs(lx) <= p.width * 0.5 + 0.1 && Math.abs(ly) <= p.depth * 0.5 + 0.1) {
        return { type: 'prop', id: p.id };
      }
    }

    for (let i = s.walls.length - 1; i >= 0; i--) {
      const w = s.walls[i];
      if (!this.isItemVisible(w) || this.isItemLocked(w)) continue;
      if (distToSegment(wx, wy, w.x1, w.y1, w.x2, w.y2) <= Math.max(0.24, w.thickness)) {
        return { type: 'wall', id: w.id };
      }
    }

    return null;
  }

  public draw(): void {
    const ctx = this.ctx;
    const rect = this.canvas.getBoundingClientRect();
    const W = rect.width;
    const H = rect.height;

    ctx.fillStyle = '#101216';
    ctx.fillRect(0, 0, W, H);

    this.drawGrid(W, H);

    const scene = this.cb.getScene();
    const sel = this.cb.getSelected();

    for (const w of scene.walls) {
      if (!this.isItemVisible(w)) continue;
      this.drawWall(w, sel?.type === 'wall' && sel.id === w.id);
    }

    for (const p of scene.props) {
      if (!this.isItemVisible(p)) continue;
      this.drawProp(p, sel?.type === 'prop' && sel.id === p.id);
    }

    for (const a of scene.actors) {
      if (!this.isItemVisible(a)) continue;
      this.drawActor(a, sel?.type === 'actor' && sel.id === a.id);
    }

    for (const c of scene.cameras) {
      if (!this.isItemVisible(c)) continue;
      this.drawCamera(c, sel?.type === 'camera' && sel.id === c.id);
    }

    // Rotation handle for selected non-wall item
    if (sel && sel.type !== 'wall') {
      const h = this.getRotateHandleWorld(sel);
      if (h) {
        const [cx, cy] = this.worldToScreen(h.cx, h.cy);
        const [hx, hy] = this.worldToScreen(h.hx, h.hy);
        ctx.save();
        ctx.strokeStyle = '#279af1';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#279af1';
        ctx.beginPath();
        ctx.arc(hx, hy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private drawGrid(W: number, H: number): void {
    const ctx = this.ctx;
    const [minX, maxY] = this.screenToWorld(0, 0);
    const [maxX, minY] = this.screenToWorld(W, H);

    const x0 = Math.floor(minX);
    const x1 = Math.ceil(maxX);
    const y0 = Math.floor(minY);
    const y1 = Math.ceil(maxY);

    ctx.save();
    for (let x = x0; x <= x1; x++) {
      const [sx] = this.worldToScreen(x, 0);
      ctx.strokeStyle = x === 0 ? 'rgba(39, 154, 241, 0.35)' : x % 5 === 0 ? '#232730' : '#181b22';
      ctx.lineWidth = x === 0 ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, H);
      ctx.stroke();
    }
    for (let y = y0; y <= y1; y++) {
      const [, sy] = this.worldToScreen(0, y);
      ctx.strokeStyle = y === 0 ? 'rgba(39, 154, 241, 0.35)' : y % 5 === 0 ? '#232730' : '#181b22';
      ctx.lineWidth = y === 0 ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(W, sy);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawWall(w: WallItem, selected: boolean): void {
    const ctx = this.ctx;
    const [x1, y1] = this.worldToScreen(w.x1, w.y1);
    const [x2, y2] = this.worldToScreen(w.x2, w.y2);

    ctx.save();
    ctx.lineCap = 'square';
    ctx.lineWidth = Math.max(5, w.thickness * this.ppm);
    ctx.strokeStyle = selected ? '#279af1' : '#8b93a4';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (selected) {
      // Draw endpoint handles so user can stretch/rotate wall directly without any mode
      for (const [hx, hy] of [[x1, y1], [x2, y2]]) {
        ctx.fillStyle = '#279af1';
        ctx.beginPath();
        ctx.arc(hx, hy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      ctx.fillStyle = '#e5e9f0';
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText(`${len.toFixed(2)}m`, (x1 + x2) * 0.5 + 8, (y1 + y2) * 0.5 - 8);
    }
    ctx.restore();
  }

  private drawProp(p: PropItem, selected: boolean): void {
    const ctx = this.ctx;
    const [sx, sy] = this.worldToScreen(p.x, p.y);
    const rw = p.width * this.ppm;
    const rd = p.depth * this.ppm;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(p.rot * D2R);
    ctx.fillStyle = selected ? 'rgba(39, 154, 241, 0.25)' : 'rgba(180, 168, 150, 0.24)';
    ctx.strokeStyle = selected ? '#279af1' : '#a89f91';
    ctx.lineWidth = selected ? 2 : 1.3;
    ctx.fillRect(-rw * 0.5, -rd * 0.5, rw, rd);
    ctx.strokeRect(-rw * 0.5, -rd * 0.5, rw, rd);

    ctx.beginPath();
    ctx.moveTo(0, -rd * 0.5);
    ctx.lineTo(0, -rd * 0.5 - 6);
    ctx.stroke();

    ctx.rotate(-p.rot * D2R);
    ctx.fillStyle = '#c8cdd6';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.name, 0, 4);
    ctx.restore();
  }

  private drawActor(a: ActorItem, selected: boolean): void {
    const ctx = this.ctx;
    const [sx, sy] = this.worldToScreen(a.x, a.y);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(a.rot * D2R);

    ctx.fillStyle = selected ? '#279af1' : '#5cc28a';
    ctx.strokeStyle = selected ? '#ffffff' : '#0f1318';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, 13, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f2f4f8';
    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = selected ? '#ffffff' : '#5cc28a';
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(-4.5, -7);
    ctx.lineTo(4.5, -7);
    ctx.closePath();
    ctx.fill();

    ctx.rotate(-a.rot * D2R);
    ctx.fillStyle = '#e5e9f0';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(a.name, 0, 22);
    ctx.restore();
  }

  private drawCamera(c: CameraItem, selected: boolean): void {
    const ctx = this.ctx;
    const [sx, sy] = this.worldToScreen(c.x, c.y);

    const halfFov = Math.atan((c.sensorWidth * 0.5) / Math.max(8, c.focal));
    const coneLen = 4.2 * this.ppm;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(c.rot * D2R);

    ctx.fillStyle = selected ? 'rgba(39, 154, 241, 0.22)' : 'rgba(232, 87, 74, 0.14)';
    ctx.strokeStyle = selected ? 'rgba(39, 154, 241, 0.85)' : 'rgba(232, 87, 74, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-Math.sin(halfFov) * coneLen, -Math.cos(halfFov) * coneLen);
    ctx.lineTo(Math.sin(halfFov) * coneLen, -Math.cos(halfFov) * coneLen);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = selected ? '#279af1' : '#e8574a';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.fillRect(-8, -6, 16, 14);
    ctx.strokeRect(-8, -6, 16, 14);

    ctx.beginPath();
    ctx.moveTo(-5, -6);
    ctx.lineTo(-8, -12);
    ctx.lineTo(8, -12);
    ctx.lineTo(5, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.rotate(-c.rot * D2R);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${c.name} (${Math.round(c.focal)}mm)`, 0, 22);
    ctx.restore();
  }
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}
