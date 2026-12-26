import type { CollectionItem, CutEntry, ProjectData, SceneData, SceneEntry } from './types';

export function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

export function defaultCollections(): CollectionItem[] {
  return [
    { id: 'col_cameras', name: 'Cameras', visible: true, locked: false, collapsed: false },
    { id: 'col_actors', name: 'Actors', visible: true, locked: false, collapsed: false },
    { id: 'col_arch', name: 'Architecture', visible: true, locked: false, collapsed: false },
    { id: 'col_props', name: 'Props', visible: true, locked: false, collapsed: false },
  ];
}

export function createDefaultSceneState(): SceneData {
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

export function cloneSceneState(s: SceneData): SceneData {
  return JSON.parse(JSON.stringify(s)) as SceneData;
}

export function createInitialCut(cutNumber: string, baseState?: SceneData): CutEntry {
  const st = baseState ? cloneSceneState(baseState) : createDefaultSceneState();
  return {
    id: uid('cut'),
    cutNumber,
    cameraId: st.cameras[0]?.id ?? null,
    sceneState: st,
    thumbnailBase64: null,
    detail: '',
    dialogue: '',
  };
}

export function createInitialSceneEntry(index: number): SceneEntry {
  return {
    id: uid('scene'),
    name: `Scene ${index}`,
    renderStyle: 'freestyle',
    renderWidth: 768,
    renderHeight: 432,
    cuts: [createInitialCut('C01')],
  };
}

export function createInitialProject(): ProjectData {
  return {
    version: 1,
    title: '無題の絵コンテプロジェクト',
    scenes: [createInitialSceneEntry(1)],
  };
}
