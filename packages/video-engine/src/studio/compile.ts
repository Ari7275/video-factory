import {
  TimelineSchema,
  outputDimensions,
  type GenerationSettings,
  type MotionSceneType,
  type StudioPlan,
  type StudioTimings,
  type Timeline,
} from '@vf/contracts';
import { buildSrt, type TimedWord } from '../timeline/captions';

export interface SceneWindow {
  id: string;
  durationSec: number;
}

export interface CompiledStudio {
  timeline: Timeline;
  timings: StudioTimings;
  srt: string;
}

const FPS = 30;

/** Turns a studio storyboard into the same timeline the existing renderer already plays. */
export function compileStudioTimeline(input: {
  plan: StudioPlan;
  settings: GenerationSettings;
  audience?: string;
  sceneDurations?: SceneWindow[];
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
  const words: TimedWord[] = [];
  let wordIndex = 0;
  for (const window of windows) {
    const scene = input.plan.scenes.find((item) => item.id === window.id);
    if (!scene?.spokenText) continue;
    for (const word of timeWords(scene.spokenText, window.startSec, window.endSec)) {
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
  }
  const pages = captionPages(words, FPS);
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
    styleLook: operations.has('color'),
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
    overlays: input.plan.scenes.map((scene, index) => {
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
        placement: 'center',
      };
    }),
    graphics: [],
    layout: 'single',
    transition: { style: 'none', fadeInOut: operations.has('transitions') },
    soundEffects: [],
    captions: { enabled: operations.has('captions') && pages.length > 0, pages },
    showProgressBar: operations.has('animations'),
  });
  return {
    timeline,
    timings: { durationSec, scenes: windows, narration: [] },
    srt: buildSrt(words, rtl),
  };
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

function captionPages(words: TimedWord[], fps: number) {
  const pages: Timeline['captions']['pages'] = [];
  let bucket: TimedWord[] = [];
  let chars = 0;
  const flush = () => {
    if (!bucket.length) return;
    const from = bucket[0]!.start;
    const to = bucket[bucket.length - 1]!.end;
    pages.push({
      fromFrame: Math.round(from * fps),
      toFrame: Math.max(Math.round(from * fps) + 1, Math.round(to * fps)),
      tokens: bucket.map((word) => ({
        text: word.text,
        fromFrame: Math.round(word.start * fps),
        toFrame: Math.max(Math.round(word.start * fps) + 1, Math.round(word.end * fps)),
        highlight: false,
      })),
    });
    bucket = [];
    chars = 0;
  };
  for (const word of words) {
    if (bucket.length && (chars + word.text.length > 42 || bucket.length >= 8)) flush();
    bucket.push(word);
    chars += word.text.length + 1;
  }
  flush();
  return pages;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
