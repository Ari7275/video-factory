import { resolveElements, type DeterministicIssue, type Graphic, type GraphicElement, type TimelineGraphic } from '@vf/contracts';
import { compositionSafeAreas, fitGraphicsToSafeArea } from './layout';
import { diagnoseGraphic } from './motion-diagnostics';

export interface ReviewSampleGraphic {
  id: string;
  fromFrame: number;
  durationInFrames: number;
  enabled?: boolean;
  elements?: { type?: string; link?: string | null; tracks?: { keys?: { t?: number }[] }[] }[];
  label?: string;
}

export interface ReviewSample {
  frame: number;
  graphicId: string | null;
  phase: 'intro' | 'mid' | 'final' | 'footage' | 'caption' | 'transition' | 'event';
  label: string;
  reason?: string;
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

function eventFractions(g: ReviewSampleGraphic): number[] {
  const marks = new Set<number>();
  for (const el of g.elements ?? []) {
    for (const track of el.tracks ?? []) {
      const keys = track.keys ?? [];
      for (const key of keys) {
        if (typeof key.t === 'number') marks.add(Math.min(0.96, Math.max(0.04, key.t)));
      }
      if (keys.length >= 2) {
        const values = keys.map((key) => (key as { v?: number }).v).filter((v): v is number => typeof v === 'number');
        if (values.length >= 2) {
          const peak = values.indexOf(Math.max(...values));
          const t = keys[peak]?.t;
          if (typeof t === 'number') marks.add(t);
        }
      }
    }
    if (el.link?.startsWith('follow')) marks.add(0.5);
  }
  return [...marks];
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
  let generated = 0;
  let deduped = 0;
  const push = (sample: ReviewSample) => {
    generated += 1;
    const frame = Math.max(0, Math.min(timeline.durationInFrames - 1, sample.frame));
    if ([...seen].some((f) => Math.abs(f - frame) <= 2) || samples.length >= maxFrames) {
      deduped += 1;
      return;
    }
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
  for (const g of ranked) {
    for (const frac of eventFractions(g)) {
      push({
        frame: frameAt(g.fromFrame, g.durationInFrames, frac),
        graphicId: g.id,
        phase: 'event',
        label: `${g.label || g.id} event`,
        reason: 'animation key',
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
  Object.assign(samples, { generated, included: samples.length, deduped });
  return samples;
}

export function reviewCoverage(graphics: { id: string; enabled?: boolean }[], samples: ReviewSample[], meta?: { generated?: number; sent?: number }): ReviewCoverage {
  const active = graphics.filter((g) => g.enabled !== false);
  const stats = samples as ReviewSample[] & { generated?: number; included?: number };
  const perGraphic = active.map((g) => ({
    id: g.id,
    phases: [...new Set(samples.filter((s) => s.graphicId === g.id).map((s) => s.phase))],
  }));
  const reviewed = perGraphic.filter((g) => g.phases.includes('final') || g.phases.length > 0).length;
  const complete = active.length === 0 || perGraphic.every((g) => g.phases.includes('final'));
  const missing = perGraphic.filter((g) => !g.phases.length).map((g) => g.id);
  const generated = meta?.generated ?? stats.generated ?? samples.length;
  const sent = meta?.sent;
  const counts = ` Generated ${generated} candidate frames, included ${samples.length} after dedupe${sent === undefined ? '' : `, sent ${sent} to the reviewer`}.`;
  const limit = ' Still frames do not prove motion smoothness or audio sync.';
  const note = !active.length
    ? `This edit has no custom graphics.${counts}${limit}`
    : complete
      ? `Representative frames include a late state of all ${active.length} custom graphics.${counts}${limit}`
      : `Visual review did not include ${missing.join(', ') || 'a late state of every graphic'}. Do not treat unsampled graphics as reviewed.${counts}${limit}`;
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

// ── Risk-driven sampling (studio review) ─────────────────────────────────────


/** Scene-relative moments every reviewed scene gets: the intro after it settles, the middle, the end state. */
const RISK_PHASES = [
  { phase: 'final' as const, at: 0.92 },
  { phase: 'mid' as const, at: 0.5 },
  { phase: 'intro' as const, at: 0.25 },
];

/** Frames that carry a known risk get priority over the routine per-scene frames. */
export interface RiskSamplingInput {
  fps: number;
  width?: number;
  height?: number;
  durationInFrames: number;
  graphics?: (ReviewSampleGraphic & { elements?: unknown[] })[];
  captions?: { enabled: boolean; pages: { fromFrame: number; toFrame?: number }[] };
}

export interface CaptionCollisionCandidate {
  frame: number;
  graphicId: string;
  elementId: string;
  /** Overlap with the caption band, as a fraction of the element box. */
  overlap: number;
}

const SAMPLE_T = [0, 0.25, 0.5, 0.75, 1];

function isTextElement(el: GraphicElement): boolean {
  return (el.type === 'text' || el.type === 'math') && !!el.text?.trim();
}

/** Visible overlap of an element with the caption band at scene time t, as a fraction of its box. */
function bandOverlap(el: GraphicElement, elements: GraphicElement[], t: number, bandTop: number): number {
  const node = resolveElements(elements, t, 1, 1).get(el.id);
  if (!node?.valid || node.opacity < 0.15) return 0;
  const box = node.frame;
  if (box.h <= 0) return 0;
  const overlap = Math.min(box.y + box.h, 1) - Math.max(box.y, bandTop);
  return overlap > 0 ? Math.min(1, overlap / box.h) : 0;
}

/**
 * Caption pages that are on screen while graphic text sits in the caption band.
 * Geometry only: the caption band is the shared safe-area rectangle, not the measured caption text.
 */
export function captionCollisionCandidates(timeline: RiskSamplingInput): CaptionCollisionCandidate[] {
  if (!timeline.captions?.enabled || !timeline.captions.pages.length) return [];
  const width = timeline.width ?? 1080;
  const height = timeline.height ?? 1920;
  const bandTop = compositionSafeAreas(width, height, true).caption.y;
  const out: CaptionCollisionCandidate[] = [];
  for (const page of timeline.captions.pages) {
    const end = page.toFrame ?? page.fromFrame + 1;
    const frame = Math.round((page.fromFrame + Math.max(page.fromFrame, end)) / 2);
    const graphic = (timeline.graphics ?? []).find((g) => g.enabled !== false && frame >= g.fromFrame && frame < g.fromFrame + g.durationInFrames);
    const elements = (graphic?.elements ?? []) as GraphicElement[];
    if (!graphic || !elements.length) continue;
    const t = graphic.durationInFrames > 1 ? (frame - graphic.fromFrame) / (graphic.durationInFrames - 1) : 0;
    let best: CaptionCollisionCandidate | null = null;
    for (const el of elements) {
      if (!isTextElement(el)) continue;
      const overlap = bandOverlap(el, elements, Math.min(1, Math.max(0, t)), bandTop);
      if (overlap > 0.05 && (!best || overlap > best.overlap)) best = { frame, graphicId: graphic.id, elementId: el.id, overlap };
    }
    if (best) out.push(best);
  }
  // Keep the worst page per graphic, then the rest by overlap.
  return out.sort((a, b) => b.overlap - a.overlap || a.frame - b.frame);
}

/**
 * Chooses review frames by risk. Deterministic issues come first (errors, then warnings), then each
 * scene's end state, caption collisions, the middle and the settled intro. Frames are returned in time order.
 */
export function planRiskSamples(
  timeline: RiskSamplingInput,
  opts: { maxFrames?: number; issues?: DeterministicIssue[]; captionCandidates?: CaptionCollisionCandidate[] } = {},
): ReviewSample[] {
  const maxFrames = Math.max(1, Math.min(12, opts.maxFrames ?? 12));
  const fps = timeline.fps;
  const last = Math.max(0, timeline.durationInFrames - 1);
  const graphics = (timeline.graphics ?? []).filter((g) => g.enabled !== false && g.durationInFrames > 1 && g.fromFrame < timeline.durationInFrames);
  const samples: ReviewSample[] = [];
  const push = (sample: ReviewSample) => {
    if (samples.length >= maxFrames) return;
    const frame = Math.max(0, Math.min(last, sample.frame));
    if (samples.some((s) => Math.abs(s.frame - frame) <= 2)) return;
    samples.push({ ...sample, frame });
  };
  const issueBudget = Math.max(1, Math.ceil(maxFrames / 3));
  const ranked = [...(opts.issues ?? [])]
    .filter((issue) => issue.severity !== 'info')
    .sort((a, b) => (a.severity === b.severity ? a.fromSec - b.fromSec : a.severity === 'error' ? -1 : 1));
  let issueFrames = 0;
  for (const issue of ranked) {
    if (issueFrames >= issueBudget) break;
    const graphic = graphics.find((g) => g.id === issue.graphicId);
    let frame = Math.round(((issue.fromSec + Math.max(issue.fromSec, issue.toSec)) / 2) * fps);
    if (graphic) frame = Math.max(graphic.fromFrame, Math.min(graphic.fromFrame + graphic.durationInFrames - 1, frame));
    const before = samples.length;
    push({ frame, graphicId: issue.graphicId, phase: 'event', label: `${issue.graphicId ?? 'picture'} ${issue.code}`, reason: `issue ${issue.code}${issue.elementId ? ` on ${issue.elementId}` : ''}` });
    if (samples.length > before) issueFrames += 1;
  }
  for (const g of graphics) {
    push({ frame: frameAt(g.fromFrame, g.durationInFrames, 0.92), graphicId: g.id, phase: 'final', label: `${g.label || g.id} final` });
  }
  const candidates = opts.captionCandidates ?? captionCollisionCandidates(timeline);
  const perGraphic = new Set<string>();
  for (const c of candidates) {
    if (perGraphic.has(c.graphicId)) continue;
    perGraphic.add(c.graphicId);
    push({ frame: c.frame, graphicId: c.graphicId, phase: 'caption', label: `${c.graphicId} caption`, reason: `caption over ${c.elementId}` });
  }
  for (const { phase, at } of RISK_PHASES.slice(1)) {
    for (const g of graphics) {
      push({ frame: frameAt(g.fromFrame, g.durationInFrames, at), graphicId: g.id, phase, label: `${g.label || g.id} ${phase}` });
    }
  }
  if (!graphics.length && timeline.captions?.enabled && timeline.captions.pages[0]) {
    push({ frame: timeline.captions.pages[0].fromFrame, graphicId: null, phase: 'caption', label: 'captions' });
  }
  if (!samples.length) push({ frame: Math.round(timeline.durationInFrames / 2), graphicId: null, phase: 'footage', label: 'picture' });
  return samples.sort((a, b) => a.frame - b.frame);
}

/**
 * Splits frames into 2–3 images of up to `perImage` frames each, so every cell stays large.
 * Returns index groups in sample order.
 */
export function groupReviewImages(count: number, opts: { perImage?: number; maxImages?: number } = {}): number[][] {
  if (count <= 0) return [];
  const perImage = Math.max(1, opts.perImage ?? 4);
  const maxImages = Math.max(1, opts.maxImages ?? 3);
  const images = Math.min(maxImages, Math.max(1, Math.ceil(count / perImage)));
  const size = Math.ceil(count / images);
  const groups: number[][] = [];
  for (let start = 0; start < count; start += size) groups.push(Array.from({ length: Math.min(size, count - start) }, (_, k) => start + k));
  return groups;
}

/** Render scale that keeps the short side at least `minShort` px (720 by default), never above 1. */
export function reviewStillScale(width: number, height: number, minShort = 720): number {
  const short = Math.max(1, Math.min(width, height));
  return Math.min(1, Math.max(0.25, minShort / short));
}

/** Rebuilds a plan-style graphic (start/end seconds) from a placed timeline graphic. */
function asPlanGraphic(g: TimelineGraphic, fps: number): Graphic {
  const { fromFrame, durationInFrames, ...rest } = g;
  return { ...rest, start: fromFrame / fps, end: (fromFrame + durationInFrames) / fps } as Graphic;
}

/**
 * Geometry checks that need no model: motion diagnostics and text in the caption band.
 * Times are mapped from scene-relative t onto the graphic's real timeline window.
 */
export function studioDeterministicIssues(timeline: {
  fps: number;
  width: number;
  height: number;
  graphics: TimelineGraphic[];
  captions?: { enabled: boolean };
}): DeterministicIssue[] {
  const issues: DeterministicIssue[] = [];
  for (const g of timeline.graphics) {
    if (g.enabled === false) continue;
    const start = g.fromFrame / timeline.fps;
    const dur = g.durationInFrames / timeline.fps;
    const at = (t: number | null) => start + Math.min(1, Math.max(0, t ?? 0.5)) * dur;
    for (const issue of diagnoseGraphic(asPlanGraphic(g, timeline.fps), { width: timeline.width, height: timeline.height })) {
      const sec = at(issue.t);
      issues.push({
        code: issue.code,
        graphicId: g.id,
        elementId: issue.elementId,
        fromSec: round2(Math.max(start, sec - 0.2)),
        toSec: round2(Math.min(start + dur, sec + 0.2)),
        message: `${issue.code}${issue.elementId ? ` ${issue.elementId}` : ''}: expected ${issue.expected}; found ${issue.actual}.`.slice(0, 400),
        severity: issue.severity,
      });
    }
    if (timeline.captions?.enabled) {
      const fitted = fitGraphicsToSafeArea([asPlanGraphic(g, timeline.fps)], { width: timeline.width, height: timeline.height, captions: true });
      const inBand = [...fitted.moved.map((id) => id.slice(id.indexOf(':') + 1)), ...fitted.unresolved];
      const bandTop = compositionSafeAreas(timeline.width, timeline.height, true).caption.y;
      for (const elementId of inBand) {
        const el = g.elements.find((e) => e.id === elementId);
        if (!el) continue;
        const hits = SAMPLE_T.filter((t) => bandOverlap(el, g.elements, t, bandTop - 0.012) > 0);
        const from = hits.length ? hits[0]! : 0;
        const to = hits.length ? hits[hits.length - 1]! : 1;
        issues.push({
          code: 'CAPTION_BAND',
          graphicId: g.id,
          elementId,
          fromSec: round2(at(from)),
          toSec: round2(at(to)),
          message: `Text "${(el.text ?? '').slice(0, 40)}" reaches the caption band (below y ${bandTop.toFixed(2)}).`,
          severity: fitted.unresolved.includes(elementId) ? 'error' : 'warning',
        });
      }
    }
  }
  return issues;
}

/** True when the element never shows inside the caption band at any sampled moment. */
export function captionBandClear(graphic: Pick<Graphic, 'elements'>, elementId: string, frame: { width: number; height: number }): boolean {
  const el = graphic.elements.find((e) => e.id === elementId);
  if (!el) return false;
  const bandTop = compositionSafeAreas(frame.width, frame.height, true).caption.y;
  return SAMPLE_T.every((t) => bandOverlap(el, graphic.elements, t, bandTop) <= 0.02);
}

/** Lines for the reviewer's ISSUES block. Untrusted text is the caller's job to sanitize. */
export function formatDeterministicIssues(issues: DeterministicIssue[], max = 24): string {
  if (!issues.length) return '(none)';
  return issues
    .slice(0, max)
    .map((issue) => `- [${issue.severity}] ${issue.graphicId ?? 'picture'}${issue.elementId ? `/${issue.elementId}` : ''} ${issue.fromSec.toFixed(1)}–${issue.toSec.toFixed(1)}s ${issue.code}: ${issue.message}`)
    .join('\n');
}

const round2 = (n: number) => Math.round(n * 100) / 100;
