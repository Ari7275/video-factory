/**
 * SVG path geometry shared by drawing and motion.
 *
 * Commands are parsed in the path's own viewBox (default 0 0 100 100) and then
 * mapped into the element's rendered box. Sampling uses arc length in that box,
 * so a marker and a stroke move along the same curve, including when the box
 * is not square. This is the SVG path model (absolute and relative commands);
 * it is not a third-party library.
 */

export type PathTravel = 'forward' | 'reverse' | 'pingpong' | 'repeat';

export interface PathPoint {
  x: number;
  y: number;
}

export interface PathSampleOptions {
  /** Rendered width of the viewBox. Defaults to the viewBox width. */
  width?: number;
  /** Rendered height of the viewBox. Defaults to the viewBox height. */
  height?: number;
  viewMinX?: number;
  viewMinY?: number;
  viewWidth?: number;
  viewHeight?: number;
  /** Subpath used for motion. Drawing uses every subpath. */
  subpath?: number;
  mode?: PathTravel;
}

interface Arc {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  phi: number;
  theta: number;
  delta: number;
}

type Seg =
  | { op: 'L'; x: number; y: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'Q'; x1: number; y1: number; x: number; y: number }
  | { op: 'A'; x: number; y: number; arc: Arc }
  | { op: 'Z' };

interface Subpath {
  start: PathPoint;
  segs: Seg[];
  closed: boolean;
}

export interface ParsedPath {
  subpaths: Subpath[];
}

export type PathParseResult = { ok: true; path: ParsedPath } | { ok: false; error: string };

const TOKEN = /[MmLlHhVvCcQqSsTtAaZz]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;

function num(tokens: string[], i: { n: number }, what: string): number {
  const t = tokens[i.n];
  if (t === undefined || /[A-Za-z]/.test(t)) throw new Error(`Missing ${what}`);
  i.n += 1;
  const v = Number(t);
  if (!Number.isFinite(v)) throw new Error(`Non-finite ${what}`);
  return v;
}

function hasNum(tokens: string[], i: number): boolean {
  const t = tokens[i];
  return t !== undefined && !/[A-Za-z]/.test(t);
}

/** Parses an SVG path. Relative, smooth and repeated arguments become absolute segments. */
export function parseSvgPath(d: string): PathParseResult {
  const tokens = d.match(TOKEN);
  if (!tokens?.length) return { ok: false, error: 'Path has no commands' };
  try {
    const subpaths: Subpath[] = [];
    let cx = 0;
    let cy = 0;
    let sx = 0;
    let sy = 0;
    let prev = '';
    let c2x = 0;
    let c2y = 0;
    let q1x = 0;
    let q1y = 0;
    const i = { n: 0 };
    const current = () => subpaths[subpaths.length - 1];
    const startSub = (x: number, y: number) => {
      sx = x;
      sy = y;
      cx = x;
      cy = y;
      subpaths.push({ start: { x, y }, segs: [], closed: false });
    };
    while (i.n < tokens.length) {
      let cmd = tokens[i.n];
      if (!cmd || !/[A-Za-z]/.test(cmd)) return { ok: false, error: 'Path has a number outside a command' };
      i.n += 1;
      const rel = cmd === cmd.toLowerCase();
      const op = cmd.toUpperCase();
      if (op === 'M') {
        const x = num(tokens, i, 'x') + (rel ? cx : 0);
        const y = num(tokens, i, 'y') + (rel ? cy : 0);
        startSub(x, y);
        prev = 'M';
        while (hasNum(tokens, i.n)) {
          const lx = num(tokens, i, 'x') + (rel ? cx : 0);
          const ly = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'L', x: lx, y: ly });
          cx = lx;
          cy = ly;
        }
        continue;
      }
      if (!current()) return { ok: false, error: 'Path does not start with a move' };
      const once = op === 'Z';
      do {
        if (op === 'Z') {
          current().segs.push({ op: 'Z' });
          current().closed = true;
          cx = sx;
          cy = sy;
          prev = 'Z';
          break;
        }
        if (op === 'L') {
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'L', x, y });
          cx = x;
          cy = y;
        } else if (op === 'H') {
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          current().segs.push({ op: 'L', x, y: cy });
          cx = x;
        } else if (op === 'V') {
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'L', x: cx, y });
          cy = y;
        } else if (op === 'C') {
          const x1 = num(tokens, i, 'x1') + (rel ? cx : 0);
          const y1 = num(tokens, i, 'y1') + (rel ? cy : 0);
          const x2 = num(tokens, i, 'x2') + (rel ? cx : 0);
          const y2 = num(tokens, i, 'y2') + (rel ? cy : 0);
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'C', x1, y1, x2, y2, x, y });
          c2x = x2;
          c2y = y2;
          cx = x;
          cy = y;
        } else if (op === 'S') {
          const x1 = prev === 'C' || prev === 'S' ? 2 * cx - c2x : cx;
          const y1 = prev === 'C' || prev === 'S' ? 2 * cy - c2y : cy;
          const x2 = num(tokens, i, 'x2') + (rel ? cx : 0);
          const y2 = num(tokens, i, 'y2') + (rel ? cy : 0);
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'C', x1, y1, x2, y2, x, y });
          c2x = x2;
          c2y = y2;
          cx = x;
          cy = y;
        } else if (op === 'Q') {
          const x1 = num(tokens, i, 'x1') + (rel ? cx : 0);
          const y1 = num(tokens, i, 'y1') + (rel ? cy : 0);
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'Q', x1, y1, x, y });
          q1x = x1;
          q1y = y1;
          cx = x;
          cy = y;
        } else if (op === 'T') {
          const x1 = prev === 'Q' || prev === 'T' ? 2 * cx - q1x : cx;
          const y1 = prev === 'Q' || prev === 'T' ? 2 * cy - q1y : cy;
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          current().segs.push({ op: 'Q', x1, y1, x, y });
          q1x = x1;
          q1y = y1;
          cx = x;
          cy = y;
        } else if (op === 'A') {
          const rx = Math.abs(num(tokens, i, 'rx'));
          const ry = Math.abs(num(tokens, i, 'ry'));
          const phi = num(tokens, i, 'rotation');
          const large = num(tokens, i, 'large-arc') !== 0;
          const sweep = num(tokens, i, 'sweep') !== 0;
          const x = num(tokens, i, 'x') + (rel ? cx : 0);
          const y = num(tokens, i, 'y') + (rel ? cy : 0);
          const arc = endpointArc(cx, cy, rx, ry, phi, large, sweep, x, y);
          current().segs.push({ op: 'A', x, y, arc });
          cx = x;
          cy = y;
        } else return { ok: false, error: `Unsupported path command ${cmd}` };
        prev = op;
        if (once) break;
      } while (hasNum(tokens, i.n));
    }
    if (!subpaths.length || subpaths.every((s) => !s.segs.length)) return { ok: false, error: 'Path has no segments' };
    return { ok: true, path: { subpaths } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid path' };
  }
}

/** SVG endpoint-to-center conversion. Degenerate arcs become a straight span. */
function endpointArc(x1: number, y1: number, rx: number, ry: number, phiDeg: number, large: boolean, sweep: boolean, x2: number, y2: number): Arc {
  if (rx < 1e-6 || ry < 1e-6 || (Math.hypot(x2 - x1, y2 - y1) < 1e-6)) {
    return { cx: x1, cy: y1, rx: 0, ry: 0, phi: 0, theta: 0, delta: 0 };
  }
  const phi = (phiDeg * Math.PI) / 180;
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = Math.cos(phi) * dx + Math.sin(phi) * dy;
  const y1p = -Math.sin(phi) * dx + Math.cos(phi) * dy;
  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const lam = (x1p * x1p) / rx2 + (y1p * y1p) / ry2;
  if (lam > 1) {
    const s = Math.sqrt(lam);
    rx *= s;
    ry *= s;
    rx2 = rx * rx;
    ry2 = ry * ry;
  }
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p);
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  let coef = den === 0 ? 0 : Math.sqrt(num / den);
  if (large === sweep) coef = -coef;
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * ((-ry * x1p) / rx);
  const cx = Math.cos(phi) * cxp - Math.sin(phi) * cyp + (x1 + x2) / 2;
  const cy = Math.sin(phi) * cxp + Math.cos(phi) * cyp + (y1 + y2) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    let ang = Math.acos(Math.min(1, Math.max(-1, dot / len)));
    if (ux * vy - uy * vx < 0) ang = -ang;
    return ang;
  };
  const theta = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  if (sweep && delta < 0) delta += Math.PI * 2;
  return { cx, cy, rx, ry, phi, theta, delta };
}

function arcPoint(arc: Arc, t: number): PathPoint {
  if (arc.rx < 1e-6 || arc.ry < 1e-6) return { x: arc.cx, y: arc.cy };
  const th = arc.theta + arc.delta * t;
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  return {
    x: arc.cx + arc.rx * cos * Math.cos(arc.phi) - arc.ry * sin * Math.sin(arc.phi),
    y: arc.cy + arc.rx * cos * Math.sin(arc.phi) + arc.ry * sin * Math.cos(arc.phi),
  };
}

type Mapper = (p: PathPoint) => PathPoint;

/**
 * Distance from `p` to the chord segment a-b (not the infinite line), so a control
 * point that is collinear but beyond an endpoint (an overshooting curve) is not flat.
 */
function lineDistance(p: PathPoint, a: PathPoint, b: PathPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-18) return Math.hypot(p.x - a.x, p.y - a.y);
  const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

const MAX_DEPTH = 12;

/**
 * Adaptive de Casteljau subdivision. A piece is flat when every control point lies
 * within `tol` of its chord. Testing the control polygon (not only the midpoint)
 * keeps symmetric S-curves, whose midpoint sits on the chord, from collapsing.
 */
function flattenCubic(p0: PathPoint, p1: PathPoint, p2: PathPoint, p3: PathPoint, tol: number, depth: number, out: PathPoint[]): void {
  if (depth >= MAX_DEPTH || Math.max(lineDistance(p1, p0, p3), lineDistance(p2, p0, p3)) <= tol) {
    out.push(p3);
    return;
  }
  const mid = (a: PathPoint, b: PathPoint) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const p01 = mid(p0, p1);
  const p12 = mid(p1, p2);
  const p23 = mid(p2, p3);
  const a = mid(p01, p12);
  const b = mid(p12, p23);
  const m = mid(a, b);
  flattenCubic(p0, p01, a, m, tol, depth + 1, out);
  flattenCubic(m, b, p23, p3, tol, depth + 1, out);
}

function flattenQuad(p0: PathPoint, p1: PathPoint, p2: PathPoint, tol: number, depth: number, out: PathPoint[]): void {
  if (depth >= MAX_DEPTH || lineDistance(p1, p0, p2) <= tol) {
    out.push(p2);
    return;
  }
  const p01 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const p12 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const m = { x: (p01.x + p12.x) / 2, y: (p01.y + p12.y) / 2 };
  flattenQuad(p0, p01, m, tol, depth + 1, out);
  flattenQuad(m, p12, p2, tol, depth + 1, out);
}

/**
 * Flattens one segment into output (rendered) space. `map` is the affine viewBox to
 * box mapping, so Béziers are mapped before subdivision and `tol` is in output units.
 */
function flattenSeg(from: PathPoint, seg: Seg, tol: number, map: Mapper, scale: { x: number; y: number }): PathPoint[] {
  if (seg.op === 'Z') return [];
  if (seg.op === 'L') return [map(seg)];
  const out: PathPoint[] = [];
  if (seg.op === 'C') {
    flattenCubic(map(from), map({ x: seg.x1, y: seg.y1 }), map({ x: seg.x2, y: seg.y2 }), map(seg), tol, 0, out);
  } else if (seg.op === 'Q') {
    flattenQuad(map(from), map({ x: seg.x1, y: seg.y1 }), map(seg), tol, 0, out);
  } else {
    const r = Math.max(seg.arc.rx * Math.abs(scale.x), seg.arc.ry * Math.abs(scale.y), seg.arc.rx * Math.abs(scale.y), seg.arc.ry * Math.abs(scale.x));
    // Step angle whose sagitta stays under the tolerance.
    const stepAngle = r > tol ? 2 * Math.acos(Math.max(-1, 1 - tol / r)) : Math.PI / 4;
    const steps = Math.max(8, Math.min(720, Math.ceil(Math.abs(seg.arc.delta) / Math.max(1e-3, stepAngle))));
    for (let s = 1; s <= steps; s++) out.push(map(arcPoint(seg.arc, s / steps)));
  }
  return out;
}

export interface MeasuredSubpath {
  points: PathPoint[];
  length: number;
  closed: boolean;
}

export interface MeasuredPath {
  subpaths: MeasuredSubpath[];
  /** Length of the subpath selected for motion, in rendered pixels. */
  length: number;
  subpath: number;
}

function mapPoint(p: PathPoint, opts: Required<Pick<PathSampleOptions, 'width' | 'height' | 'viewMinX' | 'viewMinY' | 'viewWidth' | 'viewHeight'>>): PathPoint {
  return {
    x: ((p.x - opts.viewMinX) / opts.viewWidth) * opts.width,
    y: ((p.y - opts.viewMinY) / opts.viewHeight) * opts.height,
  };
}

/** Flattens a path into rendered pixels. `width` and `height` are the element box. */
export function measurePath(d: string, options: PathSampleOptions = {}): { ok: true; measured: MeasuredPath } | { ok: false; error: string } {
  const parsed = parseSvgPath(d);
  if (!parsed.ok) return parsed;
  const viewWidth = options.viewWidth ?? 100;
  const viewHeight = options.viewHeight ?? 100;
  const box = {
    width: options.width ?? viewWidth,
    height: options.height ?? viewHeight,
    viewMinX: options.viewMinX ?? 0,
    viewMinY: options.viewMinY ?? 0,
    viewWidth,
    viewHeight,
  };
  if (!(box.width > 0) || !(box.height > 0) || !(box.viewWidth > 0) || !(box.viewHeight > 0)) {
    return { ok: false, error: 'Path box is degenerate' };
  }
  const sx = box.width / box.viewWidth;
  const sy = box.height / box.viewHeight;
  // Tolerance in rendered units: a quarter pixel for real boxes, bounded so tiny
  // measurement boxes (e.g. the 100x100 default) still get a sensible density.
  const tol = Math.min(0.25, Math.max(0.02, Math.min(box.width, box.height) * 0.0035));
  const map: Mapper = (p) => mapPoint(p, box);
  const subpaths: MeasuredSubpath[] = parsed.path.subpaths.map((sub) => {
    const points: PathPoint[] = [mapPoint(sub.start, box)];
    let cursor = sub.start;
    for (const seg of sub.segs) {
      if (seg.op === 'Z') {
        points.push(mapPoint(sub.start, box));
        cursor = sub.start;
        continue;
      }
      for (const p of flattenSeg(cursor, seg, tol, map, { x: sx, y: sy })) points.push(p);
      cursor = { x: seg.x, y: seg.y };
    }
    let length = 0;
    for (let k = 1; k < points.length; k++) length += Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y);
    return { points, length, closed: sub.closed };
  });
  const subpath = Math.max(0, Math.min(subpaths.length - 1, options.subpath ?? 0));
  return { ok: true, measured: { subpaths, length: subpaths[subpath]?.length ?? 0, subpath } };
}

export function travelU(u: number, mode: PathTravel = 'forward'): number {
  if (!Number.isFinite(u)) return 0;
  if (mode === 'reverse') return 1 - Math.min(1, Math.max(0, u));
  if (mode === 'repeat') {
    const f = u % 1;
    return f < 0 ? f + 1 : f;
  }
  if (mode === 'pingpong') {
    const m = ((u % 2) + 2) % 2;
    return m <= 1 ? m : 2 - m;
  }
  return Math.min(1, Math.max(0, u));
}

export function pointAlong(measured: MeasuredPath, u: number, mode: PathTravel = 'forward'): PathPoint {
  const sub = measured.subpaths[measured.subpath];
  if (!sub || sub.points.length === 0) return { x: 0, y: 0 };
  if (sub.points.length === 1 || sub.length <= 1e-6) return sub.points[0];
  const target = travelU(u, mode) * sub.length;
  let acc = 0;
  for (let k = 1; k < sub.points.length; k++) {
    const a = sub.points[k - 1];
    const b = sub.points[k];
    const step = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + step >= target || k === sub.points.length - 1) {
      const f = step <= 1e-6 ? 0 : (target - acc) / step;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    acc += step;
  }
  return sub.points[sub.points.length - 1];
}

/** Point in rendered pixels at fraction `u` of the selected subpath. */
export function pointOnPath(d: string, u: number, options: PathSampleOptions = {}): PathPoint | null {
  const measured = measurePath(d, options);
  if (!measured.ok) return null;
  return pointAlong(measured.measured, u, options.mode ?? 'forward');
}

/** User-unit length (viewBox space) of every subpath. Used for stroke reveal. */
export function pathUserLength(d: string): number | null {
  const measured = measurePath(d, { width: 100, height: 100 });
  if (!measured.ok) return null;
  return measured.measured.subpaths.reduce((sum, s) => sum + s.length, 0);
}

export interface FitBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Largest box of `aspect` (width / height) centered inside `w` by `h`. */
export function fitAspectBox(w: number, h: number, aspect: number): FitBox {
  const W = Math.max(0, w);
  const H = Math.max(0, h);
  if (!(aspect > 0) || !Number.isFinite(aspect) || W === 0 || H === 0) return { x: 0, y: 0, w: W, h: H };
  const fw = Math.min(W, H * aspect);
  const fh = fw / aspect;
  return { x: (W - fw) / 2, y: (H - fh) / 2, w: fw, h: fh };
}

/**
 * Authored fractions this close (relative) mean "the same size": a circle, not a stretched pill.
 * Planners write circles as near-equal fractions even in portrait (0.36/0.38, 0.29/0.34, 0.46/0.50
 * were all meant as round cross-sections), so the band is 15% of the larger fraction. Callers pass
 * the resting (final) size so the decision never flips during an animation.
 */
export const CIRCLE_TOLERANCE = 0.15;

/**
 * Intrinsic aspect the renderer should honor for a shape, or null to fill the box.
 * An explicit numeric `aspect` wins. Otherwise an ellipse or ring authored with equal
 * width and height fractions is a circle, even when the frame is not square.
 */
export function shapeAspect(type: string, fracW: number, fracH: number, aspect?: number | null): number | null {
  // Same clamp as the layout solver (spatial.ts), so the two never fit to different boxes.
  if (typeof aspect === 'number' && Number.isFinite(aspect) && aspect > 0) return Math.min(20, Math.max(0.05, aspect));
  if (type !== 'ellipse' && type !== 'ring') return null;
  const a = Math.abs(fracW);
  const b = Math.abs(fracH);
  const big = Math.max(a, b);
  if (!(big > 0)) return null;
  return Math.abs(a - b) <= big * CIRCLE_TOLERANCE ? 1 : null;
}
