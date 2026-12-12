import {
  STYLE_PRESETS,
  TimelineSchema,
  applyCueTimes,
  outputDimensions,
  resolveCueTimes,
  paginateCaptions,
  type GenerationSettings,
  type Graphic,
  type MotionSceneType,
  type StudioPlan,
  type StudioTimings,
  type Timeline,
} from '@vf/contracts';
import { studioPreflight, type PreflightReport } from '../layout/preflight';
import { buildSrt, type TimedWord } from '../timeline/captions';
import type { SpokenWord } from './align';
import type { DeterministicIssue } from '@vf/contracts';

export interface SceneWindow {
  id: string;
  durationSec: number;
}

export interface CompiledStudio {
  timeline: Timeline;
  timings: StudioTimings;
  srt: string;
  /**
   * Compose-time preflight: the timeline above is already corrected (caption anchors, graphic layout).
   * `issues` is what is left; write `{ issues, report }` to `<studio_compose dir>/preflight.json`.
   */
  preflight: { issues: DeterministicIssue[]; report: PreflightReport } | null;
}

const FPS = 30;

/** Turns a studio storyboard into the same timeline the existing renderer already plays. */
export function compileStudioTimeline(input: {
  plan: StudioPlan;
  settings: GenerationSettings;
  audience?: string;
  sceneDurations?: SceneWindow[];
  /** Measured or aligned words. When present, captions follow them instead of word length. */
  words?: SpokenWord[];
  /** Run the deterministic layout preflight (caption anchors, collision corrections). Default true. */
  preflight?: boolean;
}): CompiledStudio {
  const aspect = input.settings.aspectRatio === 'source' ? '16:9' : input.settings.aspectRatio;
  const { width, height } = outputDimensions(aspect, 1920, 1080);
  const durations = input.plan.scenes.map((scene) => {
    const override = input.sceneDurations?.find((item) => item.id === scene.id);
    return Math.max(0.8, override?.durationSec ?? scene.durationSec);
  });
  let cursor = 0;
  const windows = input.plan.scenes.map((scene, index) => {
    const start = cursor;
    cursor += durations[index]!;
    return { id: scene.id, startSec: round(start), endSec: round(cursor) };
  });
  const durationSec = Math.max(0.8, windows[windows.length - 1]?.endSec ?? 0);
  const durationInFrames = Math.max(1, Math.round(durationSec * FPS));
  const operations = new Set(input.plan.operations);
  const rtl = input.plan.language === 'he';
  const illustrated = input.plan.graphics.filter((graphic) => graphic.enabled !== false);
  const words: TimedWord[] = [];
  let wordIndex = 0;
  const supplied = (input.words ?? []).filter((word) => word.text && word.end > word.start);
  const spoken = supplied.length
    ? supplied
    : windows.flatMap((window) => {
        const scene = input.plan.scenes.find((item) => item.id === window.id);
        return scene?.spokenText ? timeWords(scene.spokenText, window.startSec, window.endSec) : [];
      });
  // Cue phrases resolve against the scene's own words: aligned words when the scene has any,
  // otherwise the spoken text spread by word length over the scene window.
  const cueWords = (window: { id: string; startSec: number; endSec: number }) => {
    const inside = supplied.filter((w) => w.start >= window.startSec - 0.05 && w.start < window.endSec);
    if (inside.length) return inside;
    const scene = input.plan.scenes.find((item) => item.id === window.id);
    return scene?.spokenText ? timeWords(scene.spokenText, window.startSec, window.endSec) : [];
  };
  for (const word of spoken) {
    words.push({
      i: wordIndex,
      text: word.text,
      start: word.start,
      end: word.end,
      highlight: false,
      confidence: null,
      reliable: true,
    });
    wordIndex += 1;
  }
  // Burned-in captions need the plan's captions operation AND the user's switch not set to Off.
  // Pages use the same measured pager as footage (preset-aware, at most two lines) on a plate,
  // and never cross a scene boundary. The SRT sidecar is still written from the words below.
  const captionsOn = operations.has('captions') && input.settings.operations.captions !== 'off';
  const pages = captionsOn
    ? paginateCaptions(words, { width, height }, STYLE_PRESETS[input.settings.style], true, {
        fps: FPS,
        totalFrames: durationInFrames,
        breaks: windows.slice(1).map((window) => window.startSec),
      })
    : [];
  const audience = input.audience?.trim() || null;
  const timeline = TimelineSchema.parse({
    version: 2,
    fps: FPS,
    width,
    height,
    durationInFrames,
    aspectRatio: aspect,
    language: input.plan.language,
    direction: rtl ? 'rtl' : 'ltr',
    style: input.settings.style,
    intensity: input.settings.animationIntensity,
    colorGrade: 'none',
    styleLook: illustrated.length ? false : operations.has('color'),
    title: input.plan.title,
    videoSrc: '',
    sourceWidth: width,
    sourceHeight: height,
    fit: 'contain',
    focusX: 0.5,
    focusY: 0.5,
    cuts: [{ srcStart: 0, srcEnd: durationSec, outStart: 0 }],
    zooms: [],
    drift: false,
    overlays: illustrated.length
      ? []
      : input.plan.scenes.map((scene, index) => {
          const window = windows[index]!;
          const fromFrame = Math.round(window.startSec * FPS);
          const toFrame = Math.round(window.endSec * FPS);
          return {
            id: scene.id,
            type: motionType(scene.visual, scene.items.length),
            fromFrame,
            durationInFrames: Math.max(1, toFrame - fromFrame),
            headline: scene.title,
            subtext: scene.visual === 'title' ? audience : null,
            items: scene.items,
            value: null,
            icon: null,
            placement: 'center' as const,
          };
        }),
    cast: input.plan.cast ?? [],
    graphics: placeGraphics(illustrated, windows, operations.has('transitions'), cueWords),
    layout: 'single',
    transition: { style: illustrated.length && operations.has('transitions') ? 'fade' : 'none', fadeInOut: operations.has('transitions') },
    soundEffects: input.plan.soundEffects
      .filter((effect) => effect.at >= 0 && effect.at < durationSec)
      .map((effect) => ({ frame: Math.min(durationInFrames - 1, Math.round(effect.at * FPS)), kind: effect.kind })),
    captions: { enabled: captionsOn && pages.length > 0, pages },
    showProgressBar: operations.has('animations'),
  });
  const checked = input.preflight === false ? null : studioPreflight(null, timeline);
  return {
    timeline: checked ? TimelineSchema.parse(checked.timeline) : timeline,
    timings: { durationSec, scenes: windows, narration: [] },
    srt: buildSrt(words, rtl),
    preflight: checked ? { issues: checked.issues, report: checked.report } : null,
  };
}

type Window = { id: string; startSec: number; endSec: number };
type CueWords = (window: Window) => { text: string; start: number; end: number }[];

/** Longest transition overlap, and its share of either scene. */
const MAX_LEAD_SEC = 0.8;
const MAX_LEAD_SHARE = 0.25;
const DEFAULT_TRANSITION_SEC = 0.5;

/**
 * Places graphics on the timeline. Each graphic's scene length is its own window
 * (`durationInFrames / fps`): the renderer, choreography and every layout check use that same value.
 * Cue phrases get their times from the scene's words. A transition other than `cut` starts the graphic
 * `leadInFrames` early, capped at 0.8 s and at 25% of either scene, and only when the scenes touch.
 */
function placeGraphics(graphics: Graphic[], windows: Window[], transitions: boolean, cueWords: CueWords) {
  const placed = graphics.map((graphic) => {
    const window = windows.find((item) => item.id === graphic.id);
    const start = window?.startSec ?? graphic.start;
    const end = Math.max(start + 0.8, window?.endSec ?? graphic.end);
    const { start: _start, end: _end, ...rest } = graphic;
    const durationInFrames = Math.max(1, Math.round((end - start) * FPS));
    const cued = rest.cues?.length ? applyCueTimes(rest, resolveCueTimes(rest, cueWords(window ?? { id: graphic.id, startSec: start, endSec: end }), start, durationInFrames / FPS)) : rest;
    return {
      ...cued,
      fromFrame: Math.round(start * FPS),
      durationInFrames,
      elements: transitions ? fadeElements(cued.elements) : cued.elements,
    };
  });
  if (!transitions) return placed;
  return placed.map((g, index) => {
    const kind = g.transition?.kind;
    if (!kind || kind === 'cut' || index === 0) return g;
    const prev = placed
      .filter((p) => p.fromFrame + p.durationInFrames <= g.fromFrame + 1 && p.fromFrame < g.fromFrame)
      .sort((a, b) => b.fromFrame + b.durationInFrames - (a.fromFrame + a.durationInFrames))[0];
    if (!prev || g.fromFrame - (prev.fromFrame + prev.durationInFrames) > 1) return g;
    const want = Math.max(0, g.transition?.dur ?? DEFAULT_TRANSITION_SEC);
    const sec = Math.min(want, MAX_LEAD_SEC, MAX_LEAD_SHARE * (g.durationInFrames / FPS), MAX_LEAD_SHARE * (prev.durationInFrames / FPS));
    const leadInFrames = Math.min(g.fromFrame, Math.round(sec * FPS));
    return leadInFrames > 0 ? { ...g, leadInFrames } : g;
  });
}

function fadeElements(elements: Graphic['elements']): Graphic['elements'] {
  return elements.map((element) => {
    // Elements with their own entrance (choreography) keep it; the scene fade is for older plans.
    if (element.choreo?.enter) return element;
    if (element.type === 'group' || element.tracks.some((track) => track.prop === 'opacity') || element.tracks.length >= 6) return element;
    return {
      ...element,
      tracks: [...element.tracks, { prop: 'opacity', keys: [{ t: 0, v: 0, ease: 'easeOut' }, { t: 0.16, v: 1, ease: 'easeOut' }] }],
    };
  });
}

function motionType(visual: StudioPlan['scenes'][number]['visual'], items: number): MotionSceneType {
  if (visual === 'title') return 'hookTitle';
  if (visual === 'quote') return 'quote';
  if (visual === 'footage') return 'lowerThird';
  if ((visual === 'process' || visual === 'comparison') && items >= 2) return 'bulletList';
  return 'keyPoint';
}

function timeWords(text: string, start: number, end: number): { text: string; start: number; end: number }[] {
  const parts = text.split(/\s+/).filter(Boolean).slice(0, 400);
  if (!parts.length || end <= start) return [];
  const weights = parts.map((part) => Math.max(1, [...part].length));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  const span = Math.max(0.2, end - start - 0.12);
  let cursor = start;
  return parts.map((word, index) => {
    const duration = (weights[index]! / sum) * span;
    const timed = { text: word, start: cursor, end: cursor + Math.max(0.06, duration) };
    cursor += duration;
    return timed;
  });
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
