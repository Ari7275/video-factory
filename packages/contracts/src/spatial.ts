/**
 * Spatial relationships for declarative graphics.
 *
 * Coordinates:
 * - `x`, `y`, `w`, `h` are fractions of the parent box. The root parent is the frame.
 * - `x`, `y` is the top-left before rotation and scale. Scale and rotation happen
 *   around the box center, then the parent transform is applied.
 * - A path uses a 0..100 viewBox stretched onto the element box (not the parent).
 *   Motion that follows that element uses the same stretched length.
 * - Anchors are normalized 0..1 inside the element, before rotation. Names:
 *   center, n, s, e, w, ne, nw, se, sw, plus `u,v` and object anchors.
 * - `link` is a compact relationship, resolved here. Invalid links are not drawn.
 *
 * Link grammar. Missing anchors and offsets use a default instead of failing:
 * - `attach <target> [anchor] [dx dy] [selfAnchor]`
 * - `label <target> [anchor] [dx dy] [selfAnchor]`
 * - `connect <from> [anchor] <to> [anchor]`, or `connect from.anchor to.anchor`
 * - `follow <target> <forward|reverse|pingpong|repeat> [spread]`
 *
 * dx and dy are fractions of the parent box, in the parent's local axes.
 */

import { cameraMatrix, choreoContext, evaluateChoreo, hasChoreo, DEFAULT_SCENE_SEC, type CameraState, type ChoreoState } from './choreography';
import { sampleTrack, type GraphicElement, type GraphicTrackProp } from './graphics';
import { objectAnchors, objectAspect } from './objects';
import { measurePath, pointAlong, shapeAspect, type PathTravel } from './path-geometry';

export type Link =
  | { kind: 'attach' | 'label'; target: string; anchor: string; dx: number; dy: number; selfAnchor: string }
  | { kind: 'connect'; from: string; fromAnchor: string; to: string; toAnchor: string }
  | { kind: 'follow'; target: string; mode: PathTravel; spread: boolean };

const ANCHORS: Record<string, [number, number]> = {
  center: [0.5, 0.5],
  c: [0.5, 0.5],
  n: [0.5, 0],
  s: [0.5, 1],
  e: [1, 0.5],
  w: [0, 0.5],
  ne: [1, 0],
  nw: [0, 0],
  se: [1, 1],
  sw: [0, 1],
  top: [0.5, 0],
  bottom: [0.5, 1],
  left: [0, 0.5],
  right: [1, 0.5],
};

const MODES = new Set(['forward', 'reverse', 'pingpong', 'repeat']);

function namedAnchor(token: string): { id: string; anchor: string | null } {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return { id: token, anchor: null };
  const anchor = token.slice(dot + 1);
  if (ANCHORS[anchor] || /^-?\d*\.?\d+,-?\d*\.?\d+$/.test(anchor)) return { id: token.slice(0, dot), anchor };
  return { id: token, anchor: null };
}

function isNum(token: string | undefined): token is string {
  return !!token && Number.isFinite(Number(token));
}

export function parseLink(raw: string | null | undefined): { ok: true; link: Link } | { ok: false; error: string } | { ok: true; link: null } {
  if (!raw?.trim()) return { ok: true, link: null };
  const p = raw.trim().split(/\s+/);
  const kind = p[0];
  if (kind === 'attach' || kind === 'label') {
    if (!p[1]) return { ok: false, error: `${kind} needs a target` };
    const named = namedAnchor(p[1]);
    let anchor = named.anchor ?? (kind === 'label' ? 'n' : 'center');
    let index = 2;
    if (p[index] && !isNum(p[index])) {
      anchor = p[index];
      index += 1;
    }
    const dx = isNum(p[index]) ? Number(p[index]) : 0;
    const dy = isNum(p[index + 1]) ? Number(p[index + 1]) : kind === 'label' ? -0.03 : 0;
    const self = p[index + 2] && !isNum(p[index + 2]) ? p[index + 2] : kind === 'label' ? 's' : 'center';
    return { ok: true, link: { kind, target: named.id, anchor, dx, dy, selfAnchor: self } };
  }
  if (kind === 'connect') {
    if (!p[1] || !p[2]) return { ok: false, error: 'connect needs two objects' };
    const from = namedAnchor(p[1]);
    if (p.length >= 5 && !isNum(p[2]) && !isNum(p[4])) {
      return { ok: true, link: { kind: 'connect', from: from.id, fromAnchor: from.anchor ?? p[2], to: namedAnchor(p[3]).id, toAnchor: namedAnchor(p[3]).anchor ?? p[4] } };
    }
    const to = namedAnchor(p[2]);
    return { ok: true, link: { kind: 'connect', from: from.id, fromAnchor: from.anchor ?? 'center', to: to.id, toAnchor: to.anchor ?? 'center' } };
  }
  if (kind === 'follow') {
    if (!p[1]) return { ok: false, error: 'follow needs a target' };
    const mode = (p[2] && MODES.has(p[2]) ? p[2] : 'forward') as PathTravel;
    const spread = p.includes('spread');
    return { ok: true, link: { kind: 'follow', target: p[1], mode, spread } };
  }
  return { ok: false, error: `Unsupported relationship ${kind}` };
}

export function anchorPoint(el: Pick<GraphicElement, 'anchors' | 'asset'>, name: string): { x: number; y: number } | null {
  const custom = `${name}=`;
  const fromList = (el.anchors ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(custom));
  if (fromList) {
    const [x, y] = fromList.slice(custom.length).split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  const named = objectAnchors(el.asset)[name] ?? ANCHORS[name];
  if (named) return { x: named[0], y: named[1] };
  const pair = /^(-?\d*\.?\d+),(-?\d*\.?\d+)$/.exec(name);
  if (!pair) return null;
  const x = Number(pair[1]);
  const y = Number(pair[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

interface Mat {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const ID: Mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function mul(m: Mat, n: Mat): Mat {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

function apply(m: Mat, x: number, y: number) {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

function inv(m: Mat): Mat | null {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-8) return null;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

function translate(x: number, y: number): Mat {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

function around(cx: number, cy: number, inner: Mat): Mat {
  return mul(translate(cx, cy), mul(inner, translate(-cx, -cy)));
}

export interface ResolvedNode {
  id: string;
  valid: boolean;
  reason: string | null;
  /** Top-left in the parent content box, pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Directed delta for lines and arrows, parent pixels. */
  dx: number;
  dy: number;
  rotation: number;
  scale: number;
  opacity: number;
  draw: number;
  /**
   * Axis-aligned bounds in frame pixels. With `opts.camera` these are on-screen bounds (camera and parallax
   * applied) and a wipe clips them to the revealed part.
   */
  frame: { x: number; y: number; w: number; h: number };
  /** World-space anchor positions (before the camera). */
  anchors: Record<string, { x: number; y: number }>;
  /** Choreography glow (0..1). Present only for elements with choreography. */
  glow?: number;
  /** Choreography clip or text reveal. Present only for elements with choreography. */
  reveal?: number;
  revealMode?: ChoreoState['revealMode'];
  /**
   * Choreography per-axis scale (unfold, bounce squash), applied around the box center after `scale`.
   * Present only for elements with choreography. Renderers must multiply it in, or the motion is lost.
   */
  sx?: number;
  sy?: number;
  /** Effective depth (own, else inherited from the parent). Present only when some depth is set. */
  depth?: number;
}

export interface ResolveOptions {
  /** Scene length in seconds, for choreography timing. Defaults to 8. */
  sceneSec?: number;
  /** World camera. When given, `frame` bounds are screen positions including parallax by depth. */
  camera?: CameraState;
}

/** Largest box of `aspect` (w/h) inside w x h, centered. */
export function fitAspect(x: number, y: number, w: number, h: number, aspect: number): { x: number; y: number; w: number; h: number } {
  if (!(aspect > 0) || !(w > 0) || !(h > 0)) return { x, y, w, h };
  if (w / h > aspect) {
    const fw = h * aspect;
    return { x: x + (w - fw) / 2, y, w: fw, h };
  }
  const fh = w / aspect;
  return { x, y: y + (h - fh) / 2, w, h: fh };
}

/** The size an element settles at: the latest key of its `w`/`h` track, else the static value. */
export function restingFraction(el: Pick<GraphicElement, 'w' | 'h' | 'tracks'>, prop: 'w' | 'h'): number {
  let best: { t: number; v: number } | null = null;
  for (const tr of el.tracks) {
    if (tr.prop !== prop) continue;
    for (const k of tr.keys) if (!best || k.t >= best.t) best = k;
  }
  return best ? best.v : el[prop];
}

/**
 * Intrinsic width/height the element's drawing keeps, or null to fill its box. An explicit `aspect`
 * wins; a known procedural object uses its drawing's aspect; an ellipse or ring authored with
 * near-equal fractions is a circle. Decided from the resting size, so it never flips mid-animation.
 * The renderer and the resolver must use this same rule, so anchors sit on the drawn shape.
 */
export function intrinsicAspect(el: Pick<GraphicElement, 'type' | 'w' | 'h' | 'tracks' | 'aspect' | 'asset'>): number | null {
  if (el.type === 'line' || el.type === 'arrow') return null;
  const explicit = el.aspect != null && el.aspect > 0 ? el.aspect : el.type === 'object' ? objectAspect(el.asset) : null;
  return shapeAspect(el.type, restingFraction(el, 'w'), restingFraction(el, 'h'), explicit);
}

function track(el: GraphicElement, prop: GraphicTrackProp, t: number, fallback: number) {
  return sampleTrack(el.tracks, prop, t, fallback);
}

function dependencies(el: GraphicElement): string[] {
  const deps: string[] = [];
  if (el.parent) deps.push(el.parent);
  const parsed = parseLink(el.link);
  if (!parsed.ok || !parsed.link) return deps;
  if (parsed.link.kind === 'connect') deps.push(parsed.link.from, parsed.link.to);
  else deps.push(parsed.link.target);
  return deps;
}

function orderElements(elements: GraphicElement[]): { order: GraphicElement[]; invalid: Map<string, string> } {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const invalid = new Map<string, string>();
  const indeg = new Map<string, number>();
  const next = new Map<string, string[]>();
  for (const el of elements) {
    indeg.set(el.id, 0);
    next.set(el.id, []);
  }
  for (const el of elements) {
    const seen = new Set<string>();
    for (const dep of dependencies(el)) {
      if (dep === el.id) {
        invalid.set(el.id, 'Element refers to itself');
        continue;
      }
      if (!byId.has(dep)) {
        invalid.set(el.id, `Missing reference ${dep}`);
        continue;
      }
      if (seen.has(dep)) continue;
      seen.add(dep);
      indeg.set(el.id, (indeg.get(el.id) ?? 0) + 1);
      next.get(dep)!.push(el.id);
    }
  }
  const queue = elements.filter((e) => (indeg.get(e.id) ?? 0) === 0 && !invalid.has(e.id)).map((e) => e.id);
  const order: GraphicElement[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    const el = byId.get(id);
    if (el) order.push(el);
    for (const child of next.get(id) ?? []) {
      const left = (indeg.get(child) ?? 1) - 1;
      indeg.set(child, left);
      if (left === 0) queue.push(child);
    }
  }
  for (const el of elements) {
    if (!order.includes(el) && !invalid.has(el.id)) invalid.set(el.id, 'Circular relationship');
  }
  return { order, invalid };
}

function finite(n: number) {
  return Number.isFinite(n);
}

function boundsOf(m: Mat, w: number, h: number) {
  const corners = [apply(m, 0, 0), apply(m, w, 0), apply(m, 0, h), apply(m, w, h)];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

/**
 * Resolves every element at animation time `t` (0..1) in a frame of `width` by `height` pixels.
 * Invalid relationships stay in the result with `valid: false` and are not given a fallback position.
 */
export function resolveElements(elements: GraphicElement[], t: number, width: number, height: number, opts?: ResolveOptions): Map<string, ResolvedNode> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const sceneSec = opts?.sceneSec && opts.sceneSec > 0 ? opts.sceneSec : DEFAULT_SCENE_SEC;
  const choreoCtx = elements.some(hasChoreo) ? choreoContext(elements) : null;
  const anyDepth = elements.some((e) => e.depth !== undefined);
  const depthOf = new Map<string, number>();
  const { order, invalid } = orderElements(elements);
  const out = new Map<string, ResolvedNode>();
  const matrix = new Map<string, Mat>();
  const blank = (el: GraphicElement, reason: string): ResolvedNode => ({
    id: el.id,
    valid: false,
    reason,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    dx: 0,
    dy: 0,
    rotation: 0,
    scale: 1,
    opacity: 0,
    draw: 0,
    frame: { x: 0, y: 0, w: 0, h: 0 },
    anchors: {},
  });

  const fail = (el: GraphicElement, reason: string) => {
    out.set(el.id, blank(el, reason));
  };

  for (const el of order) {
    if (invalid.has(el.id)) {
      fail(el, invalid.get(el.id)!);
      continue;
    }
    const parent = el.parent ? out.get(el.parent) : undefined;
    if (el.parent && (!parent || !parent.valid)) {
      fail(el, parent?.reason ?? 'Missing parent');
      continue;
    }
    const parentW = parent ? parent.w : width;
    const parentH = parent ? parent.h : height;
    const parentM = el.parent ? matrix.get(el.parent) ?? ID : ID;
    if (!(parentW > 0) || !(parentH > 0)) {
      fail(el, 'Parent has no area');
      continue;
    }
    const directed = el.type === 'line' || el.type === 'arrow';
    let x = track(el, 'x', t, el.x) * parentW;
    let y = track(el, 'y', t, el.y) * parentH;
    let w = track(el, 'w', t, el.w) * parentW;
    let h = track(el, 'h', t, el.h) * parentH;
    if (!directed) {
      w = Math.max(0, w);
      h = Math.max(0, h);
    }
    let rotation = track(el, 'rotation', t, el.rotation);
    let scale = track(el, 'scale', t, 1);
    let opacity = Math.min(1, Math.max(0, track(el, 'opacity', t, el.opacity)));
    let draw = track(el, 'draw', t, 1);
    const intrinsic = directed ? null : intrinsicAspect(el);
    if (intrinsic !== null && w > 0 && h > 0) {
      ({ x, y, w, h } = fitAspect(x, y, w, h, intrinsic));
    }
    const parsed = parseLink(el.link);
    if (!parsed.ok) {
      fail(el, parsed.error);
      continue;
    }
    const legacyAlong = !parsed.link && el.path && el.tracks.some((tr) => tr.prop === 'along');
    if (legacyAlong && el.path) {
      const u = track(el, 'along', t, 0);
      const measured = measurePath(el.path, { width: parentW, height: parentH, mode: el.alongMode ?? 'forward' });
      if (!measured.ok) {
        fail(el, measured.error);
        continue;
      }
      const pt = pointAlong(measured.measured, u, el.alongMode ?? 'forward');
      x = pt.x;
      y = pt.y;
    }
    if (parsed.link?.kind === 'follow' && parsed.link.spread) {
      const target = out.get(parsed.link.target);
      const targetEl = byId.get(parsed.link.target);
      if (!target?.valid || !targetEl || targetEl.parent !== el.parent) {
        fail(el, 'Spread follower must share a valid parent with its path');
        continue;
      }
      x = target.x;
      y = target.y;
      w = Math.abs(target.w);
      h = Math.abs(target.h);
      rotation = 0;
      scale = 1;
    }
    const localMatrix = (sx = 1, sy = 1) => {
      const rs = mul(around(w / 2, h / 2, { a: Math.cos((rotation * Math.PI) / 180), b: Math.sin((rotation * Math.PI) / 180), c: -Math.sin((rotation * Math.PI) / 180), d: Math.cos((rotation * Math.PI) / 180), e: 0, f: 0 }), around(w / 2, h / 2, { a: scale * sx, b: 0, c: 0, d: scale * sy, e: 0, f: 0 }));
      return { rs, world: mul(parentM, mul(translate(x, y), rs)) };
    };
    if (parsed.link && parsed.link.kind !== 'connect' && !(parsed.link.kind === 'follow' && parsed.link.spread)) {
      const target = out.get(parsed.link.target);
      const targetEl = byId.get(parsed.link.target);
      if (!target?.valid || !targetEl) {
        fail(el, 'Missing relationship target');
        continue;
      }
      const parentInv = inv(parentM);
      if (!parentInv) {
        fail(el, 'Parent transform cannot be inverted');
        continue;
      }
      let world: { x: number; y: number } | undefined;
      if (parsed.link.kind === 'follow') {
        if (!targetEl.path) {
          fail(el, 'Follow target has no path');
          continue;
        }
        const u = track(el, 'along', t, 0);
        const measured = measurePath(targetEl.path, { width: Math.abs(target.w), height: Math.abs(target.h), mode: parsed.link.mode });
        if (!measured.ok) {
          fail(el, measured.error);
          continue;
        }
        const local = pointAlong(measured.measured, u, parsed.link.mode);
        const targetM = matrix.get(targetEl.id) ?? ID;
        world = apply(targetM, local.x, local.y);
      } else {
        world = target.anchors[parsed.link.anchor];
      }
      if (!world) {
        fail(el, `Unknown anchor ${parsed.link.kind === 'follow' ? 'center' : parsed.link.anchor}`);
        continue;
      }
      const desired = apply(parentInv, world.x, world.y);
      if (parsed.link.kind !== 'follow') {
        desired.x += parsed.link.dx * parentW;
        desired.y += parsed.link.dy * parentH;
      }
      const selfName = parsed.link.kind === 'follow' ? 'center' : parsed.link.selfAnchor;
      const self = anchorPoint(el, selfName);
      if (!self) {
        fail(el, `Unknown anchor ${selfName}`);
        continue;
      }
      const rs = mul(
        around(w / 2, h / 2, { a: Math.cos((rotation * Math.PI) / 180), b: Math.sin((rotation * Math.PI) / 180), c: -Math.sin((rotation * Math.PI) / 180), d: Math.cos((rotation * Math.PI) / 180), e: 0, f: 0 }),
        around(w / 2, h / 2, { a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }),
      );
      const placed = apply(rs, self.x * w, self.y * h);
      x = desired.x - placed.x;
      y = desired.y - placed.y;
    }
    if (parsed.link?.kind === 'connect') {
      const a = out.get(parsed.link.from);
      const b = out.get(parsed.link.to);
      if (!a?.valid || !b?.valid) {
        fail(el, 'Connector is missing an endpoint');
        continue;
      }
      const parentInv = inv(parentM);
      const aw = a.anchors[parsed.link.fromAnchor];
      const bw = b.anchors[parsed.link.toAnchor];
      if (!parentInv || !aw || !bw) {
        fail(el, !aw || !bw ? 'Connector anchor does not exist' : 'Parent transform cannot be inverted');
        continue;
      }
      const start = apply(parentInv, aw.x, aw.y);
      const end = apply(parentInv, bw.x, bw.y);
      x = start.x;
      y = start.y;
      w = end.x - start.x;
      h = end.y - start.y;
      rotation = 0;
      scale = 1;
    }
    const ctx = choreoCtx?.get(el.id);
    const choreo = el.choreo || ctx?.inheritedEnter || ctx?.staggerGroup ? evaluateChoreo(el, t * sceneSec, sceneSec, ctx) : null;
    let sx = 1;
    let sy = 1;
    if (choreo) {
      opacity *= choreo.opacity;
      draw *= choreo.draw;
      if (parsed.link?.kind === 'connect') {
        x += choreo.dx * Math.abs(w);
        y += choreo.dy * Math.abs(h);
      } else {
        x += choreo.dx * w;
        y += choreo.dy * h;
        scale *= choreo.scale;
        rotation += choreo.rot;
        sx = choreo.sx;
        sy = choreo.sy;
      }
    }
    if (![x, y, w, h, rotation, scale, opacity, draw, sx, sy].every(finite)) {
      fail(el, 'Non-finite geometry');
      continue;
    }
    const { world } = localMatrix(sx, sy);
    const sizeW = Math.abs(w);
    const sizeH = Math.abs(h);
    const depth = el.depth !== undefined && Number.isFinite(el.depth) ? Math.min(1, Math.max(-1, el.depth)) : el.parent ? depthOf.get(el.parent) : undefined;
    if (depth !== undefined) depthOf.set(el.id, depth);
    // Visible part of the box: a wipe clips it. The camera maps world pixels to the screen.
    let clip = { x: 0, y: 0, w: sizeW, h: sizeH };
    if (choreo && choreo.reveal < 1 && (choreo.revealMode === 'l' || choreo.revealMode === 'r' || choreo.revealMode === 'u' || choreo.revealMode === 'd')) {
      const r = Math.max(0, choreo.reveal);
      const horizontal = choreo.revealMode === 'l' || choreo.revealMode === 'r';
      const cw = horizontal ? sizeW * r : sizeW;
      const ch = horizontal ? sizeH : sizeH * r;
      clip = { x: choreo.revealMode === 'l' ? sizeW - cw : 0, y: choreo.revealMode === 'u' ? sizeH - ch : 0, w: cw, h: ch };
    }
    const screen = opts?.camera ? mul(cameraMatrix(opts.camera, width, height, depth ?? 0), world) : world;
    const frame = clip.x === 0 && clip.y === 0 && clip.w === sizeW && clip.h === sizeH ? boundsOf(screen, sizeW, sizeH) : boundsOf(mul(screen, translate(clip.x, clip.y)), clip.w, clip.h);
    const names = new Set<string>([...Object.keys(ANCHORS), ...Object.keys(objectAnchors(el.asset))]);
    for (const part of (el.anchors ?? '').split(';')) {
      const key = part.split('=')[0]?.trim();
      if (key) names.add(key);
    }
    const anchors: Record<string, { x: number; y: number }> = {};
    for (const name of names) {
      const uv = anchorPoint(el, name);
      if (!uv) continue;
      anchors[name] = apply(world, uv.x * sizeW, uv.y * sizeH);
    }
    if (parsed.link?.kind === 'connect') {
      const a = out.get(parsed.link.from)?.anchors[parsed.link.fromAnchor];
      const b = out.get(parsed.link.to)?.anchors[parsed.link.toAnchor];
      if (a) anchors.start = a;
      if (b) anchors.end = b;
    }
    matrix.set(el.id, world);
    out.set(el.id, {
      id: el.id,
      valid: true,
      reason: null,
      x,
      y,
      w,
      h,
      dx: w,
      dy: h,
      rotation,
      scale,
      opacity,
      draw,
      frame,
      anchors,
      ...(choreo ? { glow: choreo.glow, reveal: choreo.reveal, revealMode: choreo.revealMode, sx, sy } : {}),
      ...(anyDepth ? { depth: depth ?? 0 } : {}),
    });
  }
  for (const el of elements) {
    if (!out.has(el.id)) out.set(el.id, blank(el, invalid.get(el.id) ?? 'Unresolved element'));
  }
  return out;
}

export function anchorDistance(a: { x: number; y: number } | undefined, b: { x: number; y: number } | undefined): number {
  if (!a || !b) return Infinity;
  return Math.hypot(a.x - b.x, a.y - b.y);
}
