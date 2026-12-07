export interface ReviewSampleGraphic {
  id: string;
  fromFrame: number;
  durationInFrames: number;
  enabled?: boolean;
  elements?: { tracks?: unknown[] }[];
  label?: string;
}

export interface ReviewSample {
  frame: number;
  graphicId: string | null;
  phase: 'intro' | 'mid' | 'final' | 'footage' | 'caption' | 'transition';
  label: string;
}

export interface ReviewCoverage {
  graphics: number;
  reviewed: number;
  complete: boolean;
  frames: number;
  perGraphic: { id: string; phases: string[] }[];
  note: string;
}

const PHASE_AT: Record<'intro' | 'mid' | 'final', number> = { intro: 0.12, mid: 0.5, final: 0.92 };

function frameAt(from: number, duration: number, frac: number): number {
  if (duration <= 1) return from;
  return Math.min(from + duration - 1, from + Math.max(1, Math.round((duration - 1) * frac)));
}

function complexity(g: ReviewSampleGraphic): number {
  const elements = g.elements?.length ?? 1;
  const tracks = g.elements?.reduce((sum, e) => sum + (e.tracks?.length ?? 0), 0) ?? 0;
  return elements + tracks * 2 + (g.durationInFrames > 90 ? 2 : 0);
}

/**
 * Samples every enabled graphic, always including a late frame.
 * Intro and mid frames are added for the more complex graphics until the frame budget is full.
 */
export function planReviewSamples(
  timeline: {
    fps: number;
    durationInFrames: number;
    graphics?: ReviewSampleGraphic[];
    overlays?: { fromFrame: number; durationInFrames: number; id?: string }[];
    captions?: { enabled: boolean; pages: { fromFrame: number }[] };
  },
  opts: { maxFrames?: number } = {},
): ReviewSample[] {
  const maxFrames = opts.maxFrames ?? 18;
  const graphics = (timeline.graphics ?? []).filter((g) => g.enabled !== false && g.durationInFrames > 1 && g.fromFrame < timeline.durationInFrames);
  const samples: ReviewSample[] = [];
  const seen = new Set<number>();
  const push = (sample: ReviewSample) => {
    const frame = Math.max(0, Math.min(timeline.durationInFrames - 1, sample.frame));
    if ([...seen].some((f) => Math.abs(f - frame) <= 2)) return;
    if (samples.length >= maxFrames) return;
    seen.add(frame);
    samples.push({ ...sample, frame });
  };

  for (const g of graphics) {
    push({
      frame: frameAt(g.fromFrame, g.durationInFrames, PHASE_AT.final),
      graphicId: g.id,
      phase: 'final',
      label: `${g.label || g.id} final`,
    });
  }
  const ranked = [...graphics].sort((a, b) => complexity(b) - complexity(a));
  for (const phase of ['mid', 'intro'] as const) {
    for (const g of ranked) {
      push({
        frame: frameAt(g.fromFrame, g.durationInFrames, PHASE_AT[phase]),
        graphicId: g.id,
        phase,
        label: `${g.label || g.id} ${phase}`,
      });
    }
  }
  for (const overlay of (timeline.overlays ?? []).slice(0, 4)) {
    push({
      frame: frameAt(overlay.fromFrame, overlay.durationInFrames, 0.5),
      graphicId: overlay.id ?? null,
      phase: 'caption',
      label: overlay.id ?? 'overlay',
    });
  }
  const covered = graphics.map((g) => [g.fromFrame, g.fromFrame + g.durationInFrames] as const);
  const uncovered = Math.round(timeline.durationInFrames / 2);
  const inside = covered.some(([a, b]) => uncovered >= a && uncovered < b);
  if (!inside) {
    push({ frame: uncovered, graphicId: null, phase: 'footage', label: 'footage' });
  } else if (graphics.length) {
    const gap = graphics.map((g) => g.fromFrame).sort((a, b) => a - b).find((start, i, arr) => i > 0 && start - (arr[i - 1] + 15) > timeline.fps);
    if (gap) push({ frame: Math.max(0, gap - Math.round(timeline.fps)), graphicId: null, phase: 'footage', label: 'footage' });
  }
  if (timeline.captions?.enabled && timeline.captions.pages[0]) {
    push({ frame: timeline.captions.pages[0].fromFrame, graphicId: null, phase: 'caption', label: 'captions' });
  }
  if (!samples.length) {
    push({ frame: Math.min(timeline.durationInFrames - 1, Math.round(timeline.durationInFrames / 2)), graphicId: null, phase: 'footage', label: 'footage' });
  }
  return samples;
}

export function reviewCoverage(graphics: { id: string; enabled?: boolean }[], samples: ReviewSample[]): ReviewCoverage {
  const active = graphics.filter((g) => g.enabled !== false);
  const perGraphic = active.map((g) => ({
    id: g.id,
    phases: [...new Set(samples.filter((s) => s.graphicId === g.id).map((s) => s.phase))],
  }));
  const reviewed = perGraphic.filter((g) => g.phases.includes('final') || g.phases.length > 0).length;
  const complete = active.length === 0 || perGraphic.every((g) => g.phases.includes('final'));
  const missing = perGraphic.filter((g) => !g.phases.length).map((g) => g.id);
  const note = !active.length
    ? 'This edit has no custom graphics. Still frames do not prove motion smoothness or audio sync.'
    : complete
      ? `Representative frames include a late state of all ${active.length} custom graphics. Still frames do not prove motion smoothness or audio sync.`
      : `Visual review did not include ${missing.join(', ') || 'a late state of every graphic'}. Do not treat unsampled graphics as reviewed. Still frames do not prove motion smoothness or audio sync.`;
  return { graphics: active.length, reviewed, complete, frames: samples.length, perGraphic, note };
}

/** Frame numbers only, for callers that just need still indexes. */
export function reviewSampleFrames(timeline: {
  fps: number;
  durationInFrames: number;
  overlays: { fromFrame: number; durationInFrames: number }[];
  graphics?: ReviewSampleGraphic[];
}): number[] {
  return planReviewSamples(timeline).map((s) => s.frame);
}
