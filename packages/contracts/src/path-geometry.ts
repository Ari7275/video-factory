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

function cubic(p0: PathPoint, p1: PathPoint, p2: PathPoint, p3: PathPoint, t: number): PathPoint {
  const m = 1 - t;
  return {
    x: m ** 3 * p0.x + 3 * m ** 2 * t * p1.x + 3 * m * t ** 2 * p2.x + t ** 3 * p3.x,
    y: m ** 3 * p0.y + 3 * m ** 2 * t * p1.y + 3 * m * t ** 2 * p2.y + t ** 3 * p3.y,
  };
}

function quad(p0: PathPoint, p1: PathPoint, p2: PathPoint, t: number): PathPoint {
  const m = 1 - t;
  return {
    x: m ** 2 * p0.x + 2 * m * t * p1.x + t ** 2 * p2.x,
    y: m ** 2 * p0.y + 2 * m * t * p1.y + t ** 2 * p2.y,
  };
}

function flattenSeg(from: PathPoint, seg: Seg, tol: number): PathPoint[] {
  if (seg.op === 'Z') return [];
  if (seg.op === 'L') return [seg];
  const out: PathPoint[] = [];
  const rec = (a: PathPoint, b: PathPoint, depth: number, at: (t: number) => PathPoint, t0: number, t1: number) => {
    const mid = at((t0 + t1) / 2);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const dist = Math.abs(dy * mid.x - dx * mid.y + b.x * a.y - b.y * a.x) / len;
    if (dist <= tol || depth >= 8) {
      out.push(b);
      return;
    }
    const tm = (t0 + t1) / 2;
    rec(a, mid, depth + 1, at, t0, tm);
    rec(mid, b, depth + 1, at, tm, t1);
  };
  if (seg.op === 'C') {
    const end = { x: seg.x, y: seg.y };
    rec(from, end, 0, (t) => cubic(from, { x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }, end, t), 0, 1);
  } else if (seg.op === 'Q') {
    const end = { x: seg.x, y: seg.y };
    rec(from, end, 0, (t) => quad(from, { x: seg.x1, y: seg.y1 }, end, t), 0, 1);
  } else {
    const steps = Math.max(8, Math.ceil(Math.abs(seg.arc.delta) / (Math.PI / 12)));
    for (let s = 1; s <= steps; s++) out.push(arcPoint(seg.arc, s / steps));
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
  const tol = Math.max(0.15, Math.min(viewWidth, viewHeight) * 0.0035);
  const subpaths: MeasuredSubpath[] = parsed.path.subpaths.map((sub) => {
    const points: PathPoint[] = [mapPoint(sub.start, box)];
    let cursor = sub.start;
    for (const seg of sub.segs) {
      if (seg.op === 'Z') {
        points.push(mapPoint(sub.start, box));
        cursor = sub.start;
        continue;
      }
      for (const p of flattenSeg(cursor, seg, tol)) points.push(mapPoint(p, box));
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
