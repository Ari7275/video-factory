/**
 * Named anchors for procedural objects. The renderer draws the silhouette;
 * layout only needs these stable points. Unknown names have corners and a center.
 */

export interface ProceduralObject {
  label: string;
  anchors: Record<string, [number, number]>;
}

const corner = {
  center: [0.5, 0.5],
  n: [0.5, 0],
  s: [0.5, 1],
  e: [1, 0.5],
  w: [0, 0.5],
} as Record<string, [number, number]>;

export const PROCEDURAL_OBJECTS: Record<string, ProceduralObject> = {
  train: {
    label: 'Train',
    anchors: { ...corner, front: [0.96, 0.58], rear: [0.04, 0.58], roof: [0.28, 0.12], wheelF: [0.78, 0.86], wheelR: [0.24, 0.86], cabin: [0.22, 0.38] },
  },
  car: {
    label: 'Car',
    anchors: { ...corner, front: [0.96, 0.62], rear: [0.05, 0.62], roof: [0.5, 0.16], wheelF: [0.76, 0.84], wheelR: [0.26, 0.84], light: [0.9, 0.58] },
  },
  person: {
    label: 'Person',
    anchors: { ...corner, head: [0.5, 0.12], hand: [0.86, 0.46], foot: [0.62, 0.96] },
  },
  building: {
    label: 'Building',
    anchors: { ...corner, roof: [0.5, 0.06], door: [0.5, 0.86], window: [0.28, 0.4] },
  },
  planet: {
    label: 'Planet',
    anchors: { ...corner, limb: [0.86, 0.5], pole: [0.5, 0.08] },
  },
  star: {
    label: 'Star',
    anchors: { ...corner, tip: [0.5, 0.02] },
  },
  laptop: {
    label: 'Laptop',
    anchors: { ...corner, screen: [0.5, 0.32], base: [0.5, 0.78] },
  },
  screen: {
    label: 'Screen',
    anchors: { ...corner, display: [0.5, 0.46] },
  },
  clock: {
    label: 'Clock',
    anchors: { ...corner, top: [0.5, 0.08], hand: [0.5, 0.5] },
  },
  flask: {
    label: 'Flask',
    anchors: { ...corner, neck: [0.5, 0.08], bowl: [0.5, 0.62] },
  },
  mirror: {
    label: 'Mirror',
    anchors: { ...corner, face: [0.5, 0.5] },
  },
  lamp: {
    label: 'Lamp',
    anchors: { ...corner, bulb: [0.78, 0.42], beam: [0.96, 0.42] },
  },
  box: {
    label: 'Box',
    anchors: { ...corner, lid: [0.5, 0.18] },
  },
};

export const PROCEDURAL_OBJECT_NAMES = Object.keys(PROCEDURAL_OBJECTS);

export function objectAnchors(name: string | null | undefined): Record<string, [number, number]> {
  if (!name) return {};
  return PROCEDURAL_OBJECTS[name]?.anchors ?? {};
}
