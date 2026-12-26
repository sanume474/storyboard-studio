import * as THREE from 'three';
import type { ActorItem, CameraItem, PropItem, RenderStyle, SceneData, WallItem } from './types';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const FRAME_INTERVAL_MS = 1000 / 30; // Strict 30fps cap while interacting

function createToonGradient(): THREE.DataTexture {
  // Crisp 2-tone manga/storyboard shading gradient
  const data = new Uint8Array([175, 175, 175, 255, 245, 245, 245, 255]);
  const tex = new THREE.DataTexture(data, 2, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 30fps interactive Three.js preview that matches both Blender styles:
 * - 'workbench': matte studio shading + floor shadow + subtle cavity/outline edges
 * - 'freestyle': manga/storyboard 2-tone toon shading + bold black ink outlines & inverted-hull silhouettes
 */
export class InteractivePreview3D {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private contentGroup: THREE.Group;
  private gridHelper: THREE.GridHelper;
  private groundMesh: THREE.Mesh;

  private toonGrad: THREE.DataTexture;
  private wbMats: { wall: THREE.Material; actor: THREE.Material; accent: THREE.Material; prop: THREE.Material; edge: THREE.LineBasicMaterial };
  private fsMats: { wall: THREE.Material; actor: THREE.Material; accent: THREE.Material; prop: THREE.Material; edge: THREE.LineBasicMaterial; hull: THREE.MeshBasicMaterial };

  private style: RenderStyle = 'workbench';
  private rafId: number | null = null;
  private lastDrawAt = 0;
  private dirty = false;
  private latestScene: SceneData | null = null;
  private latestCamId: string | null = null;
  private aspect = 16 / 9;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0xf7f7fa, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, this.aspect, 0.05, 250);
    this.camera.rotation.order = 'YXZ';

    const hemi = new THREE.HemisphereLight(0xffffff, 0xb8beca, 0.72);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 0.85);
    dir.position.set(7, 13, 9);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 45;
    dir.shadow.camera.left = -12;
    dir.shadow.camera.right = 12;
    dir.shadow.camera.top = 12;
    dir.shadow.camera.bottom = -12;
    dir.shadow.bias = -0.0008;
    this.scene.add(dir);

    const groundGeo = new THREE.PlaneGeometry(80, 80);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f5, roughness: 0.96, metalness: 0 });
    this.groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    this.gridHelper = new THREE.GridHelper(24, 24, 0x9aa0aa, 0xbec3cc);
    this.gridHelper.position.y = 0.004;
    this.scene.add(this.gridHelper);

    this.contentGroup = new THREE.Group();
    this.scene.add(this.contentGroup);

    this.toonGrad = createToonGradient();

    this.wbMats = {
      wall: new THREE.MeshStandardMaterial({ color: 0xd6d7dc, roughness: 0.92, metalness: 0 }),
      actor: new THREE.MeshStandardMaterial({ color: 0xdfe4ec, roughness: 0.88, metalness: 0 }),
      accent: new THREE.MeshStandardMaterial({ color: 0x4c5c73, roughness: 0.85, metalness: 0 }),
      prop: new THREE.MeshStandardMaterial({ color: 0xd2cbc2, roughness: 0.92, metalness: 0 }),
      edge: new THREE.LineBasicMaterial({ color: 0x3b404c, transparent: true, opacity: 0.42 }),
    };

    this.fsMats = {
      wall: new THREE.MeshToonMaterial({ color: 0xdadce2, gradientMap: this.toonGrad }),
      actor: new THREE.MeshToonMaterial({ color: 0xe6eaf0, gradientMap: this.toonGrad }),
      accent: new THREE.MeshToonMaterial({ color: 0x4c5c73, gradientMap: this.toonGrad }),
      prop: new THREE.MeshToonMaterial({ color: 0xd7d2ca, gradientMap: this.toonGrad }),
      edge: new THREE.LineBasicMaterial({ color: 0x0d0f14 }),
      hull: new THREE.MeshBasicMaterial({ color: 0x0d0f14, side: THREE.BackSide }),
    };

    this.resize(440, 248);
  }

  public setStyle(style: RenderStyle): void {
    this.style = style;
    const isFs = style === 'freestyle';
    (this.gridHelper.material as THREE.Material).dispose();
    this.scene.remove(this.gridHelper);
    this.gridHelper = new THREE.GridHelper(24, 24, isFs ? 0x262a33 : 0x9aa0aa, isFs ? 0x404552 : 0xbec3cc);
    this.gridHelper.position.y = 0.004;
    this.scene.add(this.gridHelper);
    this.dirty = true;
  }

  public setAspect(width: number, height: number): void {
    this.aspect = Math.max(0.2, width / Math.max(1, height));
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  public resize(cssW: number, cssH: number): void {
    const w = Math.max(1, Math.floor(cssW));
    const h = Math.max(1, Math.floor(cssH));
    this.renderer.setSize(w, h, false);
    this.dirty = true;
  }

  public updateState(sceneData: SceneData, activeCamId: string | null): void {
    this.latestScene = sceneData;
    this.latestCamId = activeCamId;
    this.dirty = true;
  }

  public startInteractive(): void {
    if (this.rafId !== null) return;
    this.dirty = true;
    const tick = (now: number) => {
      this.rafId = window.requestAnimationFrame(tick);
      if (!this.dirty) return;
      if (now - this.lastDrawAt < FRAME_INTERVAL_MS) return;
      this.lastDrawAt = now;
      this.dirty = false;
      this.renderOnce();
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public stopInteractive(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.renderOnce();
  }

  public renderOnce(): void {
    if (!this.latestScene) return;
    this.syncSceneMeshes(this.latestScene);
    this.syncCamera(this.latestScene, this.latestCamId);
    this.renderer.render(this.scene, this.camera);
  }

  private clearGroup(): void {
    while (this.contentGroup.children.length > 0) {
      const child = this.contentGroup.children.pop()!;
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
        }
      });
    }
  }

  private isCollectionVisible(data: SceneData, collectionId?: string): boolean {
    if (!collectionId) return true;
    const col = data.collections.find((c) => c.id === collectionId);
    return col ? col.visible : true;
  }

  private addStyledMesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    curved = false
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const isFs = this.style === 'freestyle';
    const edgeMat = isFs ? this.fsMats.edge : this.wbMats.edge;
    const edges = new THREE.EdgesGeometry(geo, isFs ? 22 : 30);
    const line = new THREE.LineSegments(edges, edgeMat);
    mesh.add(line);

    // For manga/Freestyle mode, add an inverted-hull silhouette so curved limbs & heads get bold ink outlines
    if (isFs && curved) {
      const hull = new THREE.Mesh(geo.clone(), this.fsMats.hull);
      hull.scale.setScalar(1.06);
      mesh.add(hull);
    }

    parent.add(mesh);
    return mesh;
  }

  private syncSceneMeshes(data: SceneData): void {
    this.clearGroup();
    const mats = this.style === 'freestyle' ? this.fsMats : this.wbMats;

    for (const w of data.walls) {
      if (w.visible === false || !this.isCollectionVisible(data, w.collectionId)) continue;
      this.buildWall(w, mats.wall);
    }
    for (const p of data.props) {
      if (p.visible === false || !this.isCollectionVisible(data, p.collectionId)) continue;
      this.buildProp(p, mats.prop, mats.actor);
    }
    for (const a of data.actors) {
      if (a.visible === false || !this.isCollectionVisible(data, a.collectionId)) continue;
      this.buildActor(a, mats.actor, mats.accent);
    }
  }

  private buildWall(w: WallItem, matWall: THREE.Material): void {
    const dx = w.x2 - w.x1;
    const dy = w.y2 - w.y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) return;
    const cx = (w.x1 + w.x2) * 0.5;
    const cy = (w.y1 + w.y2) * 0.5;
    const h = Math.max(0.2, w.height);
    const t = Math.max(0.05, w.thickness);
    const angle = Math.atan2(dy, dx);
    const geo = new THREE.BoxGeometry(len, h, t);
    this.addStyledMesh(this.contentGroup, geo, matWall, cx, h * 0.5, -cy, 0, angle, 0, false);
  }

  private buildActor(a: ActorItem, matActor: THREE.Material, matAccent: THREE.Material): void {
    const s = Math.max(0.5, a.height) / 1.7;
    const root = new THREE.Group();
    root.position.set(a.x, a.z, -a.y);
    root.rotation.y = -a.rot * D2R;
    this.contentGroup.add(root);

    let torsoY: number;
    let shoulderY: number;
    let headY: number;

    if (a.pose === 'sit') {
      const hipY = 0.48 * s;
      for (const side of [-1, 1]) {
        this.addStyledMesh(
          root,
          new THREE.CylinderGeometry(0.075 * s, 0.075 * s, 0.42 * s, 14),
          matActor,
          side * 0.11 * s,
          hipY,
          -0.18 * s,
          Math.PI / 2,
          0,
          0,
          true
        );
        this.addStyledMesh(
          root,
          new THREE.CylinderGeometry(0.062 * s, 0.062 * s, 0.44 * s, 14),
          matActor,
          side * 0.11 * s,
          0.24 * s,
          -0.37 * s,
          0,
          0,
          0,
          true
        );
      }
      torsoY = hipY + 0.30 * s;
      shoulderY = hipY + 0.54 * s;
      headY = hipY + 0.72 * s;
    } else {
      for (const side of [-1, 1]) {
        this.addStyledMesh(
          root,
          new THREE.CylinderGeometry(0.072 * s, 0.072 * s, 0.84 * s, 14),
          matActor,
          side * 0.11 * s,
          0.42 * s,
          0,
          0,
          0,
          0,
          true
        );
      }
      torsoY = 1.12 * s;
      shoulderY = 1.38 * s;
      headY = 1.56 * s;
    }

    this.addStyledMesh(root, new THREE.BoxGeometry(0.36 * s, 0.52 * s, 0.21 * s), matActor, 0, torsoY, 0);
    this.addStyledMesh(
      root,
      new THREE.CylinderGeometry(0.065 * s, 0.065 * s, 0.44 * s, 14),
      matActor,
      0,
      shoulderY,
      0,
      0,
      0,
      Math.PI / 2,
      true
    );
    for (const side of [-1, 1]) {
      this.addStyledMesh(
        root,
        new THREE.CylinderGeometry(0.052 * s, 0.052 * s, 0.56 * s, 14),
        matActor,
        side * 0.24 * s,
        shoulderY - 0.26 * s,
        -0.02 * s,
        0,
        0,
        0,
        true
      );
    }
    this.addStyledMesh(root, new THREE.SphereGeometry(0.115 * s, 14, 10), matActor, 0, headY, 0, 0, 0, 0, true);
    this.addStyledMesh(
      root,
      new THREE.BoxGeometry(0.14 * s, 0.045 * s, 0.05 * s),
      matAccent,
      0,
      headY + 0.015 * s,
      -0.105 * s
    );
  }

  private buildProp(p: PropItem, matProp: THREE.Material, matPillow: THREE.Material): void {
    const w = Math.max(0.15, p.width);
    const d = Math.max(0.15, p.depth);
    const h = Math.max(0.15, p.height);
    const root = new THREE.Group();
    root.position.set(p.x, p.z, -p.y);
    root.rotation.y = -p.rot * D2R;
    this.contentGroup.add(root);

    if (p.kind === 'table') {
      const topT = 0.06;
      this.addStyledMesh(root, new THREE.BoxGeometry(w, topT, d), matProp, 0, h - topT * 0.5, 0);
      const legH = Math.max(0.1, h - topT);
      const lx = Math.max(0.05, w * 0.5 - 0.06);
      const lz = Math.max(0.05, d * 0.5 - 0.06);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this.addStyledMesh(root, new THREE.BoxGeometry(0.05, legH, 0.05), matProp, sx * lx, legH * 0.5, sz * lz);
        }
      }
    } else if (p.kind === 'chair') {
      const seatH = Math.min(0.46, h * 0.55);
      this.addStyledMesh(root, new THREE.BoxGeometry(w, 0.05, d), matProp, 0, seatH, 0);
      const backH = Math.max(0.2, h - seatH);
      this.addStyledMesh(root, new THREE.BoxGeometry(w, backH, 0.05), matProp, 0, seatH + backH * 0.5, d * 0.5 - 0.025);
      const lx = Math.max(0.04, w * 0.5 - 0.04);
      const lz = Math.max(0.04, d * 0.5 - 0.04);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this.addStyledMesh(root, new THREE.BoxGeometry(0.04, seatH, 0.04), matProp, sx * lx, seatH * 0.5, sz * lz);
        }
      }
    } else if (p.kind === 'sofa') {
      const seatH = Math.min(0.42, h * 0.52);
      this.addStyledMesh(root, new THREE.BoxGeometry(w, seatH, d), matProp, 0, seatH * 0.5, 0);
      const backH = Math.max(0.25, h - seatH);
      this.addStyledMesh(root, new THREE.BoxGeometry(w, backH, 0.18), matProp, 0, seatH + backH * 0.5, d * 0.5 - 0.09);
      const armH = backH * 0.55;
      for (const sx of [-1, 1]) {
        this.addStyledMesh(root, new THREE.BoxGeometry(0.14, armH, d), matProp, sx * (w * 0.5 - 0.07), seatH + armH * 0.5, 0);
      }
    } else if (p.kind === 'bed') {
      this.addStyledMesh(root, new THREE.BoxGeometry(w, h, d), matProp, 0, h * 0.5, 0);
      this.addStyledMesh(root, new THREE.BoxGeometry(w, h + 0.45, 0.08), matProp, 0, (h + 0.45) * 0.5, d * 0.5 - 0.04);
      this.addStyledMesh(root, new THREE.BoxGeometry(w * 0.65, 0.14, 0.35), matPillow, 0, h + 0.07, d * 0.5 - 0.32);
    } else {
      this.addStyledMesh(root, new THREE.BoxGeometry(w, h, d), matProp, 0, h * 0.5, 0);
    }
  }

  private syncCamera(data: SceneData, activeCamId: string | null): void {
    const cam: CameraItem =
      data.cameras.find((c) => c.id === activeCamId) ||
      data.cameras[0] || {
        id: 'fallback',
        name: 'Overview',
        x: 0,
        y: -6,
        height: 2.2,
        rot: 0,
        tilt: -12,
        roll: 0,
        focal: 35,
        sensorWidth: 36,
      };

    this.camera.position.set(cam.x, cam.height, -cam.y);
    this.camera.rotation.set(cam.tilt * D2R, -cam.rot * D2R, -cam.roll * D2R);

    const sensorH = cam.sensorWidth / this.aspect;
    const vfov = 2 * Math.atan(sensorH / (2 * Math.max(8, cam.focal))) * R2D;
    this.camera.fov = Math.max(5, Math.min(140, vfov));
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }
}
