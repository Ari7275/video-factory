import {
  INTENSITY_FACTORS,
  STYLE_PRESETS,
  captionDensityFor,
  outputDimensions,
  type AiEditPlan,
  type AiOverlay,
  type GenerationSettings,
  type MotionScene,
  type SilenceInterval,
  type Timeline,
  type TranscriptData,
  type Zoom,
} from '@vf/contracts';
import { buildCaptionPages, mapWordsToOutput, type TimedWord } from './captions';
import { buildCutList, mapSourceTime, totalOutputDuration } from './cuts';

export interface MotionSpec extends AiOverlay {
  id: string;
}

const MIN_SCENE_SEC: Partial<Record<AiOverlay['type'], number>> = { keyword: 0.9, stat: 1.8, bulletList: 2.5, illustration: 1.4 };
const MAX_SCENE_SEC: Partial<Record<AiOverlay['type'], number>> = { keyword: 2.2, bulletList: 10, hookTitle: 4.5, lowerThird: 4.5, illustration: 5 };

/** Stage 8: turns validated overlays into stable, fully-specified declarative motion assets. */
export function resolveMotionSpecs(plan: AiEditPlan, output: { width: number; height: number }): MotionSpec[] {
  const tall = output.height > output.width * 1.2;
  return plan.overlays.map((o, k) => ({
    ...o,
    id: `${o.type}-${k + 1}`,
    // Bottom placement collides with captions and platform UI in vertical video.
    placement: tall && plan.operations.captions && o.placement === 'bottom' && o.type !== 'lowerThird' && o.type !== 'callToAction' ? 'center' : o.placement,
  }));
}

export interface BuildTimelineInput {
  plan: AiEditPlan;
  specs: MotionSpec[];
  /** Empty when transcription was skipped or the video has no speech. */
  transcript: TranscriptData;
  silences: SilenceInterval[];
  settings: GenerationSettings;
  fps: number;
  durationSec: number;
  sourceWidth: number;
  sourceHeight: number;
  videoSrc?: string;
}

export interface BuiltTimeline {
  timeline: Timeline;
  words: TimedWord[];
}

export function buildTimeline(input: BuildTimelineInput): BuiltTimeline {
  const { plan, transcript, settings, fps } = input;
  const ops = plan.operations;
  const preset = STYLE_PRESETS[settings.style];
  const factors = INTENSITY_FACTORS[settings.animationIntensity];
  const dims = outputDimensions(settings.aspectRatio, input.sourceWidth, input.sourceHeight);
  const cuts = buildCutList(plan.segments, transcript, input.silences, { fps, preset, removeSilence: ops.silenceRemoval }, input.durationSec);
  if (!cuts.length) throw new Error('The edit plan produced no usable video segments.');
  const totalSec = totalOutputDuration(cuts);
  const totalFrames = Math.max(1, Math.round(totalSec * fps));
  const toFrame = (srcT: number) => Math.min(totalFrames - 1, Math.max(0, Math.round((mapSourceTime(cuts, srcT) ?? 0) * fps)));

  const sameAspect = Math.abs(dims.width / dims.height - input.sourceWidth / input.sourceHeight) < 0.01;
  const fit: Timeline['fit'] = sameAspect || ops.reframe ? 'cover' : 'contain';

  // Overlays.
  const overlays: MotionScene[] = [];
  const firstKept = cuts[0].srcStart;
  for (const spec of input.specs) {
    let from = spec.start <= firstKept + 0.05 ? 0 : toFrame(spec.start);
    let to = toFrame(spec.end);
    const minF = Math.round((MIN_SCENE_SEC[spec.type] ?? 1.6) * fps);
    const maxF = Math.round((MAX_SCENE_SEC[spec.type] ?? 6.5) * fps);
    if (to - from < minF) to = from + minF;
    if (to - from > maxF) to = from + maxF;
    const prev = overlays[overlays.length - 1];
    if (prev && from < prev.fromFrame + prev.durationInFrames) {
      const prevEnd = from - 2;
      if (prevEnd - prev.fromFrame >= Math.round(fps * 0.8)) prev.durationInFrames = prevEnd - prev.fromFrame;
      else from = prev.fromFrame + prev.durationInFrames + 2;
    }
    to = Math.min(to, totalFrames);
    if (to - from < Math.round(fps * 0.6)) continue;
    overlays.push({
      id: spec.id,
      type: spec.type,
      fromFrame: from,
      durationInFrames: to - from,
      headline: spec.headline,
      subtext: spec.subtext,
      items: spec.items,
      value: spec.value,
      icon: spec.icon,
      placement: spec.placement,
    });
  }

  // Zooms, spaced at least 2.5 seconds apart.
  const zooms: Zoom[] = [];
  let lastZoomEnd = -Infinity;
  for (const z of plan.zooms) {
    const from = toFrame(z.at);
    const punch = z.effect === 'punchZoom';
    const dur = Math.round((punch ? 1.4 : 3.2) * fps);
    if (from < lastZoomEnd + fps * 2.5 || from >= totalFrames - 6) continue;
    const durationInFrames = Math.min(dur, totalFrames - from);
    zooms.push({
      fromFrame: from,
      durationInFrames,
      scale: Math.min(1.6, 1 + (punch ? 0.09 : 0.06) * factors.zoom),
      kind: punch ? 'punch' : 'slow',
      originX: z.focus.x,
      originY: z.focus.y,
    });
    lastZoomEnd = from + durationInFrames;
  }

  // Words are always mapped so an SRT sidecar can be exported; burned-in pages require the captions operation.
  const timedWords = mapWordsToOutput(transcript, cuts, new Set(plan.highlightWords));
  const pages = ops.captions ? buildCaptionPages(timedWords, preset, fps, totalFrames, captionDensityFor(dims.width, dims.height)) : [];
  const rtl = plan.language === 'he';

  const timeline: Timeline = {
    version: 2,
    fps,
    width: dims.width,
    height: dims.height,
    durationInFrames: totalFrames,
    aspectRatio: settings.aspectRatio,
    language: plan.language,
    direction: rtl ? 'rtl' : 'ltr',
    style: settings.style,
    intensity: settings.animationIntensity,
    colorGrade: plan.colorGrade,
    styleLook: ops.color,
    title: plan.title,
    videoSrc: input.videoSrc ?? '',
    sourceWidth: input.sourceWidth,
    sourceHeight: input.sourceHeight,
    fit,
    focusX: plan.reframeFocus.x,
    focusY: plan.reframeFocus.y,
    cuts,
    zooms,
    drift: ops.zooms && settings.style === 'cinematic',
    overlays,
    transition: plan.transition,
    soundEffects: plan.soundEffects.map((s) => ({ frame: toFrame(s.at), kind: s.kind })),
    captions: { enabled: ops.captions && pages.length > 0, pages },
    graphics: plan.graphics.flatMap((g) => {
      const from = g.start <= firstKept + 0.05 ? 0 : toFrame(g.start);
      const to = Math.min(totalFrames, Math.max(from + 2, toFrame(g.end)));
      if (to - from < 2 || from >= totalFrames) return [];
      const { start: _start, end: _end, ...rest } = g;
      return [{ ...rest, fromFrame: from, durationInFrames: to - from }];
    }),
    layout: plan.layout ?? 'single',
    showProgressBar: ops.animations && plan.progressBar,
  };
  return { timeline, words: timedWords };
}

/**
 * Frames a reviewer should see. Graphics are sampled near the end, after
 * keyframes (t is 0–1 over the graphic) have drawn. Overlays use the middle.
 */
export function reviewSampleFrames(timeline: {
  durationInFrames: number;
  overlays: { fromFrame: number; durationInFrames: number }[];
  graphics?: { fromFrame: number; durationInFrames: number }[];
}): number[] {
  const at = (from: number, duration: number, frac: number) => {
    if (duration <= 1) return from;
    return Math.min(from + duration - 1, from + Math.max(1, Math.round((duration - 1) * frac)));
  };
  const frames = [
    ...timeline.overlays.slice(0, 4).map((o) => at(o.fromFrame, o.durationInFrames, 0.5)),
    ...(timeline.graphics ?? []).slice(0, 4).map((g) => at(g.fromFrame, g.durationInFrames, 0.96)),
  ];
  if (!frames.length) frames.push(Math.min(timeline.durationInFrames - 1, Math.round(timeline.durationInFrames / 2)));
  return [...new Set(frames.map((f) => Math.max(0, f)))].slice(0, 6);
}
