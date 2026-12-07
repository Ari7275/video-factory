export interface DarkInterval {
  start: number;
  end: number;
}

export interface DarkGraphic {
  id?: string;
  start: number;
  end: number;
  background: string;
  color: string | null;
  enabled?: boolean;
}

function luminance(color: string | null): number {
  if (!color || !/^#[0-9a-fA-F]{6}$/.test(color)) return 0.04;
  const n = Number.parseInt(color.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function overlap(a: DarkInterval, b: DarkInterval): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

/**
 * Splits dark detector hits into intentional graphic backgrounds or fades, and unexpected blanks.
 * A solid graphic whose fill is dark explains the frames it covers. A bright solid graphic does not.
 */
export function classifyDarkSections(input: {
  black: DarkInterval[];
  durationSec: number;
  graphics: DarkGraphic[];
  fadeInOut: boolean;
  fadeSec?: number;
}): { unexpectedSec: number; explainedSec: number; passed: boolean; detail: string } {
  const fade = input.fadeSec ?? 0.6;
  const explainedBy: DarkInterval[] = [];
  const reasons: string[] = [];
  for (const g of input.graphics) {
    if (g.enabled === false || g.background !== 'solid') continue;
    if (luminance(g.color) > 0.22) continue;
    explainedBy.push({ start: g.start, end: g.end });
    reasons.push(`${g.id ?? 'graphic'} ${g.start.toFixed(1)}–${g.end.toFixed(1)}s solid dark background`);
  }
  if (input.fadeInOut && input.durationSec > 0) {
    explainedBy.push({ start: 0, end: Math.min(fade, input.durationSec) });
    explainedBy.push({ start: Math.max(0, input.durationSec - fade), end: input.durationSec });
    reasons.push('fade in and out');
  }
  let explainedSec = 0;
  let unexpectedSec = 0;
  for (const interval of input.black) {
    const covered = explainedBy.reduce((sum, region) => sum + overlap(interval, region), 0);
    const len = Math.max(0, interval.end - interval.start);
    const explained = Math.min(len, covered);
    explainedSec += explained;
    const leftover = len - explained;
    if (leftover > 0.35) unexpectedSec += leftover;
  }
  const passed = unexpectedSec < 0.8;
  const detail = passed
    ? unexpectedSec > 0.05
      ? `${unexpectedSec.toFixed(1)}s unexplained dark is within tolerance. ${explainedSec.toFixed(1)}s accepted: ${reasons.join('; ') || 'no intentional dark scenes'}.`
      : explainedSec > 0.2
        ? `${explainedSec.toFixed(1)}s dark accepted as intentional (${reasons.join('; ')}). No unexpected blank section.`
        : `No unexpected blank section (${input.black.reduce((s, b) => s + (b.end - b.start), 0).toFixed(1)}s detector dark).`
    : `${unexpectedSec.toFixed(1)}s unexpected blank. ${explainedSec.toFixed(1)}s of detector dark was accepted (${reasons.join('; ') || 'none'}).`;
  return { unexpectedSec, explainedSec, passed, detail };
}
