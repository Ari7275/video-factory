import { layoutCaptionPage, layoutParagraph, parseLink, type CaptionAnchor, type GraphicElement, type GraphicTrack, type Rect, type Timeline, type TimelineGraphic } from '@vf/contracts';
import {
  captionObstacle,
  collisionsOf,
  intersect,
  layoutFrame,
  obstacleOverlap,
  sampleFrames,
  sampleGraphic,
  textStyleOf,
  union,
  withAnchors,
  type Collision,
  type Ink,
  type LayoutFrame,
  type Sample,
} from './collisions';

/**
 * The deterministic correction ladder (audit-captions §8). Every rung is re-checked with the same
 * sampler and kept only when it removes collisions without creating new overlaps:
 * 1. caption anchor per page (bottom, then raised, then top) when that position is free for the
 *    page's whole range, with hysteresis;
 * 2. move one coherent cluster (parent tree, links, connector endpoints, followers and elements that
 *    touch at the end) inside the content rect;
 * 3. scale and re-centre the whole graphic into the content rect (never below readable text);
 * 4. reflow text (widen the box inside its parent before shrinking the font, never below readable);
 * 5. report what is left, with exact elements and frames.
 * A label is never moved away from its target: labels are moved only with their cluster.
 */

export type LayoutOp =
  | { kind: 'translate'; graphicId: string; ids: string[]; dx: number; dy: number }
  | { kind: 'scale'; graphicId: string; ids: string[]; s: number; ox: number; oy: number; tx: number; ty: number }
  | { kind: 'reflow'; graphicId: string; id: string; x: number; w: number; fontSize: number };

export interface CorrectionResult {
  timeline: Timeline;
  ops: LayoutOp[];
  /** Final anchor per caption page (empty when captions are off). */
  anchors: CaptionAnchor[];
  before: Collision[];
  after: Collision[];
  /** Collisions that still need attention (caption, platform, frame edge, text overlap). */
  unresolved: Collision[];
  /** Final samples per graphic id (ink at every sampled frame, with the final caption anchors). */
  samples: Map<string, Sample[]>;
  /** The layout frame with the final anchors. */
  frame: LayoutFrame;
}

const MIN_PAGE_FLIP_SEC = 0.8;
/** A text this close to a shape (fraction of the frame's short side, or two font sizes) is its label. */
const LABEL_REACH_FRACTION = 0.06;
const MIN_FLIP_GAP_SEC = 2;
const ANCHOR_ORDER: CaptionAnchor[] = ['bottom', 'raised', 'top'];

// ---------------------------------------------------------------------------------------------
// Op application (shared by timeline graphics and plan graphics)

const round = (n: number) => Math.round(n * 1e5) / 1e5;

function shiftTrack(tracks: GraphicTrack[], prop: 'x' | 'y', fn: (v: number) => number): GraphicTrack[] {
  return tracks.map((tr) => (tr.prop === prop ? { ...tr, keys: tr.keys.map((k) => ({ ...k, v: round(fn(k.v)) })) } : tr));
}

function ownPosition(el: GraphicElement): boolean {
  const parsed = parseLink(el.link);
  if (!parsed.ok) return false;
  if (parsed.link) return false;
  // Legacy `along` motion takes its position from the path, not x/y.
  return !(el.path && el.type !== 'path' && el.tracks.some((t) => t.prop === 'along'));
}

function formatLink(raw: string, scale: number): string {
  const parsed = parseLink(raw);
  if (!parsed.ok || !parsed.link || (parsed.link.kind !== 'attach' && parsed.link.kind !== 'label')) return raw;
  const l = parsed.link;
  return `${l.kind} ${l.target} ${l.anchor} ${round(l.dx * scale)} ${round(l.dy * scale)} ${l.selfAnchor}`.slice(0, 220);
}

function descendantsOf(elements: GraphicElement[], ids: Set<string>): Set<string> {
  const out = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const el of elements) {
      if (el.parent && out.has(el.parent) && !out.has(el.id)) {
        out.add(el.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Applies layout ops (in order) to any graphic with the same element ids. Unknown ids are ignored. */
export function applyLayoutOps<G extends { id: string; elements: GraphicElement[] }>(graphic: G, ops: LayoutOp[]): G {
  let elements = graphic.elements;
  for (const op of ops) {
    if (op.graphicId !== graphic.id) continue;
    if (op.kind === 'translate') {
      const ids = new Set(op.ids);
      elements = elements.map((el) => {
        if (!ids.has(el.id) || el.parent || !ownPosition(el)) return el;
        return {
          ...el,
          x: round(el.x + op.dx),
          y: round(el.y + op.dy),
          tracks: shiftTrack(shiftTrack(el.tracks, 'x', (v) => v + op.dx), 'y', (v) => v + op.dy),
        };
      });
    } else if (op.kind === 'scale') {
      const roots = new Set(op.ids);
      const tree = descendantsOf(elements, roots);
      const sx = (v: number) => (v - op.ox) * op.s + op.ox + op.tx;
      const sy = (v: number) => (v - op.oy) * op.s + op.oy + op.ty;
      elements = elements.map((el) => {
        if (!tree.has(el.id)) return el;
        const next: GraphicElement = {
          ...el,
          fontSize: round(el.fontSize * op.s),
          strokeWidth: round(el.strokeWidth * op.s),
          radius: round(el.radius * op.s),
        };
        if (!roots.has(el.id) || el.parent) return next;
        // Root boxes are frame fractions: scale the size, and the position about the origin.
        next.w = round(el.w * op.s);
        next.h = round(el.h * op.s);
        next.tracks = el.tracks.map((tr) => (tr.prop === 'w' || tr.prop === 'h' ? { ...tr, keys: tr.keys.map((k) => ({ ...k, v: round(k.v * op.s) })) } : tr));
        if (ownPosition(el)) {
          // x,y is the top-left: map it, then the box keeps its place relative to the origin.
          next.x = round(sx(el.x));
          next.y = round(sy(el.y));
          next.tracks = shiftTrack(shiftTrack(next.tracks, 'x', sx), 'y', sy);
        } else if (el.link) {
          next.link = formatLink(el.link, op.s);
        }
        return next;
      });
    } else {
      elements = elements.map((el) => (el.id === op.id ? { ...el, x: round(op.x), w: round(op.w), fontSize: round(op.fontSize) } : el));
    }
  }
  return elements === graphic.elements ? graphic : { ...graphic, elements };
}

// ---------------------------------------------------------------------------------------------
// Scoring

const WEIGHT = { critical: 3, important: 1, ignore: 0 } as const;

/** Rungs 2-4 act on these: caption hits, and critical text cut off or under platform UI. */
function actionable(c: Collision): boolean {
  if (c.importance === 'ignore') return false;
  if (c.kind === 'caption') return true;
  if (c.kind === 'platform' || c.kind === 'frame-edge') return c.importance === 'critical';
  return false;
}

interface Score {
  bad: number;
  overlaps: number;
}

function overlapPairs(samples: Sample[]): number {
  let n = 0;
  for (const s of samples) {
    const inks = s.inks.filter((i) => i.importance !== 'ignore' && !i.backdrop && i.part === 'body');
    for (let i = 0; i < inks.length; i++) {
      for (let j = i + 1; j < inks.length; j++) {
        const a = inks[i]!;
        const b = inks[j]!;
        if (a.id === b.id) continue;
        const hit = intersect(a.box, b.box);
        if (hit && hit.w * hit.h > 0.15 * Math.min(a.box.w * a.box.h, b.box.w * b.box.h)) n += 1;
      }
    }
  }
  return n;
}

function score(collisions: Collision[], samples: Sample[]): Score {
  let bad = 0;
  let overlaps = 0;
  for (const c of collisions) {
    if (c.kind === 'caption' || c.kind === 'platform' || c.kind === 'frame-edge') bad += WEIGHT[c.importance] * c.samples;
    else if (c.kind === 'text-overlap' || c.kind === 'label-shape') overlaps += c.samples * 4;
    else if (c.kind === 'text-small') bad += c.samples;
  }
  return { bad, overlaps: overlaps + overlapPairs(samples) };
}

interface State {
  graphic: TimelineGraphic;
  samples: Sample[];
  collisions: Collision[];
  score: Score;
}

type Evaluate = (graphic: TimelineGraphic) => State;

/**
 * Samples a graphic and scores it. With `anchors`, the graphic's caption pages get the anchors that
 * suit this geometry, so a geometry change is judged together with the caption position it allows.
 */
function evaluator(base: LayoutFrame, timeline: Timeline, locals: Map<string, number[]>, anchors: boolean): Evaluate {
  return (graphic) => {
    const raw = sampleGraphic(graphic, base, locals.get(graphic.id));
    let samples = raw;
    let frame = base;
    if (anchors && base.captions) {
      frame = layoutFrame(timeline, chooseAnchors(base, [raw]));
      samples = withAnchors(raw, frame);
    }
    const collisions = collisionsOf(graphic, samples, frame);
    return { graphic, samples, collisions, score: score(collisions, samples) };
  };
}

function better(next: State, prev: State): boolean {
  return next.score.bad < prev.score.bad && next.score.overlaps <= prev.score.overlaps;
}

// ---------------------------------------------------------------------------------------------
// Rung 1: caption anchors

/** Is the page's `anchor` rect free of meaningful ink in every sample of the page? */
function anchorFree(frame: LayoutFrame, page: number, anchor: CaptionAnchor, samples: Sample[]): boolean {
  const rect = captionObstacle(frame, page, anchor);
  if (!rect) return true;
  for (const s of samples) {
    for (const ink of s.inks) {
      if (ink.importance === 'ignore') continue;
      if (obstacleOverlap(ink, rect) > 0) return false;
    }
  }
  return true;
}

/** Chooses each page's anchor from the samples of every graphic. Prefers bottom; hysteresis against flicker. */
export function chooseAnchors(frame: LayoutFrame, samplesByGraphic: Sample[][]): CaptionAnchor[] {
  const caps = frame.captions;
  if (!caps) return [];
  const all = samplesByGraphic.flat().sort((a, b) => a.frame - b.frame);
  const pageSamples: Sample[][] = caps.pages.map(() => []);
  for (const s of all) {
    // Samples carry the page they were scanned with; re-derive in case anchors changed.
    let lo = 0;
    let hi = caps.pages.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (caps.pages[mid]!.fromFrame <= s.frame) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (found >= 0 && s.frame < caps.pages[found]!.toFrame) pageSamples[found]!.push(s);
  }
  const free = caps.pages.map((_, i) => Object.fromEntries(ANCHOR_ORDER.map((a) => [a, anchorFree(frame, i, a, pageSamples[i]!)])) as Record<CaptionAnchor, boolean>);
  const anchors: CaptionAnchor[] = [];
  let prev: CaptionAnchor = 'bottom';
  let lastFlip = -Infinity;
  caps.pages.forEach((page, i) => {
    const desired = ANCHOR_ORDER.find((a) => free[i]![a]) ?? 'bottom';
    let chosen = desired;
    if (desired !== prev) {
      const short = (page.toFrame - page.fromFrame) / frame.fps < MIN_PAGE_FLIP_SEC;
      const recent = (page.fromFrame - lastFlip) / frame.fps < MIN_FLIP_GAP_SEC;
      // Hysteresis: stay where we are when that is free; a collision always wins over smoothness.
      if ((short || recent) && free[i]![prev]) chosen = prev;
    }
    if (chosen !== prev) lastFlip = page.fromFrame;
    anchors.push(chosen);
    prev = chosen;
  });
  return anchors;
}

// ---------------------------------------------------------------------------------------------
// Rung 2: clusters

class Union {
  private parent = new Map<string, string>();
  find(a: string): string {
    let r = this.parent.get(a) ?? a;
    if (r !== a) {
      r = this.find(r);
      this.parent.set(a, r);
    }
    return r;
  }
  join(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

/** Coherent groups: parent tree, links (labels, attachments, followers, connector endpoints), and contact at the end. */
export function clustersOf(graphic: TimelineGraphic, samples: Sample[], minSide = 1080): Map<string, string[]> {
  const u = new Union();
  const ids = new Set(graphic.elements.map((e) => e.id));
  for (const el of graphic.elements) {
    if (el.parent && ids.has(el.parent)) u.join(el.id, el.parent);
    const parsed = parseLink(el.link);
    if (parsed.ok && parsed.link) {
      const targets = parsed.link.kind === 'connect' ? [parsed.link.from, parsed.link.to] : [parsed.link.target];
      for (const t of targets) if (ids.has(t)) u.join(el.id, t);
    }
  }
  // Each element's last visible ink.
  const last = new Map<string, Ink>();
  for (const s of samples) for (const ink of s.inks) if (ink.part === 'body' && ink.importance !== 'ignore' && !ink.backdrop) last.set(ink.id, ink);
  const inks = [...last.values()];
  for (let i = 0; i < inks.length; i++) {
    for (let j = i + 1; j < inks.length; j++) {
      if (intersect(inks[i]!.box, inks[j]!.box)) u.join(inks[i]!.id, inks[j]!.id);
    }
  }
  // An unlinked text label belongs to the shape it sits right next to.
  for (const text of inks) {
    if (!text.text) continue;
    const reach = Math.max(LABEL_REACH_FRACTION * minSide, text.text.fontPx * 2.5);
    let best: { id: string; gap: number } | null = null;
    for (const other of inks) {
      if (other.text || other.id === text.id) continue;
      const gap = Math.max(0, other.box.x - (text.box.x + text.box.w), text.box.x - (other.box.x + other.box.w), other.box.y - (text.box.y + text.box.h), text.box.y - (other.box.y + other.box.h));
      if (gap <= reach && (!best || gap < best.gap)) best = { id: other.id, gap };
    }
    if (best) u.join(text.id, best.id);
  }
  const out = new Map<string, string[]>();
  for (const el of graphic.elements) {
    const r = u.find(el.id);
    const list = out.get(r);
    if (list) list.push(el.id);
    else out.set(r, [el.id]);
  }
  return out;
}

function clusterBounds(members: Set<string>, samples: Sample[]): Rect | null {
  let b: Rect | null = null;
  for (const s of samples) for (const ink of s.inks) if (members.has(ink.id) && ink.importance !== 'ignore' && !ink.backdrop) b = union(b, ink.box);
  return b;
}

function boxGap(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const dy = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h));
  return Math.hypot(dx, dy);
}

/**
 * A text moved on its own must not drift away from the shape it most likely labels (the nearest
 * shape at its last visible moment). Moving toward it, or a text with no shape around, is fine.
 */
function labelMayMove(id: string, shiftPx: number, samples: Sample[]): boolean {
  let text: Ink | null = null;
  let shapes: Ink[] = [];
  for (const s of samples) {
    const found = s.inks.find((i) => i.id === id && i.text);
    if (!found) continue;
    text = found;
    shapes = s.inks.filter((i) => !i.text && i.part === 'body' && i.importance !== 'ignore' && !i.backdrop);
  }
  if (!text || !shapes.length) return true;
  const t = text;
  const nearest = shapes.reduce((best, sh) => (boxGap(t.box, sh.box) < boxGap(t.box, best.box) ? sh : best));
  const reach = (box: Rect) => {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const r = nearest.box;
    return Math.hypot(Math.max(0, r.x - cx, cx - (r.x + r.w)), Math.max(0, r.y - cy, cy - (r.y + r.h)));
  };
  return reach({ ...t.box, y: t.box.y + shiftPx }) <= reach(t.box) + 2;
}

function tryClusterMoves(state: State, frame: LayoutFrame, evaluate: Evaluate, ops: LayoutOp[]): State {
  let cur = state;
  const clusters = [...clustersOf(cur.graphic, cur.samples, Math.min(frame.width, frame.height)).values()];
  for (const list of clusters) {
    const members = new Set(list);
    for (let attempt = 0; attempt < 3; attempt++) {
      const hits = cur.collisions.filter((c) => c.kind === 'caption' && c.importance !== 'ignore' && members.has(c.elementId));
      if (!hits.length) break;
      let up = 0;
      let down = 0;
      for (const s of cur.samples) {
        if (!s.caption) continue;
        const rect = s.caption.rect;
        for (const ink of s.inks) {
          if (!members.has(ink.id) || ink.importance === 'ignore' || obstacleOverlap(ink, rect) <= 0) continue;
          if (rect.y + rect.h / 2 >= ink.box.y + ink.box.h / 2) up = Math.max(up, ink.box.y + ink.box.h - rect.y + 1);
          else down = Math.max(down, rect.y + rect.h - ink.box.y + 1);
        }
      }
      const bounds = clusterBounds(members, cur.samples);
      if (!bounds) break;
      const content = frame.areas.content;
      let shift = 0;
      if (up > 0) shift = -Math.min(up, Math.max(0, bounds.y - content.y));
      else if (down > 0) shift = Math.min(down, Math.max(0, content.y + content.h - (bounds.y + bounds.h)));
      if (Math.abs(shift) < 2) break;
      if (list.length === 1 && !labelMayMove(list[0]!, shift, cur.samples)) break;
      const roots = list.filter((id) => {
        const el = cur.graphic.elements.find((e) => e.id === id)!;
        return !el.parent && ownPosition(el);
      });
      if (!roots.length) break;
      const op: LayoutOp = { kind: 'translate', graphicId: cur.graphic.id, ids: roots, dx: 0, dy: round(shift / frame.height) };
      const next = evaluate(applyLayoutOps(cur.graphic, [op]));
      if (!better(next, cur)) break;
      ops.push(op);
      cur = next;
    }
  }
  return cur;
}

// ---------------------------------------------------------------------------------------------
// Rung 3: scale the whole graphic into the content rect

function scaleRoots(graphic: TimelineGraphic, frame: LayoutFrame): string[] {
  const hasKids = new Set(graphic.elements.map((e) => e.parent).filter(Boolean) as string[]);
  return graphic.elements
    .filter((el) => !el.parent)
    .filter((el) => hasKids.has(el.id) || !(Math.abs(el.w) >= 0.95 && Math.abs(el.h) >= 0.95))
    .map((el) => el.id);
}

function tryScale(state: State, frame: LayoutFrame, evaluate: Evaluate, ops: LayoutOp[]): State {
  const roots = scaleRoots(state.graphic, frame);
  const tree = descendantsOf(state.graphic.elements, new Set(roots));
  let bounds: Rect | null = null;
  let minScale = 0;
  for (const s of state.samples) {
    for (const ink of s.inks) {
      if (!tree.has(ink.id) || ink.importance === 'ignore' || ink.backdrop) continue;
      bounds = union(bounds, ink.box);
      // Never shrink text below the readable size; text already at or under it pins the scale at 1.
      if (ink.text) minScale = Math.max(minScale, Math.min(1, frame.minTextPx / Math.max(1e-6, ink.text.fontPx)));
    }
  }
  if (!bounds || bounds.w <= 0 || bounds.h <= 0) return state;
  const target = frame.areas.content;
  const s = Math.min(1, Math.max(Math.min(1, minScale), Math.min(target.w / bounds.w, target.h / bounds.h)));
  const w = bounds.w * s;
  const h = bounds.h * s;
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  const nx = w >= target.w ? target.x + target.w / 2 : Math.min(target.x + target.w - w / 2, Math.max(target.x + w / 2, cx));
  const ny = h >= target.h ? target.y + target.h / 2 : Math.min(target.y + target.h - h / 2, Math.max(target.y + h / 2, cy));
  if (s > 0.995 && Math.abs(nx - cx) < 2 && Math.abs(ny - cy) < 2) return state;
  const op: LayoutOp = {
    kind: 'scale',
    graphicId: state.graphic.id,
    ids: roots,
    s: round(s),
    ox: round(cx / frame.width),
    oy: round(cy / frame.height),
    tx: round((nx - cx) / frame.width),
    ty: round((ny - cy) / frame.height),
  };
  const next = evaluate(applyLayoutOps(state.graphic, [op]));
  if (!better(next, state)) return state;
  ops.push(op);
  return next;
}

// ---------------------------------------------------------------------------------------------
// Rung 4: reflow text

function tryReflow(state: State, frame: LayoutFrame, evaluate: Evaluate, ops: LayoutOp[]): State {
  let cur = state;
  const frameMin = Math.min(frame.width, frame.height);
  const ids = [...new Set(cur.collisions.filter((c) => (actionable(c) || c.kind === 'text-overlap') && c.importance === 'critical').flatMap((c) => [c.elementId, c.otherId ?? '']))];
  for (const id of ids) {
    const el = cur.graphic.elements.find((e) => e.id === id);
    if (!el || (el.type !== 'text' && el.type !== 'math') || !el.text?.trim()) continue;
    if (el.tracks.some((t) => t.prop === 'x' || t.prop === 'w')) continue;
    const parent = el.parent ? cur.graphic.elements.find((e) => e.id === el.parent) : null;
    const maxW = parent ? 1 : frame.areas.content.w / frame.width;
    const minX = parent ? 0 : frame.areas.content.x / frame.width;
    const style = textStyleOf(el, frame.preset, frameMin);
    // Box width in px only matters relative to the font, so measure in frame px for roots (an approximation for children).
    const pxPerW = parent ? frame.width * Math.abs(parent.w) : frame.width;
    const linesAt = (w: number, size: number) => layoutParagraph(el.text!, { ...style, sizePx: size }, Math.max(1, w * pxPerW)).lines.length;
    const baseLines = linesAt(el.w, style.sizePx);
    const center = el.x + el.w / 2;
    const candidates: { w: number; fontSize: number }[] = [];
    if (baseLines > 1) {
      for (const f of [1.25, 1.5, 2, 3]) {
        const w = Math.min(maxW, el.w * f);
        if (w > el.w + 1e-4 && linesAt(w, style.sizePx) < baseLines) candidates.push({ w, fontSize: el.fontSize });
        if (w >= maxW) break;
      }
    }
    const minFont = frame.minTextPx / frameMin;
    for (let f = 0.9; f >= 0.6; f -= 0.1) {
      const fontSize = el.fontSize * f;
      if (fontSize < minFont) break;
      candidates.push({ w: el.w, fontSize });
    }
    for (const c of candidates) {
      const x = Math.max(minX, Math.min(center - c.w / 2, minX + maxW - c.w));
      const op: LayoutOp = { kind: 'reflow', graphicId: cur.graphic.id, id, x: round(x), w: round(c.w), fontSize: round(c.fontSize) };
      const next = evaluate(applyLayoutOps(cur.graphic, [op]));
      if (better(next, cur)) {
        ops.push(op);
        cur = next;
        break;
      }
    }
  }
  return cur;
}

// ---------------------------------------------------------------------------------------------
// Driver

function needsGeometry(collisions: Collision[]): boolean {
  return collisions.some(actionable);
}

/** Unresolved = caption, platform and frame-edge collisions of important content, plus text on text. */
export function unresolvedOf(collisions: Collision[]): Collision[] {
  return collisions.filter((c) => c.importance !== 'ignore' && (c.kind === 'caption' || c.kind === 'platform' || c.kind === 'frame-edge' || c.kind === 'text-overlap'));
}

/**
 * Runs the correction ladder over every enabled graphic and returns the corrected timeline with
 * per-page caption anchors. Deterministic: the same timeline always gives the same result.
 */
export interface CorrectionOptions {
  /** Choose caption anchors (rung 1). Default true. */
  anchors?: boolean;
  /** Move, scale and reflow graphics (rungs 2-4). Default true. */
  geometry?: boolean;
}

export function correctLayout(timeline: Timeline, opts: CorrectionOptions = {}): CorrectionResult {
  const base = layoutFrame(timeline, timeline.captions.pages.map(() => 'bottom'));
  const graphics = timeline.graphics.filter((g) => g.enabled !== false);
  const locals = new Map(graphics.map((g) => [g.id, sampleFrames(g, base)]));
  const anchorsOn = opts.anchors !== false;
  // "Before" is the timeline as composed: every page at the bottom.
  const plain = evaluator(base, timeline, locals, false);
  const evaluate = evaluator(base, timeline, locals, anchorsOn);
  const before = graphics.flatMap((g) => plain(g).collisions);

  // Rung 1 (inside evaluate): anchors per page from the untouched geometry.
  const states = new Map<string, State>(graphics.map((g) => [g.id, evaluate(g)]));

  // Rungs 2-4 per graphic, only where something actionable is left.
  const ops: LayoutOp[] = [];
  for (const g of graphics) {
    let st = states.get(g.id)!;
    if (opts.geometry === false || !needsGeometry(st.collisions)) continue;
    st = tryClusterMoves(st, base, evaluate, ops);
    if (needsGeometry(st.collisions)) st = tryScale(st, base, evaluate, ops);
    if (needsGeometry(st.collisions) || st.collisions.some((c) => c.kind === 'text-overlap')) st = tryReflow(st, base, evaluate, ops);
    states.set(g.id, st);
  }

  // Final anchors over the whole timeline (hysteresis across scene boundaries), bottom preferred.
  const anchors = anchorsOn && base.captions ? chooseAnchors(base, [...states.values()].map((s) => s.samples)) : timeline.captions.pages.map(() => 'bottom' as CaptionAnchor);
  const frame = layoutFrame(timeline, anchors);
  for (const [id, st] of states) {
    const samples = withAnchors(st.samples, frame);
    const collisions = collisionsOf(st.graphic, samples, frame);
    states.set(id, { graphic: st.graphic, samples, collisions, score: score(collisions, samples) });
  }
  // A page shared by two scenes (older timelines) may end up with an anchor only one of them wanted:
  // give those graphics one more geometry pass with the final anchors fixed.
  if (opts.geometry !== false) {
    const fixed = evaluator(frame, timeline, locals, false);
    for (const g of graphics) {
      let st = states.get(g.id)!;
      if (!needsGeometry(st.collisions)) continue;
      st = tryClusterMoves(st, frame, fixed, ops);
      if (needsGeometry(st.collisions)) st = tryScale(st, frame, fixed, ops);
      states.set(g.id, st);
    }
  }
  const after = graphics.flatMap((g) => states.get(g.id)!.collisions);
  const corrected: Timeline = {
    ...timeline,
    graphics: timeline.graphics.map((g) => states.get(g.id)?.graphic ?? g),
    captions: base.captions
      ? {
          ...timeline.captions,
          pages: timeline.captions.pages.map((p, i) => ({
            ...p,
            layout: {
              anchor: anchors[i] ?? 'bottom',
              lines: Math.min(2, Math.max(1, p.layout?.lines ?? layoutCaptionPage(p, { width: base.width, height: base.height }, base.preset, base.plate).lines)),
            },
          })),
        }
      : timeline.captions,
  };
  const samples = new Map(graphics.map((g) => [g.id, states.get(g.id)!.samples]));
  return { timeline: corrected, ops, anchors, before, after, unresolved: unresolvedOf(after), samples, frame };
}
