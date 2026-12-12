import {
  STYLE_PRESETS,
  formatFractionBox,
  resolveElements,
  safeAreas,
  sampleTrack,
  toFractions,
  type EditingStyle,
  type Graphic,
  type GraphicElement,
  type Rect,
} from '@vf/contracts';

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

export interface CaptionLayoutOptions {
  /** Caption style. Omitted means the worst case over every style, so callers stay conservative. */
  style?: EditingStyle;
  /** Studio captions have a plate; footage captions do not. Default true (the larger reserve). */
  plate?: boolean;
}

function areasFor(width: number, height: number, captions: boolean, opts: CaptionLayoutOptions) {
  const frame = { width, height };
  const plate = opts.plate ?? true;
  if (!captions) return toFractions(safeAreas(frame, { captions: null }), frame);
  const styles = opts.style ? [opts.style] : (Object.keys(STYLE_PRESETS) as EditingStyle[]);
  // The style whose worst-case two-line plate reaches highest decides the band.
  let worst = toFractions(safeAreas(frame, { captions: { preset: STYLE_PRESETS[styles[0]!], plate } }), frame);
  for (const style of styles.slice(1)) {
    const next = toFractions(safeAreas(frame, { captions: { preset: STYLE_PRESETS[style], plate } }), frame);
    if (next.caption!.y < worst.caption!.y) worst = next;
  }
  return worst;
}

const plain = (r: Rect): SafeRect => ({ x: r.x, y: r.y, w: r.w, h: r.h });

/**
 * Fractions of the frame, derived from the authoritative contracts safe-area module. With captions on,
 * the caption band is exactly the worst-case two-line caption plate plus its clearance
 * (`captionReserve`), so the fit pass and the renderer agree. With captions off it is the platform UI
 * margin at the bottom of the frame.
 */
export function compositionSafeAreas(width: number, height: number, captions: boolean, opts: CaptionLayoutOptions = {}): CompositionSafeAreas {
  const a = areasFor(width, height, captions, opts);
  const tall = height > width * 1.05;
  const bottomPlatform = a.platform.find((r) => r.y > 0.5);
  const contentBottom = a.content.y + a.content.h;
  const caption = a.caption ? plain(a.caption) : { x: a.content.x, y: contentBottom, w: a.content.w, h: Math.max(0, 1 - contentBottom) };
  return {
    caption,
    graphic: plain(a.content),
    title: plain(a.title),
    social: bottomPlatform ? plain(bottomPlatform) : { x: 0, y: 1, w: 1, h: 0 },
    footage: { x: 0.08, y: 0.1, w: 0.84, h: tall ? 0.48 : 0.62 },
  };
}

/** Legacy prompt text for CompositionSafeAreas. New prompts use describeSafeAreas from contracts. */
export function formatSafeAreas(areas: CompositionSafeAreas, captions: boolean): string {
  return [
    `Graphic content area: ${formatFractionBox(areas.graphic)}.`,
    captions
      ? `Caption band (keep graphic text out): ${formatFractionBox(areas.caption)}.`
      : 'Captions are off, so the caption band is only a small platform margin.',
    `Title area: ${formatFractionBox(areas.title)}.${areas.social.h > 0 ? ` Social-platform margin: ${formatFractionBox(areas.social)}.` : ''}`,
  ].join(' ');
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameBoxOptions {
  /** Output frame in pixels. Shapes that keep an intrinsic aspect (circles, objects) fit differently per frame. */
  width?: number;
  height?: number;
  /** Scene length in seconds, for choreography timing. */
  sceneSec?: number;
}

/**
 * Frame box of an element at animation time t (0..1), including parent groups, motion and links,
 * in fractions of the frame. Pass the real frame so aspect fitting matches the renderer.
 */
export function elementFrameBox(el: GraphicElement, elements: GraphicElement[], t: number, opts: FrameBoxOptions = {}): Box {
  const all = elements.some((e) => e.id === el.id) ? elements : [el, ...elements];
  const W = opts.width && opts.width > 1 ? opts.width : 1;
  const H = opts.height && opts.height > 1 ? opts.height : 1;
  const node = resolveElements(all, t, W, H, opts.sceneSec && opts.sceneSec > 0 ? { sceneSec: opts.sceneSec } : undefined).get(el.id);
  if (!node?.valid) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: node.frame.x / W, y: node.frame.y / H, w: node.frame.w / W, h: node.frame.h / H };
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
  frame: { width: number; height: number; captions: boolean } & CaptionLayoutOptions,
): LayoutFitResult {
  if (!frame.captions || frame.width < 2 || frame.height < 2) {
    return { graphics, moved: [], unresolved: [] };
  }
  const areas = compositionSafeAreas(frame.width, frame.height, true, { style: frame.style, plate: frame.plate });
  // The band already includes the caption clearance.
  const limit = areas.caption.y;
  const moved: string[] = [];
  const unresolved: string[] = [];
  const next = graphics.map((g) => {
    if (g.enabled === false) return g;
    const graphic: Graphic = { ...g, elements: g.elements.map((e) => ({ ...e, tracks: e.tracks.map((t) => ({ ...t, keys: t.keys.map((k) => ({ ...k })) })) })) };
    const boxOpts: FrameBoxOptions = { width: frame.width, height: frame.height, sceneSec: g.end - g.start };
    for (const el of graphic.elements) {
      if (!isText(el)) continue;
      let worst = 0;
      let worstT = 1;
      for (const t of SAMPLES) {
        const opacity = sampleTrack(el.tracks, 'opacity', t, el.opacity);
        if (opacity < 0.15) continue;
        const box = elementFrameBox(el, graphic.elements, t, boxOpts);
        const overflow = box.y + box.h - limit;
        if (overflow > worst) {
          worst = overflow;
          worstT = t;
        }
      }
      if (worst <= 0.004) continue;
      const parent = el.parent ? graphic.elements.find((e) => e.id === el.parent) : undefined;
      const parentBox = parent ? elementFrameBox(parent, graphic.elements, worstT, boxOpts) : { x: 0, y: 0, w: 1, h: 1 };
      const dy = worst / Math.max(0.05, parentBox.h);
      shiftElementY(el, dy);
      const still = Math.max(
        ...SAMPLES.map((t) => {
          const opacity = sampleTrack(el.tracks, 'opacity', t, el.opacity);
          if (opacity < 0.15) return 0;
          const box = elementFrameBox(el, graphic.elements, t, boxOpts);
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
