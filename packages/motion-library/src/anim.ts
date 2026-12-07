import { interpolate, spring, Easing } from 'remotion';

export interface AnimCtx {
  frame: number;
  fps: number;
  duration: number;
  motion: number;
}

/** Entrance progress 0..1 with a spring, delayed by `delay` frames. */
export function enter(ctx: AnimCtx, delay = 0, stiffness = 140): number {
  return spring({
    frame: ctx.frame - delay,
    fps: ctx.fps,
    config: { damping: 16, stiffness: stiffness * Math.max(0.6, ctx.motion), mass: 0.8 },
  });
}

/** Exit progress 1..0 over the last `frames` frames of the scene. */
export function exit(ctx: AnimCtx, frames = 9): number {
  return interpolate(ctx.frame, [ctx.duration - frames, ctx.duration], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.cubic),
  });
}

/** Font size that shrinks as text gets longer so it always fits its container. */
export function fitFont(text: string, base: number, comfortableChars: number, min = 0.45): number {
  const len = Math.max(1, text.length);
  if (len <= comfortableChars) return base;
  return base * Math.max(min, Math.sqrt(comfortableChars / len));
}

/** Splits "73%", "$1.2M", "x10" into prefix, number and suffix for count-up animations. */
export function parseStat(value: string): { prefix: string; number: number | null; decimals: number; suffix: string } {
  const m = /^([^\d-]*)(-?\d+(?:[.,]\d+)?)(.*)$/.exec(value.trim());
  if (!m) return { prefix: '', number: null, decimals: 0, suffix: value };
  const numText = m[2].replace(',', '.');
  const decimals = numText.includes('.') ? numText.split('.')[1].length : 0;
  return { prefix: m[1], number: Number(numText), decimals, suffix: m[3] };
}
