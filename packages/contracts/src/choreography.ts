/**
 * Declarative choreography, evaluated deterministically.
 *
 * Elements name motion presets (`enter`, `exit`, `emph`, `idle`) instead of hand-authoring curves.
 * The renderer, the collision checker and diagnostics all call the same functions here, so every
 * consumer sees identical motion. No randomness except hashes of stable ids and seeds.
 *
 * Time: preset `at` values are scene-normalized (0..1). Durations are seconds. Functions take the
 * scene length in seconds so the motion keeps its designed speed however long the scene is.
 */

import { graphicEase, type ChoreoCue, type Graphic, type GraphicElement, type GraphicEase } from './graphics';

export const MOTION_PRESETS = {
  enter: ['fade', 'rise', 'drop', 'pop', 'grow', 'draw', 'wipe', 'slideL', 'slideR', 'unfold', 'zoomIn', 'typewrite'],
  exit: ['fade', 'sink', 'shrink', 'slideL', 'slideR', 'zoomOut'],
  emph: ['pulse', 'shake', 'glow', 'nudge', 'bounce', 'flash'],
  idle: ['bob', 'float', 'sway', 'spin', 'breathe', 'twinkle', 'drift', 'pulse'],
} as const;
export type EnterPreset = (typeof MOTION_PRESETS.enter)[number];
export type ExitPreset = (typeof MOTION_PRESETS.exit)[number];
export type EmphPreset = (typeof MOTION_PRESETS.emph)[number];
export type IdlePreset = (typeof MOTION_PRESETS.idle)[number];
export type MotionSlot = keyof typeof MOTION_PRESETS;

/** Seconds. */
export const DEFAULT_DURATIONS: Record<MotionSlot, number> = { enter: 0.6, exit: 0.45, emph: 0.7, idle: 0 };
const PRESET_DURATIONS: Partial<Record<string, number>> = {
  'enter:pop': 0.55,
  'enter:grow': 0.65,
  'enter:draw': 0.9,
  'enter:wipe': 0.7,
  'enter:unfold': 0.7,
  'enter:zoomIn': 0.7,
  'exit:shrink': 0.5,
  'emph:shake': 0.6,
  'emph:flash': 0.5,
  'emph:bounce': 0.8,
};
/** Visuals land slightly before the word they illustrate (~3 frames at 30 fps). */
export const CUE_LEAD_SEC = 0.1;
/** Scene length assumed when a caller does not know it. */
export const DEFAULT_SCENE_SEC = 8;

/** Normalizes a preset name for a slot. Unknown names fall back to a safe default (null for idle). */
export function normalizePreset(slot: MotionSlot, name: string | null | undefined): string | null {
  const list = MOTION_PRESETS[slot] as readonly string[];
  const raw = (name ?? '').trim();
  if (!raw) return slot === 'idle' ? null : slot === 'emph' ? 'pulse' : 'fade';
  const exact = list.find((p) => p === raw) ?? list.find((p) => p.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  return slot === 'idle' ? null : slot === 'emph' ? 'pulse' : 'fade';
}

// ---------------------------------------------------------------------------------------------
// Easing

/** CSS-style cubic-bezier(x1, y1, x2, y2) evaluator. Solves x(s) = u by Newton, then bisection. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (u: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (s: number) => ((ax * s + bx) * s + cx) * s;
  const sy = (s: number) => ((ay * s + by) * s + cy) * s;
  const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  return (u: number) => {
    if (!(u > 0)) return 0;
    if (u >= 1) return 1;
    let s = u;
    for (let i = 0; i < 8; i++) {
      const err = sx(s) - u;
      if (Math.abs(err) < 1e-6) return sy(s);
      const d = dx(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0;
    let hi = 1;
    s = u;
    for (let i = 0; i < 40; i++) {
      const v = sx(s);
      if (Math.abs(v - u) < 1e-7) break;
      if (v < u) lo = s;
      else hi = s;
      s = (lo + hi) / 2;
    }
    return sy(s);
  };
}

export const EASINGS = {
  standard: cubicBezier(0.4, 0, 0.2, 1),
  decelerate: cubicBezier(0, 0, 0.2, 1),
  accelerate: cubicBezier(0.4, 0, 1, 1),
  /** Overshoots ~10% then settles. */
  backOut: cubicBezier(0.34, 1.56, 0.64, 1),
  expoOut: cubicBezier(0.16, 1, 0.3, 1),
  exitIn: cubicBezier(0.7, 0, 0.84, 0),
  move: cubicBezier(0.65, 0, 0.35, 1),
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => clamp(v, 0, 1);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
/** Piece of a phase: progress of p inside [a, b], clamped. */
const seg = (p: number, a: number, b: number) => clamp01((p - a) / Math.max(1e-6, b - a));
/** Smooth 0 -> 1 -> 0 envelope. */
const bump = (p: number) => Math.sin(Math.PI * clamp01(p));

/** FNV-1a hash of a string, 32-bit unsigned. Stable across runs and platforms. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Phase in [0, 2π) derived from an id, so idle loops of neighbours never pulse in lockstep. */
export function phaseOf(id: string, salt = 0): number {
  return ((hashString(`${id}#${salt}`) % 10_000) / 10_000) * Math.PI * 2;
}

// ---------------------------------------------------------------------------------------------
// Element choreography

export interface ChoreoState {
  /** Offsets as fractions of the element's own box. */
  dx: number;
  dy: number;
  /** Uniform scale multiplier, around the box center. */
  scale: number;
  /** Extra per-axis scale (unfold, squash). 1 = none. */
  sx: number;
  sy: number;
  /** Degrees added to the rotation. */
  rot: number;
  /** Multiplies the element opacity. */
  opacity: number;
  /** Multiplies the element `draw` (stroke reveal). */
  draw: number;
  /** 0..1 extra glow for emphasis. */
  glow: number;
  /** 0..1 clip reveal (wipe) or character reveal (typewrite). 1 = fully shown. */
  reveal: number;
  /**
   * What `reveal` clips: `r` shows the box from its left edge growing rightward, `l` from the right edge
   * growing leftward, `d` from the top growing down, `u` from the bottom growing up; `text` reveals that
   * fraction of the characters (typewriter); null when unused. Renderers may mirror `l`/`r` for RTL.
   */
  revealMode: 'l' | 'r' | 'u' | 'd' | 'text' | null;
}

export const IDENTITY_CHOREO: Readonly<ChoreoState> = Object.freeze({
  dx: 0,
  dy: 0,
  scale: 1,
  sx: 1,
  sy: 1,
  rot: 0,
  opacity: 1,
  draw: 1,
  glow: 0,
  reveal: 1,
  revealMode: null,
});

/** Inherited timing from a staggered group, computed by `choreoContext`. */
export interface ChoreoContext {
  /** Enter used when the element has none of its own (the group's preset). */
  inheritedEnter?: ChoreoCue | null;
  /** Seconds added to the enter start. */
  delay?: number;
  /** True for a group that staggers its children: the group itself does not animate in. */
  staggerGroup?: boolean;
}

export function hasChoreo(el: Pick<GraphicElement, 'choreo'>): boolean {
  const c = el.choreo;
  return !!c && !!(c.enter || c.exit || (c.emph && c.emph.length) || c.idle);
}

/**
 * Staggered groups: children without their own `enter` inherit the group's enter preset, each
 * starting `stagger` seconds after the previous sibling. Order follows the element array (authoring order).
 */
export function choreoContext(elements: GraphicElement[]): Map<string, ChoreoContext> {
  const out = new Map<string, ChoreoContext>();
  const byId = new Map(elements.map((e) => [e.id, e]));
  const index = new Map<string, number>();
  for (const el of elements) {
    if (!el.parent) continue;
    const parent = byId.get(el.parent);
    const enter = parent?.choreo?.enter;
    const stagger = enter?.stagger ?? 0;
    if (!parent || !enter || !(stagger > 0)) continue;
    const i = index.get(parent.id) ?? 0;
    index.set(parent.id, i + 1);
    out.set(parent.id, { ...(out.get(parent.id) ?? {}), staggerGroup: true });
    // Merge: a nested staggering group may already be marked by its own children (authoring order is free).
    out.set(el.id, { ...(out.get(el.id) ?? {}), inheritedEnter: el.choreo?.enter ? null : enter, delay: Math.min(6, i * Math.min(2, stagger)) });
  }
  return out;
}

function durationOf(slot: MotionSlot, preset: string, cue: ChoreoCue, el: Pick<GraphicElement, 'text'>): number {
  if (cue.dur != null && Number.isFinite(cue.dur) && cue.dur > 0) return clamp(cue.dur, 0.08, 8);
  if (slot === 'enter' && preset === 'typewrite') return clamp((el.text?.length ?? 12) * 0.035, 0.4, 2.5);
  return PRESET_DURATIONS[`${slot}:${preset}`] ?? DEFAULT_DURATIONS[slot];
}

function atSec(cue: ChoreoCue, sceneSec: number): number {
  const at = Number.isFinite(cue.at) ? clamp01(cue.at) : 0;
  return at * sceneSec;
}

/** Enter progress state for p in [0, 1]. Returns a partial state over identity. */
function enterState(preset: string, p: number, s: ChoreoState) {
  switch (preset) {
    case 'rise': {
      const e = EASINGS.decelerate(p);
      s.dy = 0.35 * (1 - e);
      s.opacity = EASINGS.standard(seg(p, 0, 0.6));
      return;
    }
    case 'drop': {
      const e = EASINGS.backOut(p);
      s.dy = -0.35 * (1 - e);
      s.opacity = EASINGS.standard(seg(p, 0, 0.45));
      return;
    }
    case 'pop': {
      // Anticipation dip (6%), overshoot to 1.08, settle to 1.
      let k: number;
      if (p < 0.12) k = lerp(0.6, 0.564, EASINGS.accelerate(seg(p, 0, 0.12)));
      else if (p < 0.62) k = lerp(0.564, 1.08, EASINGS.decelerate(seg(p, 0.12, 0.62)));
      else k = lerp(1.08, 1, EASINGS.standard(seg(p, 0.62, 1)));
      s.scale = k;
      s.opacity = EASINGS.standard(seg(p, 0.04, 0.34));
      return;
    }
    case 'grow': {
      s.scale = Math.max(0, EASINGS.backOut(p));
      s.opacity = EASINGS.standard(seg(p, 0, 0.18));
      return;
    }
    case 'draw': {
      s.draw = EASINGS.standard(p);
      s.opacity = EASINGS.standard(seg(p, 0, 0.12));
      return;
    }
    case 'wipe': {
      s.reveal = EASINGS.move(p);
      s.revealMode = 'r';
      return;
    }
    case 'slideL':
    case 'slideR': {
      const e = EASINGS.expoOut(p);
      s.dx = (preset === 'slideL' ? -0.6 : 0.6) * (1 - e);
      s.opacity = EASINGS.standard(seg(p, 0, 0.5));
      return;
    }
    case 'unfold': {
      s.sy = Math.max(0, EASINGS.backOut(p));
      s.opacity = EASINGS.standard(seg(p, 0, 0.25));
      return;
    }
    case 'zoomIn': {
      s.scale = lerp(1.6, 1, EASINGS.expoOut(p));
      s.opacity = EASINGS.standard(seg(p, 0, 0.55));
      return;
    }
    case 'typewrite': {
      s.reveal = clamp01(p);
      s.revealMode = 'text';
      return;
    }
    default: {
      s.opacity = EASINGS.decelerate(p);
      return;
    }
  }
}

function exitState(preset: string, p: number, s: ChoreoState) {
  switch (preset) {
    case 'sink': {
      s.dy = 0.3 * EASINGS.accelerate(p);
      s.opacity = 1 - EASINGS.accelerate(seg(p, 0.2, 1));
      return;
    }
    case 'shrink': {
      // Small anticipation swell, then collapse.
      s.scale = p < 0.2 ? lerp(1, 1.06, EASINGS.decelerate(seg(p, 0, 0.2))) : lerp(1.06, 0, EASINGS.exitIn(seg(p, 0.2, 1)));
      s.opacity = 1 - EASINGS.accelerate(seg(p, 0.6, 1));
      return;
    }
    case 'slideL':
    case 'slideR': {
      s.dx = (preset === 'slideL' ? -0.6 : 0.6) * EASINGS.exitIn(p);
      s.opacity = 1 - EASINGS.accelerate(seg(p, 0.3, 1));
      return;
    }
    case 'zoomOut': {
      s.scale = lerp(1, 0.75, EASINGS.accelerate(p));
      s.opacity = 1 - EASINGS.accelerate(p);
      return;
    }
    default: {
      s.opacity = 1 - EASINGS.accelerate(p);
      return;
    }
  }
}

function emphState(preset: string, p: number, s: ChoreoState) {
  switch (preset) {
    case 'shake': {
      const decay = (1 - p) ** 1.5;
      s.rot += 6 * Math.sin(p * Math.PI * 6) * decay;
      s.dx += 0.03 * Math.sin(p * Math.PI * 8) * decay;
      return;
    }
    case 'glow': {
      s.glow = Math.max(s.glow, bump(p));
      s.scale *= 1 + 0.03 * bump(p);
      return;
    }
    case 'nudge': {
      const out = EASINGS.decelerate(seg(p, 0, 0.35));
      const back = EASINGS.backOut(seg(p, 0.35, 1));
      s.dx += 0.08 * (p < 0.35 ? out : 1 - back);
      return;
    }
    case 'bounce': {
      // Two hops of decreasing height, with a squash on each landing.
      const hop = p < 0.55 ? seg(p, 0, 0.55) : seg(p, 0.55, 1);
      const height = p < 0.55 ? 0.18 : 0.08;
      s.dy -= height * Math.sin(Math.PI * hop);
      const land = Math.max(0, 1 - Math.abs(p - 0.55) / 0.08) + Math.max(0, 1 - (1 - p) / 0.08) * 0.5;
      s.sx *= 1 + 0.12 * land;
      s.sy *= 1 - 0.12 * land;
      return;
    }
    case 'flash': {
      const k = (1 - p) ** 2;
      s.glow = Math.max(s.glow, k);
      s.scale *= 1 + 0.05 * k * (p < 0.1 ? seg(p, 0, 0.1) : 1);
      return;
    }
    default: {
      // pulse: slight dip, swell to 1.12, damped settle.
      let k: number;
      if (p < 0.15) k = lerp(1, 0.97, EASINGS.standard(seg(p, 0, 0.15)));
      else if (p < 0.5) k = lerp(0.97, 1.12, EASINGS.decelerate(seg(p, 0.15, 0.5)));
      else {
        const u = seg(p, 0.5, 1);
        k = 1 + 0.12 * Math.cos(u * Math.PI * 1.5) * (1 - u) ** 2;
      }
      s.scale *= k;
      return;
    }
  }
}

function idleState(preset: string, tSec: number, id: string, weight: number, s: ChoreoState, spinTravel = 0) {
  const ph = phaseOf(id);
  const w = weight;
  const TAU = Math.PI * 2;
  switch (preset) {
    case 'bob':
      s.dy += w * 0.02 * Math.sin((TAU * tSec) / 2.4 + ph);
      return;
    case 'float':
      s.dy += w * 0.03 * Math.sin((TAU * tSec) / 3.6 + ph);
      s.rot += w * 1.2 * Math.sin((TAU * tSec) / 5.1 + phaseOf(id, 1));
      return;
    case 'sway':
      s.rot += w * 3 * Math.sin((TAU * tSec) / 3 + ph);
      return;
    case 'spin':
      // Angle is the integral of the weighted speed, so fading the idle out slows the spin down
      // instead of unwinding the accumulated angle.
      s.rot += 30 * spinTravel;
      return;
    case 'breathe':
      s.scale *= 1 + w * 0.025 * Math.sin((TAU * tSec) / 3.2 + ph);
      return;
    case 'twinkle':
      s.opacity *= 1 - w * (0.25 - 0.25 * Math.sin((TAU * tSec) / 1.6 + ph));
      s.glow = Math.max(s.glow, w * 0.3 * (0.5 + 0.5 * Math.sin((TAU * tSec) / 1.6 + ph)));
      return;
    case 'drift':
      s.dx += w * 0.015 * Math.sin((TAU * tSec) / 7 + ph);
      s.dy += w * 0.01 * Math.sin((TAU * tSec) / 5.3 + phaseOf(id, 2));
      return;
    case 'pulse':
      s.scale *= 1 + w * 0.04 * Math.max(0, Math.sin((TAU * tSec) / 1.8 + ph)) ** 4;
      return;
    default:
      return;
  }
}

/**
 * Integral over [from, t] of the idle weight (0.4 s linear fade-in after `from`, 0.25 s fade-out before `until`).
 * Fixed-step midpoint sum: deterministic, and cheap enough per frame.
 */
function weightedSeconds(t: number, from: number, until: number): number {
  if (!(t > from)) return 0;
  const end = Math.min(t, until);
  if (!(end > from)) return 0;
  const weightAt = (u: number) => Math.min(seg(u, from, from + 0.4), until === Infinity ? 1 : 1 - seg(u, until - 0.25, until));
  // Exact for the flat middle; the ramps are integrated numerically.
  const steps = 48;
  const rampEnd = Math.min(end, from + 0.4);
  const fadeStart = until === Infinity ? end : Math.max(rampEnd, Math.min(end, until - 0.25));
  let total = Math.max(0, fadeStart - rampEnd);
  const integrate = (a: number, b: number) => {
    if (!(b > a)) return 0;
    const h = (b - a) / steps;
    let sum = 0;
    for (let i = 0; i < steps; i++) sum += weightAt(a + (i + 0.5) * h);
    return sum * h;
  };
  total += integrate(from, rampEnd) + integrate(fadeStart, end);
  return total;
}

/** Seconds (scene clock) when the element's enter starts and ends, or null without an enter. */
export function enterWindow(
  el: Pick<GraphicElement, 'choreo' | 'text'>,
  sceneSec: number,
  ctx?: ChoreoContext,
): { start: number; end: number; preset: string } | null {
  if (ctx?.staggerGroup) return null;
  const cue = el.choreo?.enter ?? ctx?.inheritedEnter ?? null;
  if (!cue) return null;
  const preset = normalizePreset('enter', cue.preset)!;
  const start = Math.max(0, atSec(cue, sceneSec) - (cue.cue ? CUE_LEAD_SEC : 0)) + (ctx?.delay ?? 0);
  return { start, end: start + durationOf('enter', preset, cue, el), preset };
}

/** Seconds when the exit starts and ends, or null. */
export function exitWindow(el: Pick<GraphicElement, 'choreo' | 'text'>, sceneSec: number): { start: number; end: number; preset: string } | null {
  const cue = el.choreo?.exit;
  if (!cue) return null;
  const preset = normalizePreset('exit', cue.preset)!;
  const start = atSec(cue, sceneSec);
  return { start, end: start + durationOf('exit', preset, cue, el), preset };
}

/**
 * Motion state of one element at `tSec` seconds into a scene of `sceneSec` seconds.
 * Before the enter starts the element is hidden; after the exit ends it is hidden.
 * Without choreography the result is exactly the identity.
 */
export function evaluateChoreo(
  el: Pick<GraphicElement, 'id' | 'choreo' | 'text'>,
  tSec: number,
  sceneSec: number = DEFAULT_SCENE_SEC,
  ctx?: ChoreoContext,
): ChoreoState {
  const s: ChoreoState = { ...IDENTITY_CHOREO };
  const scene = Number.isFinite(sceneSec) && sceneSec > 0 ? sceneSec : DEFAULT_SCENE_SEC;
  const t = Number.isFinite(tSec) ? tSec : 0;
  const c = el.choreo;
  if (!c && !ctx?.inheritedEnter) return s;
  const enter = enterWindow(el, scene, ctx);
  const exit = exitWindow(el, scene);
  if (enter) {
    if (t < enter.start) {
      enterState(enter.preset, 0, s);
      s.opacity = 0;
      return s;
    }
    if (t < enter.end) enterState(enter.preset, (t - enter.start) / (enter.end - enter.start), s);
  }
  if (exit && t >= exit.start) {
    if (t >= exit.end) {
      exitState(exit.preset, 1, s);
      s.opacity = 0;
      return s;
    }
    exitState(exit.preset, (t - exit.start) / (exit.end - exit.start), s);
  }
  for (const cue of (c?.emph ?? []).slice(0, 3)) {
    const preset = normalizePreset('emph', cue.preset)!;
    const start = Math.max(0, atSec(cue, scene) - (cue.cue ? CUE_LEAD_SEC : 0));
    const dur = durationOf('emph', preset, cue, el);
    if (t >= start && t < start + dur) emphState(preset, (t - start) / dur, s);
  }
  const idle = normalizePreset('idle', c?.idle ?? null);
  if (idle) {
    // Idle fades in after the enter settles and fades out before the exit.
    const from = enter ? enter.end : 0;
    const until = exit ? exit.start : Infinity;
    const weight = Math.min(seg(t, from, from + 0.4), until === Infinity ? 1 : 1 - seg(t, until - 0.25, until));
    if (weight > 0 || (idle === 'spin' && t > from)) idleState(idle, t - from, el.id, weight, s, idle === 'spin' ? weightedSeconds(t, from, until) : 0);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Keyed attributes (poses, expressions, colors)

/** Pose blend at scene-normalized t: from-pose, to-pose, and eased mix 0..1. */
export function poseAt(el: Pick<GraphicElement, 'poses'>, t: number, sceneSec: number = DEFAULT_SCENE_SEC): { from: string; to: string; mix: number } | null {
  const keys = [...(el.poses ?? [])].filter((k) => Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  if (!keys.length) return null;
  if (t <= keys[0]!.t) return { from: keys[0]!.pose, to: keys[0]!.pose, mix: 0 };
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t < b.t) {
      // Pose changes take a short, fixed span of about 0.4 s ending at the key, whatever the scene length.
      const scene = Number.isFinite(sceneSec) && sceneSec > 0 ? sceneSec : DEFAULT_SCENE_SEC;
      const span = Math.min(b.t - a.t, 0.4 / scene);
      const u = seg(t, b.t - span, b.t);
      return { from: a.pose, to: b.pose, mix: graphicEase(b.ease, u) };
    }
  }
  const last = keys[keys.length - 1]!;
  return { from: last.pose, to: last.pose, mix: 0 };
}

/** Expression at scene-normalized t (expressions snap). */
export function expressionAt(el: Pick<GraphicElement, 'expressions'>, t: number): string | null {
  const keys = [...(el.expressions ?? [])].filter((k) => Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  let face: string | null = keys[0]?.face ?? null;
  for (const k of keys) if (k.t <= t) face = k.face;
  return face;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : null;
}

/** Animated fill at scene-normalized t, interpolated in RGB, or null without color keys. */
export function colorAt(el: Pick<GraphicElement, 'colors'>, t: number): string | null {
  const keys = [...(el.colors ?? [])].filter((k) => Number.isFinite(k.t) && hexToRgb(k.fill)).sort((a, b) => a.t - b.t);
  if (!keys.length) return null;
  if (t <= keys[0]!.t) return keys[0]!.fill.toLowerCase();
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t < b.t) {
      const u = EASINGS.standard(seg(t, a.t, b.t));
      const ca = hexToRgb(a.fill)!;
      const cb = hexToRgb(b.fill)!;
      return `#${ca.map((v, j) => Math.round(lerp(v, cb[j]!, u)).toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return keys[keys.length - 1]!.fill.toLowerCase();
}

// ---------------------------------------------------------------------------------------------
// Camera

export interface CameraState {
  /** Focus point in frame fractions; it is drawn at the frame center. */
  x: number;
  y: number;
  /** >= 1. */
  zoom: number;
  /** Degrees. */
  rot: number;
}

export const IDENTITY_CAMERA: Readonly<CameraState> = Object.freeze({ x: 0.5, y: 0.5, zoom: 1, rot: 0 });

function sampleKeys(keys: { t: number; v: number; ease: GraphicEase }[], t: number, fallback: number): number {
  const sorted = keys.filter((k) => Number.isFinite(k.t) && Number.isFinite(k.v)).sort((a, b) => a.t - b.t);
  if (!sorted.length) return fallback;
  if (t <= sorted[0]!.t) return sorted[0]!.v;
  const last = sorted[sorted.length - 1]!;
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < sorted.length - 2 && sorted[i + 1]!.t < t) i++;
  const a = sorted[i]!;
  const b = sorted[i + 1]!;
  return a.v + (b.v - a.v) * graphicEase(b.ease, (t - a.t) / Math.max(1e-6, b.t - a.t));
}

/**
 * Camera at scene-normalized `t`. Defaults: x .5, y .5, zoom 1, rot 0.
 * `shake` adds deterministic handheld motion (sum of incommensurate sines, seeded by the graphic id).
 */
export function cameraAt(graphic: Pick<Graphic, 'id' | 'camera'>, t: number, sceneSec: number = DEFAULT_SCENE_SEC): CameraState {
  const cam = graphic.camera;
  if (!cam) return { ...IDENTITY_CAMERA };
  const u = Number.isFinite(t) ? t : 0;
  const track = (prop: 'x' | 'y' | 'zoom' | 'rot', fallback: number) => {
    const tr = cam.tracks.find((item) => item.prop === prop);
    return tr ? sampleKeys(tr.keys, u, fallback) : fallback;
  };
  const state: CameraState = {
    x: clamp(track('x', 0.5), 0, 1),
    y: clamp(track('y', 0.5), 0, 1),
    zoom: clamp(track('zoom', 1), 1, 6),
    rot: clamp(track('rot', 0), -45, 45),
  };
  const shake = clamp(cam.shake ?? 0, 0, 1);
  if (shake > 0) {
    const sec = u * (Number.isFinite(sceneSec) && sceneSec > 0 ? sceneSec : DEFAULT_SCENE_SEC);
    const id = graphic.id;
    const n = (salt: number, f1: number, f2: number) =>
      0.6 * Math.sin(sec * f1 + phaseOf(id, salt)) + 0.4 * Math.sin(sec * f2 + phaseOf(id, salt + 7));
    const amp = 0.006 * shake / state.zoom;
    state.x = clamp(state.x + amp * n(1, 7.3, 13.1), 0, 1);
    state.y = clamp(state.y + amp * n(2, 6.1, 11.7), 0, 1);
    state.rot += 0.6 * shake * n(3, 5.3, 9.7);
  }
  return state;
}

/** Parallax multiplier for camera translation and zoom at a depth (-1 far .. 0 subject .. +1 near). */
export function parallaxFactor(depth: number | null | undefined): number {
  const d = Number.isFinite(depth) ? clamp(depth as number, -1, 1) : 0;
  return 1 + 0.35 * d;
}

/** 2D affine matrix [a b c d e f] mapping world pixels to screen pixels for a layer at `depth`. */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/**
 * Screen = C + R(rot) * zoom_d * (p - focus_d), where C is the frame center, focus_d = C + (focus - C) * k
 * and zoom_d = 1 + (zoom - 1) * k with k = parallaxFactor(depth). The identity camera gives the identity.
 */
export function cameraMatrix(camera: CameraState, width: number, height: number, depth?: number | null): Affine {
  const k = parallaxFactor(depth);
  const cx = width / 2;
  const cy = height / 2;
  const fx = cx + (camera.x * width - cx) * k;
  const fy = cy + (camera.y * height - cy) * k;
  const z = Math.max(0.05, 1 + (camera.zoom - 1) * k);
  const r = (camera.rot * Math.PI) / 180;
  const cos = Math.cos(r) * z;
  const sin = Math.sin(r) * z;
  return { a: cos, b: sin, c: -sin, d: cos, e: cx - (cos * fx - sin * fy), f: cy - (sin * fx + cos * fy) };
}

export function applyCameraToPoint(
  point: { x: number; y: number },
  camera: CameraState,
  width: number,
  height: number,
  depth?: number | null,
): { x: number; y: number } {
  const m = cameraMatrix(camera, width, height, depth);
  return { x: m.a * point.x + m.c * point.y + m.e, y: m.b * point.x + m.d * point.y + m.f };
}

// ---------------------------------------------------------------------------------------------
// Cues

export interface CueWord {
  text: string;
  start: number;
  end: number;
}

const HEBREW_PREFIXES = new Set(['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ']);

/** Lowercase, no diacritics (Latin accents, Hebrew niqqud), no punctuation. Letters and digits only. */
export function normalizeToken(word: string): string {
  return word
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function tokens(text: string): string[] {
  return text.split(/[\s־\-–—/]+/).map(normalizeToken).filter(Boolean);
}

function stripHebrewPrefix(token: string): string {
  let out = token;
  for (let i = 0; i < 2 && out.length > 2 && HEBREW_PREFIXES.has(out[0]!); i++) out = out.slice(1);
  return out;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

function tokenScore(a: string, b: string): number {
  if (a === b) return 1;
  const sa = stripHebrewPrefix(a);
  const sb = stripHebrewPrefix(b);
  if (sa === sb || sa === b || a === sb) return 0.9;
  const long = Math.max(a.length, b.length);
  if (long >= 4) {
    // Plural or inflection: one is a prefix of the other.
    if ((a.startsWith(b) || b.startsWith(a)) && Math.min(a.length, b.length) >= 3 && long - Math.min(a.length, b.length) <= 3) return 0.8;
    const ratio = 1 - editDistance(a, b) / long;
    if (ratio >= 0.75) return 0.7;
  }
  return 0;
}

/**
 * Resolves each cue's phrase to the scene-normalized time of its first matching word.
 * Words are absolute seconds; only words inside the scene window are searched. Matching is case-, diacritic-
 * and punctuation-insensitive and tolerates Hebrew prefixes and small inflections. Cues are searched in order,
 * preferring a match after the previous cue's. Unresolved cues keep a given `t`, or are spread evenly.
 */
export function resolveCueTimes(
  graphic: Pick<Graphic, 'cues'>,
  words: CueWord[],
  sceneStartSec: number,
  sceneDurSec: number,
): Record<string, number> {
  const cues = graphic.cues ?? [];
  const out: Record<string, number> = {};
  if (!cues.length) return out;
  const dur = sceneDurSec > 0 ? sceneDurSec : DEFAULT_SCENE_SEC;
  const scene = words
    .filter((w) => Number.isFinite(w.start) && w.start >= sceneStartSec - 0.05 && w.start < sceneStartSec + dur + 0.05)
    .map((w) => ({ ...w, norm: normalizeToken(w.text) }))
    .filter((w) => w.norm);
  let after = 0;
  cues.forEach((cue, i) => {
    const phrase = tokens(cue.phrase).slice(0, 8);
    let best: { index: number; score: number } | null = null;
    if (phrase.length && scene.length) {
      for (const pass of [after, 0]) {
        for (let s = pass; s <= scene.length - 1; s++) {
          let total = 0;
          for (let k = 0; k < phrase.length; k++) {
            const w = scene[s + k];
            total += w ? tokenScore(phrase[k]!, w.norm) : 0;
          }
          const score = total / phrase.length;
          if (score >= 0.6 && (!best || score > best.score + 1e-9)) best = { index: s, score };
          if (best && best.score >= 0.999) break;
        }
        if (best) break;
      }
    }
    if (best) {
      out[cue.id] = clamp01((scene[best.index]!.start - sceneStartSec) / dur);
      after = best.index + 1;
    } else if (cue.t != null && Number.isFinite(cue.t)) {
      out[cue.id] = clamp01(cue.t);
    } else {
      out[cue.id] = (i + 1) / (cues.length + 1);
    }
  });
  return out;
}

/**
 * Writes resolved cue times into a graphic: `cues[].t`, choreography `at`, pose/expression/color key `t`,
 * camera key `t`, and focus windows. Elements without cue references are unchanged. Returns a new graphic.
 */
export function applyCueTimes<G extends Pick<Graphic, 'cues' | 'elements' | 'focus' | 'camera'>>(graphic: G, times: Record<string, number>): G {
  const pick = (cue: string | null | undefined, fallback: number) => (cue && Number.isFinite(times[cue]) ? times[cue]! : fallback);
  const retime = (c: ChoreoCue | null | undefined) => (c && c.cue ? { ...c, at: pick(c.cue, c.at) } : c);
  const out: G = { ...graphic };
  if (graphic.cues) out.cues = graphic.cues.map((cue) => ({ ...cue, t: Number.isFinite(times[cue.id]) ? times[cue.id]! : cue.t ?? null }));
  if (graphic.focus) {
    out.focus = graphic.focus.map((f) => {
      const from = pick(f.cue, f.from);
      return { ...f, from, to: Math.max(from, pick(f.cueEnd, f.to)) };
    });
  }
  if (graphic.camera) {
    out.camera = { ...graphic.camera, tracks: graphic.camera.tracks.map((tr) => ({ ...tr, keys: tr.keys.map((k) => (k.cue ? { ...k, t: pick(k.cue, k.t) } : k)) })) };
  }
  return {
    ...out,
    elements: graphic.elements.map((el) => {
      const touched = el.choreo || el.poses?.some((k) => k.cue) || el.expressions?.some((k) => k.cue) || el.colors?.some((k) => k.cue);
      if (!touched) return el;
      const next: GraphicElement = { ...el };
      if (el.choreo) {
        next.choreo = {
          ...el.choreo,
          enter: retime(el.choreo.enter),
          exit: retime(el.choreo.exit),
          emph: el.choreo.emph?.map((c) => retime(c)!),
        };
        if (el.choreo.enter === undefined) delete next.choreo.enter;
        if (el.choreo.exit === undefined) delete next.choreo.exit;
        if (el.choreo.emph === undefined) delete next.choreo.emph;
      }
      if (el.poses) next.poses = el.poses.map((k) => ({ ...k, t: pick(k.cue, k.t) }));
      if (el.expressions) next.expressions = el.expressions.map((k) => ({ ...k, t: pick(k.cue, k.t) }));
      if (el.colors) next.colors = el.colors.map((k) => ({ ...k, t: pick(k.cue, k.t) }));
      return next;
    }),
  };
}
