import {
  DEFAULT_GENERATION_SETTINGS,
  DEFAULT_OPERATION_MODES,
  type AiEditPlan,
  type GenerationSettings,
  type OperationModes,
  type PlanOperations,
  type TranscriptData,
} from '@vf/contracts';
import type { MediaFacts } from '../src/planning/validate';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Transcript with evenly spaced words: each word lasts 0.3s followed by a 0.1s gap. */
export function makeTranscript(texts: string[], opts: { language?: 'en' | 'he'; gapAfter?: Record<number, number> } = {}): TranscriptData {
  let t = 0.5;
  const words = texts.map((text, i) => {
    const w = { i, text, start: r3(t), end: r3(t + 0.3), confidence: 0.9 };
    t += 0.4 + (opts.gapAfter?.[i] ?? 0);
    return w;
  });
  return {
    language: opts.language ?? 'en',
    durationSec: r3(t + 0.5),
    model: 'test',
    words,
    segments: words.length
      ? [{ startWord: 0, endWord: words.length - 1, start: words[0].start, end: words[words.length - 1].end, text: texts.join(' ') }]
      : [],
    correctedFromScript: false,
  };
}

export const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`);

export function media(transcript: TranscriptData, patch: Partial<MediaFacts> = {}): MediaFacts {
  return { durationSec: transcript.durationSec, hasAudio: true, transcript, ...patch };
}

export function settings(patch: Partial<Omit<GenerationSettings, 'operations'>> & { operations?: Partial<OperationModes> } = {}): GenerationSettings {
  return { ...DEFAULT_GENERATION_SETTINGS, ...patch, operations: { ...DEFAULT_OPERATION_MODES, ...patch.operations } };
}

export const NO_OPS: PlanOperations = {
  captions: false,
  silenceRemoval: false,
  cuts: false,
  reframe: false,
  zooms: false,
  animations: false,
  illustrations: false,
  transitions: false,
  color: false,
  music: false,
  soundEffects: false,
  audioEnhance: false,
  speed: false,
  layouts: false,
};

export function plan(patch: Partial<Omit<AiEditPlan, 'operations'>> & { operations?: Partial<PlanOperations> } = {}): AiEditPlan {
  return {
    title: 'Test',
    language: 'en',
    summary: '',
    segments: [],
    reframeFocus: { x: 0.5, y: 0.5 },
    overlays: [],
    zooms: [],
    transition: { style: 'none', fadeInOut: false },
    soundEffects: [],
    progressBar: false,
    highlightWords: [],
    layout: 'single',
    graphics: [],
    musicMood: 'none',
    colorGrade: 'none',
    notes: '',
    corrections: [],
    ...patch,
    operations: { ...NO_OPS, ...patch.operations },
  };
}

export const overlay = (patch: Partial<AiEditPlan['overlays'][number]> = {}): AiEditPlan['overlays'][number] => ({
  type: 'keyPoint',
  start: 0.5,
  end: 3,
  headline: 'Headline',
  subtext: null,
  items: [],
  value: null,
  icon: null,
  placement: 'top',
  ...patch,
});
