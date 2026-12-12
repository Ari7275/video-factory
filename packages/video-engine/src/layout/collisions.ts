import {
  STYLE_PRESETS,
  cameraAt,
  cameraMatrix,
  enterWindow,
  exitWindow,
  fitAspect,
  layoutCaptionPage,
  layoutParagraph,
  measurePath,
  objectAspect,
  parseLink,
  resolveElements,
  safeAreas,
  shapeAspect,
  type CameraState,
  type CaptionAnchor,
  type CaptionPage,
  type GraphicElement,
  type MeasuredText,
  type Rect,
  type ResolvedNode,
  type SafeAreas,
  type StylePreset,
  type Timeline,
  type TimelineGraphic,
} from '@vf/contracts';

/**
 * Deterministic collision detection for placed graphics (Phase 7 compose preflight).
 *
 * Every graphic is sampled every third frame plus all keyframe, choreography, camera and caption
 * page boundary frames. Each sample resolves the elements exactly as the renderer does (same
 * resolver, scene seconds, camera, parallax, aspect fit and choreography) and turns every visible
 * element into "ink": the pixels a viewer actually sees (measured text lines, shape bounds with
 * stroke, line segments, the drawn part of a path). Ink is tested against the caption page on screen
 * at that frame, the platform UI bands, the safe frame edges and other ink.
 */

export type Importance = 'critical' | 'important' | 'ignore';

export type CollisionKind = 'caption' | 'frame-edge' | 'platform' | 'text-overlap' | 'label-shape' | 'text-small';

export interface Ink {
  id: string;
  type: GraphicElement['type'];
  /** `head` marks an arrowhead, which is critical even when the shaft is not. */
  part: 'body' | 'head';
  importance: Importance;
  /** A large background panel. Never a collision subject and never moved on its own. */
  backdrop: boolean;
  /** Union bounds, screen px. */
  box: Rect;
  /** Detailed boxes (segments of a line); `[box]` for everything else. */
  parts: Rect[];
  /** Text only: rendered font size in px and line count. */
  text: { fontPx: number; lines: number; overflowX: boolean } | null;
  /** Effective opacity (own times every ancestor's). */
  opacity: number;
}

export interface LayoutFrame {
  width: number;
  height: number;
  fps: number;
  preset: StylePreset;
  plate: boolean;
  /** Safe areas with the caption reserve (when captions are on). */
  areas: SafeAreas;
  /** Safe areas without captions: frame edges and platform UI. */
  bare: SafeAreas;
  portrait: boolean;
  /** Caption pages (sorted) and the anchor each one uses. Null when no captions are burned in. */
  captions: { pages: CaptionPage[]; anchors: CaptionAnchor[] } | null;
  /** Smallest readable rendered text, px. */
  minTextPx: number;
}

export interface CaptionHit {
  page: number;
  rect: Rect;
}

export interface Sample {
  /** Frame inside the graphic (0 .. durationInFrames-1). */
  local: number;
  /** Timeline frame. */
  frame: number;
  t: number;
  inks: Ink[];
  caption: CaptionHit | null;
}

export interface Collision {
  graphicId: string;
  kind: CollisionKind;
  elementId: string;
  /** The other element (overlaps) or null. */
  otherId: string | null;
  importance: Importance;
  /** Timeline frames, inclusive. */
  fromFrame: number;
  toFrame: number;
  /** Largest overlap seen (px along the worst axis; for text-small the shortfall in px). */
  maxOverlapPx: number;
  /** Caption pages involved (caption collisions only). */
  pages: number[];
  /** Number of samples that hit. */
  samples: number;
}

export interface GraphicScan {
  graphicId: string;
  samples: Sample[];
  collisions: Collision[];
}

const HEBREW = /[֐-׿]/;
const RTL_FIRST = /^[^A-Za-z֐-׿]*[֐-׿]/;
/** Opacity below which an element does not count as visible (same as the old fit pass). */
export const VISIBLE_OPACITY = 0.15;
/** Readable text, as a fraction of the frame's short side (21.6 px on 1080). */
export const MIN_TEXT_FRACTION = 0.02;
/** Text-on-text overlaps no longer than this are treated as a cross-fade. */
const CROSSFADE_SEC = 0.25;
/** Sample every Nth frame. */
export const SAMPLE_STEP = 3;

/** Scene length the renderer and every check use: the placed graphic's own window. */
export function graphicSceneSec(graphic: Pick<TimelineGraphic, 'durationInFrames'>, fps: number): number {
  return Math.max(1, graphic.durationInFrames) / Math.max(1, fps);
}

/** Scene-normalized time of a local frame, exactly as `GraphicView` computes it. */
export function localT(graphic: Pick<TimelineGraphic, 'durationInFrames'>, local: number): number {
  return graphic.durationInFrames <= 1 ? 1 : Math.min(1, Math.max(0, local / (graphic.durationInFrames - 1)));
}

export function layoutFrame(
  timeline: Pick<Timeline, 'width' | 'height' | 'fps' | 'style' | 'videoSrc' | 'captions'>,
  anchors?: CaptionAnchor[],
): LayoutFrame {
  const f = { width: timeline.width, height: timeline.height };
  const preset = STYLE_PRESETS[timeline.style] ?? STYLE_PRESETS.educational;
  const plate = !timeline.videoSrc;
  const on = !!timeline.captions?.enabled && timeline.captions.pages.length > 0;
  const pages = on ? timeline.captions.pages : [];
  return {
    width: f.width,
    height: f.height,
    fps: timeline.fps,
    preset,
    plate,
    areas: safeAreas(f, { captions: on ? { preset, plate } : null }),
    bare: safeAreas(f, { captions: null }),
    portrait: f.height / Math.max(1, f.width) > 1 / 0.88,
    captions: on ? { pages, anchors: anchors ?? pages.map((p) => p.layout?.anchor ?? 'bottom') } : null,
    minTextPx: MIN_TEXT_FRACTION * Math.min(f.width, f.height),
  };
}

// ---------------------------------------------------------------------------------------------
// Rect helpers

export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const bt = Math.min(a.y + a.h, b.y + b.h);
  return r > x && bt > y ? { x, y, w: r - x, h: bt - y } : null;
}

export function union(a: Rect | null, b: Rect): Rect {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
}

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);

// ---------------------------------------------------------------------------------------------
// Caption obstacle

const captionCache = new WeakMap<LayoutFrame, Map<string, Rect>>();

/** The caption page's on-screen plate (with clearance) for an anchor. */
export function captionObstacle(frame: LayoutFrame, page: number, anchor: CaptionAnchor): Rect | null {
  const caps = frame.captions;
  const p = caps?.pages[page];
  if (!caps || !p) return null;
  let cache = captionCache.get(frame);
  if (!cache) {
    cache = new Map();
    captionCache.set(frame, cache);
  }
  const key = `${page}:${anchor}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const layout = layoutCaptionPage(p, { width: frame.width, height: frame.height }, frame.preset, frame.plate, anchor);
  const rect = inflate(layout.rect, layout.fontPx * 0.25);
  cache.set(key, rect);
  return rect;
}

/** Index of the caption page on screen at a timeline frame, or -1. Pages are sorted by start. */
export function pageAt(pages: CaptionPage[], frame: number): number {
  let lo = 0;
  let hi = pages.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid]!.fromFrame <= frame) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return -1;
  return frame < pages[found]!.toFrame ? found : -1;
}

// ---------------------------------------------------------------------------------------------
// Importance

const DRAWABLE_BACKDROP = new Set(['rect', 'ellipse', 'ring', 'path']);

/** Importance from `role`, else from the element type. */
export function importanceOf(el: GraphicElement): Importance {
  if (el.role === 'subject' || el.role === 'label') return 'critical';
  if (el.role === 'support') return 'important';
  if (el.role === 'decor') return 'ignore';
  if (el.type === 'text' || el.type === 'math') return el.text?.trim() ? 'critical' : 'ignore';
  if (el.type === 'particles' || el.type === 'group') return 'ignore';
  return 'important';
}

function isBackdrop(el: GraphicElement, box: Rect, frame: LayoutFrame): boolean {
  if (el.role && el.role !== 'decor') return false;
  if (!DRAWABLE_BACKDROP.has(el.type)) return false;
  const fw = box.w / frame.width;
  const fh = box.h / frame.height;
  return (fw >= 0.85 && fh >= 0.45) || fw * fh >= 0.55;
}

// ---------------------------------------------------------------------------------------------
// Ink

type Pt = { x: number; y: number };

interface PathInfo {
  /** Cumulative polyline over every subpath in order, 0..100 user units. */
  points: { x: number; y: number; at: number }[];
  total: number;
  bounds: Rect;
}

const pathCache = new Map<string, PathInfo | null>();
const textCache = new Map<string, MeasuredText>();

function pathInfo(d: string): PathInfo | null {
  if (pathCache.has(d)) return pathCache.get(d)!;
  const m = measurePath(d, { width: 100, height: 100 });
  let info: PathInfo | null = null;
  if (m.ok) {
    const points: PathInfo['points'] = [];
    let at = 0;
    let bounds: Rect | null = null;
    for (const sub of m.measured.subpaths) {
      let prev: Pt | null = null;
      for (const p of sub.points) {
        if (prev) at += Math.hypot(p.x - prev.x, p.y - prev.y);
        points.push({ x: p.x, y: p.y, at });
        bounds = union(bounds, { x: p.x, y: p.y, w: 0, h: 0 });
        prev = p;
      }
    }
    if (bounds) info = { points, total: at, bounds };
  }
  if (pathCache.size > 2000) pathCache.clear();
  pathCache.set(d, info);
  return info;
}

function drawnBounds(info: PathInfo, draw: number): Rect | null {
  if (draw >= 0.999) return info.bounds;
  const limit = info.total * Math.max(0, draw);
  let b: Rect | null = null;
  for (const p of info.points) {
    if (p.at > limit) break;
    b = union(b, { x: p.x, y: p.y, w: 0, h: 0 });
  }
  return b;
}

export function measureText(text: string, family: string, weight: number, sizePx: number, lineHeight: number, maxWidth: number): MeasuredText {
  const key = `${family}|${weight}|${sizePx.toFixed(2)}|${lineHeight}|${maxWidth.toFixed(1)}|${text}`;
  const hit = textCache.get(key);
  if (hit) return hit;
  const m = layoutParagraph(text, { family, weight, sizePx, lineHeight }, Math.max(1, maxWidth));
  if (textCache.size > 5000) textCache.clear();
  textCache.set(key, m);
  return m;
}

/** Text style the renderer uses for a text or math element (graphics.tsx). */
export function textStyleOf(el: GraphicElement, preset: StylePreset, frameMin: number): { family: string; weight: number; sizePx: number; lineHeight: number } {
  const text = el.text ?? '';
  return {
    family: el.type === 'math' ? preset.bodyFont : preset.headingFont,
    weight: el.weight,
    sizePx: Math.max(10, el.fontSize * frameMin),
    lineHeight: HEBREW.test(text) ? 1.25 : 1.15,
  };
}

function apply(m: { a: number; b: number; c: number; d: number; e: number; f: number }, p: Pt): Pt {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

function intrinsicAspectOf(el: GraphicElement): number | null {
  if (el.type === 'line' || el.type === 'arrow') return null;
  if (el.aspect != null && el.aspect > 0) return Math.min(20, Math.max(0.05, el.aspect));
  if (el.type === 'object') return objectAspect(el.asset);
  if (el.type === 'icon') return 1;
  return shapeAspect(el.type, resting(el, 'w'), resting(el, 'h'), null);
}

function resting(el: GraphicElement, prop: 'w' | 'h'): number {
  let best: { t: number; v: number } | null = null;
  for (const tr of el.tracks) {
    if (tr.prop !== prop) continue;
    for (const k of tr.keys) if (!best || k.t >= best.t) best = k;
  }
  return best ? best.v : el[prop];
}

function effectiveOpacity(el: GraphicElement, nodes: Map<string, ResolvedNode>, byId: Map<string, GraphicElement>): number {
  let o = 1;
  let cur: GraphicElement | undefined = el;
  let guard = 0;
  while (cur && guard++ < 40) {
    const n = nodes.get(cur.id);
    if (!n?.valid) return 0;
    o *= n.opacity;
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return o;
}

/**
 * Ink of every visible element at local frame `local`, in screen px.
 * Elements below `VISIBLE_OPACITY`, with nothing drawn, or with an invalid relationship are left out.
 */
export function inkAt(graphic: TimelineGraphic, local: number, frame: LayoutFrame): Ink[] {
  const t = localT(graphic, local);
  const sceneSec = graphicSceneSec(graphic, frame.fps);
  const camera: CameraState | undefined = graphic.camera ? cameraAt(graphic, t, sceneSec) : undefined;
  const nodes = resolveElements(graphic.elements, t, frame.width, frame.height, camera ? { sceneSec, camera } : { sceneSec });
  const byId = new Map(graphic.elements.map((e) => [e.id, e]));
  const frameMin = Math.min(frame.width, frame.height);
  const out: Ink[] = [];
  for (const el of graphic.elements) {
    if (el.type === 'group' || el.type === 'particles') continue;
    const node = nodes.get(el.id);
    if (!node?.valid) continue;
    const opacity = effectiveOpacity(el, nodes, byId);
    if (opacity < VISIBLE_OPACITY) continue;
    const directed = el.type === 'line' || el.type === 'arrow';
    if ((directed || el.type === 'path') && node.draw <= 0.001) continue;
    const importance = importanceOf(el);
    const fr = node.frame;
    if (!(fr.w >= 0) || !(fr.h >= 0)) continue;
    if (el.type === 'text' || el.type === 'math') {
      const text = el.text ?? '';
      if (!text.trim()) continue;
      const style = textStyleOf(el, frame.preset, frameMin);
      const boxW = Math.abs(node.w);
      const boxH = Math.abs(node.h);
      const m = measureText(text, style.family, style.weight, style.sizePx, style.lineHeight, boxW);
      const wiped = node.reveal !== undefined && node.reveal < 1 && node.revealMode !== 'text' && node.revealMode !== undefined && node.revealMode !== null;
      const rotated = Math.abs(node.rotation % 360) > 1;
      const kx = boxW > 0 && !wiped ? fr.w / boxW : node.scale;
      const ky = boxH > 0 && !wiped ? fr.h / boxH : node.scale;
      const k = rotated ? Math.abs(node.scale) : Math.min(kx, ky);
      let box: Rect;
      if (wiped || boxW <= 0) box = { ...fr };
      else {
        const rtl = el.dir === 'rtl' || (el.dir === 'auto' && RTL_FIRST.test(text));
        const start = rtl ? boxW - m.width : 0;
        const end = rtl ? 0 : boxW - m.width;
        const lx = el.align === 'center' ? (boxW - m.width) / 2 : el.align === 'start' ? start : end;
        const ly = (boxH - m.height) / 2;
        box = { x: fr.x + lx * kx, y: fr.y + ly * ky, w: m.width * kx, h: m.height * ky };
      }
      out.push({ id: el.id, type: el.type, part: 'body', importance, backdrop: false, box, parts: [box], text: { fontPx: style.sizePx * k, lines: m.lines.length, overflowX: m.overflowX }, opacity });
      continue;
    }
    if (directed) {
      const nw = node.anchors.nw;
      const ne = node.anchors.ne;
      const sw = node.anchors.sw;
      if (!nw || !ne || !sw) continue;
      const sx = Math.sign(node.w) || 1;
      const sy = Math.sign(node.h) || 1;
      let a: Pt = nw;
      let b: Pt = { x: nw.x + sx * (ne.x - nw.x) + sy * (sw.x - nw.x), y: nw.y + sx * (ne.y - nw.y) + sy * (sw.y - nw.y) };
      if (camera) {
        const cm = cameraMatrix(camera, frame.width, frame.height, node.depth ?? 0);
        a = apply(cm, a);
        b = apply(cm, b);
      }
      const draw = Math.min(1, Math.max(0, node.draw));
      b = { x: a.x + (b.x - a.x) * draw, y: a.y + (b.y - a.y) * draw };
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const scaleK = Math.max(0.05, Math.abs(node.scale));
      const thick = Math.max(2, el.strokeWidth * frameMin || frameMin * 0.004) * scaleK;
      const n = Math.max(1, Math.min(12, Math.ceil(len / (frameMin * 0.05))));
      const parts: Rect[] = [];
      for (let i = 0; i < n; i++) {
        const p = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
        const q = { x: a.x + ((b.x - a.x) * (i + 1)) / n, y: a.y + ((b.y - a.y) * (i + 1)) / n };
        parts.push(inflate({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) }, thick / 2));
      }
      const box = parts.reduce<Rect | null>((u, r) => union(u, r), null)!;
      out.push({ id: el.id, type: el.type, part: 'body', importance, backdrop: false, box, parts, text: null, opacity });
      if (el.type === 'arrow' && len > 2) {
        const half = Math.max(frameMin * 0.012, thick * 2);
        const head = inflate({ x: b.x, y: b.y, w: 0, h: 0 }, half);
        out.push({ id: el.id, type: el.type, part: 'head', importance: importance === 'ignore' ? 'ignore' : 'critical', backdrop: false, box: head, parts: [head], text: null, opacity });
      }
      continue;
    }
    let box: Rect = { ...fr };
    const aspect = intrinsicAspectOf(el);
    if (aspect && box.w > 0 && box.h > 0) box = fitAspect(box.x, box.y, box.w, box.h, aspect);
    if (el.type === 'path' && el.path) {
      const info = pathInfo(el.path);
      const drawn = info ? drawnBounds(info, el.fill ? 1 : node.draw) : null;
      if (!drawn) continue;
      box = { x: box.x + (drawn.x / 100) * box.w, y: box.y + (drawn.y / 100) * box.h, w: (drawn.w / 100) * box.w, h: (drawn.h / 100) * box.h };
      box = inflate(box, (Math.max(1.25, el.strokeWidth * frameMin) / 2) * Math.abs(node.scale));
    } else if (el.stroke && el.strokeWidth > 0) {
      box = inflate(box, (el.strokeWidth * frameMin * Math.abs(node.scale)) / 2);
    }
    out.push({ id: el.id, type: el.type, part: 'body', importance: isBackdrop(el, box, frame) ? 'ignore' : importance, backdrop: isBackdrop(el, box, frame), box, parts: [box], text: null, opacity });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Sampling

/** Local frames to sample: every third frame plus keyframes, motion windows, camera keys and page boundaries. */
export function sampleFrames(graphic: TimelineGraphic, frame: LayoutFrame): number[] {
  const dur = Math.max(1, graphic.durationInFrames);
  const last = dur - 1;
  const sceneSec = graphicSceneSec(graphic, frame.fps);
  const set = new Set<number>();
  const add = (local: number) => {
    if (Number.isFinite(local)) set.add(Math.min(last, Math.max(0, Math.round(local))));
  };
  for (let f = 0; f <= last; f += SAMPLE_STEP) add(f);
  add(last);
  const atT = (t: number) => add(t * last);
  const atSec = (s: number) => add(s * frame.fps);
  for (const el of graphic.elements) {
    for (const tr of el.tracks) for (const k of tr.keys) atT(k.t);
    const enter = enterWindow(el, sceneSec);
    if (enter) {
      atSec(enter.start);
      atSec(enter.end);
    }
    const exit = exitWindow(el, sceneSec);
    if (exit) {
      atSec(exit.start);
      atSec(exit.end);
    }
    for (const e of el.choreo?.emph ?? []) atT(e.at);
  }
  for (const tr of graphic.camera?.tracks ?? []) for (const k of tr.keys) atT(k.t);
  for (const p of frame.captions?.pages ?? []) {
    for (const f of [p.fromFrame, p.toFrame - 1]) {
      const local = f - graphic.fromFrame;
      if (local >= 0 && local <= last) add(local);
    }
  }
  return [...set].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------------------------
// Detection

interface Hit {
  kind: CollisionKind;
  id: string;
  other: string | null;
  importance: Importance;
  sample: number;
  overlap: number;
  page: number | null;
}

/** Relationship lookups: ancestors, link targets and connector endpoints. */
export interface Relations {
  byId: Map<string, GraphicElement>;
  related(a: string, b: string): boolean;
}

export function relations(elements: GraphicElement[]): Relations {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const links = new Map<string, string[]>();
  for (const el of elements) {
    const parsed = parseLink(el.link);
    if (!parsed.ok || !parsed.link) continue;
    const l = parsed.link;
    links.set(el.id, l.kind === 'connect' ? [l.from, l.to] : [l.target]);
  }
  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    let cur = byId.get(id)?.parent ?? null;
    let guard = 0;
    while (cur && guard++ < 40) {
      out.push(cur);
      cur = byId.get(cur)?.parent ?? null;
    }
    return out;
  };
  const cache = new Map<string, boolean>();
  return {
    byId,
    related(a: string, b: string) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const ra = [a, ...ancestors(a)];
      const rb = [b, ...ancestors(b)];
      let r = ra.includes(b) || rb.includes(a);
      if (!r) {
        const la = links.get(a) ?? [];
        const lb = links.get(b) ?? [];
        r = la.some((x) => rb.includes(x)) || lb.some((x) => ra.includes(x));
      }
      cache.set(key, r);
      return r;
    },
  };
}

/** Does `ink` collide with an obstacle rect enough to matter? Returns the overlap (px) or 0. */
export function obstacleOverlap(ink: Ink, rect: Rect): number {
  let best = 0;
  let total = 0;
  for (const part of ink.parts) {
    const hit = intersect(part, rect);
    if (!hit) continue;
    total += area(hit);
    best = Math.max(best, Math.min(hit.h, hit.w));
  }
  if (!total) return 0;
  if (ink.importance === 'critical') return best > 2 ? best : 0;
  // Important shapes may graze an obstacle; flag a real overlap only.
  const inkArea = ink.parts.reduce((s, p) => s + area(p), 0);
  return total > 400 && total > 0.08 * inkArea ? best : 0;
}

function outside(box: Rect, safe: Rect): number {
  return Math.max(0, safe.x - box.x, box.x + box.w - (safe.x + safe.w), safe.y - box.y, box.y + box.h - (safe.y + safe.h));
}

/** All collisions in one sample, before merging into ranges. */
function sampleHits(sample: Sample, index: number, frame: LayoutFrame, rel: Relations): Hit[] {
  const hits: Hit[] = [];
  const { inks } = sample;
  const W = frame.width;
  const H = frame.height;
  // Frame edges: side margins and, outside portrait, the top/bottom safe margins. Beyond the frame always counts.
  const safe = frame.portrait ? { x: frame.bare.content.x, y: 0, w: frame.bare.content.w, h: H } : frame.bare.content;
  for (const ink of inks) {
    if (ink.importance === 'ignore') continue;
    if (sample.caption) {
      const o = obstacleOverlap(ink, sample.caption.rect);
      if (o > 0) hits.push({ kind: 'caption', id: ink.id, other: null, importance: ink.importance, sample: index, overlap: o, page: sample.caption.page });
    }
    const out = outside(ink.box, safe);
    const limit = ink.importance === 'critical' ? 4 : Math.max(8, 0.15 * Math.min(ink.box.w, ink.box.h));
    if (out > limit && !(ink.box.x >= W || ink.box.y >= H || ink.box.x + ink.box.w <= 0 || ink.box.y + ink.box.h <= 0)) {
      hits.push({ kind: 'frame-edge', id: ink.id, other: null, importance: ink.importance, sample: index, overlap: out, page: null });
    }
    for (const band of frame.bare.platform) {
      const o = obstacleOverlap(ink, band);
      if (o > 0) hits.push({ kind: 'platform', id: ink.id, other: null, importance: ink.importance, sample: index, overlap: o, page: null });
    }
    if (ink.text && ink.importance === 'critical' && ink.text.fontPx < frame.minTextPx - 0.5) {
      hits.push({ kind: 'text-small', id: ink.id, other: null, importance: ink.importance, sample: index, overlap: frame.minTextPx - ink.text.fontPx, page: null });
    }
  }
  const texts = inks.filter((i) => i.text && i.importance !== 'ignore');
  for (let i = 0; i < texts.length; i++) {
    const a = texts[i]!;
    for (let j = i + 1; j < texts.length; j++) {
      const b = texts[j]!;
      if (a.id === b.id || rel.related(a.id, b.id)) continue;
      const hit = intersect(a.box, b.box);
      if (!hit) continue;
      if (area(hit) > 0.1 * Math.min(area(a.box), area(b.box))) {
        const [first, second] = a.id < b.id ? [a, b] : [b, a];
        hits.push({ kind: 'text-overlap', id: first.id, other: second.id, importance: 'critical', sample: index, overlap: Math.min(hit.w, hit.h), page: null });
      }
    }
  }
  for (const text of texts) {
    const textArea = area(text.box);
    if (!textArea) continue;
    const inner = inflate(text.box, -Math.min(text.box.w, text.box.h) * 0.15);
    for (const other of inks) {
      if (other.text || other.backdrop || other.importance === 'ignore' || other.id === text.id) continue;
      if (rel.related(text.id, other.id)) continue;
      if (other.type === 'line' || other.type === 'arrow') {
        if (other.part === 'head' ? intersect(other.box, inner) : other.parts.some((p) => intersect(p, inner))) {
          hits.push({ kind: 'label-shape', id: text.id, other: other.id, importance: 'important', sample: index, overlap: 0, page: null });
        }
        continue;
      }
      const hit = intersect(text.box, other.box);
      if (!hit) continue;
      const covered = area(hit) / textArea;
      // A card that holds the text is fine; a shape edge running through it is not.
      if (covered >= 0.3 && covered < 0.95) {
        hits.push({ kind: 'label-shape', id: text.id, other: other.id, importance: 'important', sample: index, overlap: Math.min(hit.w, hit.h), page: null });
      }
    }
  }
  return hits;
}

function merge(graphic: TimelineGraphic, samples: Sample[], hits: Hit[]): Collision[] {
  const groups = new Map<string, Hit[]>();
  for (const h of hits) {
    const key = `${h.kind}|${h.id}|${h.other ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(h);
    else groups.set(key, [h]);
  }
  const out: Collision[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.sample - b.sample);
    let cur: Collision | null = null;
    let lastSample = -10;
    for (const h of list) {
      const f = samples[h.sample]!.frame;
      if (cur && h.sample <= lastSample + 1) {
        cur.toFrame = f;
        cur.maxOverlapPx = Math.max(cur.maxOverlapPx, h.overlap);
        cur.samples += 1;
        if (h.importance === 'critical') cur.importance = 'critical';
        if (h.page !== null && !cur.pages.includes(h.page)) cur.pages.push(h.page);
      } else {
        if (cur) out.push(cur);
        cur = {
          graphicId: graphic.id,
          kind: h.kind,
          elementId: h.id,
          otherId: h.other,
          importance: h.importance,
          fromFrame: f,
          toFrame: f,
          maxOverlapPx: h.overlap,
          pages: h.page !== null ? [h.page] : [],
          samples: 1,
        };
      }
      lastSample = h.sample;
    }
    if (cur) out.push(cur);
  }
  return out.sort((a, b) => a.fromFrame - b.fromFrame || a.elementId.localeCompare(b.elementId) || a.kind.localeCompare(b.kind));
}

/** Samples a graphic (ink per frame). Captions use `frame.captions.anchors`. */
export function sampleGraphic(graphic: TimelineGraphic, frame: LayoutFrame, locals?: number[]): Sample[] {
  const frames = locals ?? sampleFrames(graphic, frame);
  return frames.map((local) => {
    const abs = graphic.fromFrame + local;
    let caption: CaptionHit | null = null;
    if (frame.captions) {
      const page = pageAt(frame.captions.pages, abs);
      if (page >= 0) {
        const rect = captionObstacle(frame, page, frame.captions.anchors[page] ?? 'bottom');
        if (rect) caption = { page, rect };
      }
    }
    return { local, frame: abs, t: localT(graphic, local), inks: inkAt(graphic, local, frame), caption };
  });
}

/** Re-targets existing samples' caption obstacles at new anchors (ink is unchanged). */
export function withAnchors(samples: Sample[], frame: LayoutFrame): Sample[] {
  if (!frame.captions) return samples.map((s) => ({ ...s, caption: null }));
  const caps = frame.captions;
  return samples.map((s) => {
    const page = pageAt(caps.pages, s.frame);
    const rect = page >= 0 ? captionObstacle(frame, page, caps.anchors[page] ?? 'bottom') : null;
    return { ...s, caption: rect ? { page, rect } : null };
  });
}

/** Collisions of one graphic from its samples. */
export function collisionsOf(graphic: TimelineGraphic, samples: Sample[], frame: LayoutFrame): Collision[] {
  const rel = relations(graphic.elements);
  const hits = samples.flatMap((s, i) => sampleHits(s, i, frame, rel));
  // Two texts swapping places in a short cross-fade (a counter ticking) is not an overlap.
  const crossfade = Math.max(2, Math.round(CROSSFADE_SEC * frame.fps));
  return merge(graphic, samples, hits).filter((c) => c.kind !== 'text-overlap' || c.toFrame - c.fromFrame + 1 > crossfade);
}

export function scanGraphic(graphic: TimelineGraphic, frame: LayoutFrame, locals?: number[]): GraphicScan {
  const samples = sampleGraphic(graphic, frame, locals);
  return { graphicId: graphic.id, samples, collisions: collisionsOf(graphic, samples, frame) };
}

/** Every collision in a timeline's enabled graphics. */
export function detectCollisions(timeline: Timeline, anchors?: CaptionAnchor[]): Collision[] {
  const frame = layoutFrame(timeline, anchors);
  return timeline.graphics.filter((g) => g.enabled !== false).flatMap((g) => scanGraphic(g, frame).collisions);
}
