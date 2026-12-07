import { sampleTrack, type Graphic, type GraphicElement } from '@vf/contracts';

export interface SafeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CompositionSafeAreas {
  caption: SafeRect;
  graphic: SafeRect;
  title: SafeRect;
  social: SafeRect;
  footage: SafeRect;
}

/**
 * Fractions of the frame. Caption and social bands sit at the bottom of vertical video,
 * matching the caption padding in the composition.
 */
export function compositionSafeAreas(width: number, height: number, captions: boolean): CompositionSafeAreas {
  const tall = height > width * 1.05;
  const margin = 0.06;
  const captionH = captions ? (tall ? 0.32 : 0.2) : tall ? 0.1 : 0.06;
  const caption: SafeRect = { x: margin, y: 1 - captionH, w: 1 - margin * 2, h: captionH };
  const graphic: SafeRect = { x: margin, y: margin, w: 1 - margin * 2, h: Math.max(0.28, caption.y - margin - 0.02) };
  return {
    caption,
    graphic,
    title: { x: margin, y: margin, w: 1 - margin * 2, h: tall ? 0.14 : 0.16 },
    social: { x: 0, y: tall ? 0.84 : 0.9, w: 1, h: tall ? 0.16 : 0.1 },
    footage: { x: 0.08, y: 0.1, w: 0.84, h: tall ? 0.48 : 0.62 },
  };
}

export function formatSafeAreas(areas: CompositionSafeAreas, captions: boolean): string {
  const box = (r: SafeRect) => `x ${r.x.toFixed(2)}–${(r.x + r.w).toFixed(2)}, y ${r.y.toFixed(2)}–${(r.y + r.h).toFixed(2)}`;
  return [
    `Graphic content area: ${box(areas.graphic)}.`,
    captions
      ? `Caption band (keep graphic text out): ${box(areas.caption)}.`
      : 'Captions are off, so the caption band is only a small platform margin.',
    `Title area: ${box(areas.title)}. Social-platform margin: ${box(areas.social)}.`,
  ].join(' ');
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function placed(el: GraphicElement, parent: Box, t: number): Box {
  const x = sampleTrack(el.tracks, 'x', t, el.x);
  const y = sampleTrack(el.tracks, 'y', t, el.y);
  const w = Math.max(0, sampleTrack(el.tracks, 'w', t, el.w));
  const h = Math.max(0, sampleTrack(el.tracks, 'h', t, el.h));
  const scale = sampleTrack(el.tracks, 'scale', t, 1);
  const cx = parent.x + (x + w / 2) * parent.w;
  const cy = parent.y + (y + h / 2) * parent.h;
  const bw = w * parent.w * Math.abs(scale);
  const bh = h * parent.h * Math.abs(scale);
  return { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
}

/** Frame box of an element at animation time t (0..1), including parent groups and motion tracks. */
export function elementFrameBox(el: GraphicElement, elements: GraphicElement[], t: number): Box {
  const parent = el.parent ? elements.find((e) => e.id === el.parent) : undefined;
  const parentBox = parent ? elementFrameBox(parent, elements, t) : { x: 0, y: 0, w: 1, h: 1 };
  return placed(el, parentBox, t);
}

const SAMPLES = [0, 0.35, 0.7, 1];

function isText(el: GraphicElement): boolean {
  return (el.type === 'text' || el.type === 'math') && !!el.text?.trim();
}

function shiftElementY(el: GraphicElement, delta: number) {
  el.y = round(el.y - delta);
  for (const track of el.tracks) {
    if (track.prop !== 'y') continue;
    for (const key of track.keys) key.v = round(key.v - delta);
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export interface LayoutFitResult {
  graphics: Graphic[];
  moved: string[];
  unresolved: string[];
}

/**
 * Lifts graphic text that would land in the caption band, using the lowest position
 * the element reaches during the graphic. Does not shrink text that already fits.
 */
export function fitGraphicsToSafeArea(
  graphics: Graphic[],
  frame: { width: number; height: number; captions: boolean },
): LayoutFitResult {
  if (!frame.captions || frame.width < 2 || frame.height < 2) {
    return { graphics, moved: [], unresolved: [] };
  }
  const areas = compositionSafeAreas(frame.width, frame.height, true);
  const limit = areas.caption.y - 0.012;
  const moved: string[] = [];
  const unresolved: string[] = [];
  const next = graphics.map((g) => {
    if (g.enabled === false) return g;
    const graphic: Graphic = { ...g, elements: g.elements.map((e) => ({ ...e, tracks: e.tracks.map((t) => ({ ...t, keys: t.keys.map((k) => ({ ...k })) })) })) };
    for (const el of graphic.elements) {
      if (!isText(el)) continue;
      let worst = 0;
      let worstT = 1;
      for (const t of SAMPLES) {
        const opacity = sampleTrack(el.tracks, 'opacity', t, el.opacity);
        if (opacity < 0.15) continue;
        const box = elementFrameBox(el, graphic.elements, t);
        const overflow = box.y + box.h - limit;
        if (overflow > worst) {
          worst = overflow;
          worstT = t;
        }
      }
      if (worst <= 0.004) continue;
      const parent = el.parent ? graphic.elements.find((e) => e.id === el.parent) : undefined;
      const parentBox = parent ? elementFrameBox(parent, graphic.elements, worstT) : { x: 0, y: 0, w: 1, h: 1 };
      const dy = worst / Math.max(0.05, parentBox.h);
      shiftElementY(el, dy);
      const still = Math.max(
        ...SAMPLES.map((t) => {
          const opacity = sampleTrack(el.tracks, 'opacity', t, el.opacity);
          if (opacity < 0.15) return 0;
          const box = elementFrameBox(el, graphic.elements, t);
          return box.y + box.h - limit;
        }),
      );
      if (still > 0.02) unresolved.push(el.id);
      else moved.push(`${graphic.id}:${el.id}`);
    }
    return graphic;
  });
  return { graphics: next, moved, unresolved };
}
