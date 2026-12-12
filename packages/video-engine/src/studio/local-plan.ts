import {
  StudioPlanSchema,
  type Language,
  type OperationId,
  type StudioPlan,
  type StudioSection,
} from '@vf/contracts';

export interface LocalPlanInput {
  title: string;
  sections: StudioSection[];
  language: Language;
  targetDurationSec: number;
  narration: 'none' | 'system' | 'recording';
  mode: 'audio' | 'document' | 'prompt' | 'media';
  music: boolean;
  /** When set, scene lengths follow the recording instead of the target. */
  recordingDurationSec?: number | null;
  /** False when the user's captions switch is Off. Default true. compileStudioTimeline also honors the switch. */
  captions?: boolean;
}

export interface LocalPlanResult {
  plan: StudioPlan;
  truncated: boolean;
}

const MAX_SCENES = 16;

/**
 * Builds a storyboard from the user's own words.
 * It does not paraphrase, and it does not call a model.
 */
export function planStudioLocal(input: LocalPlanInput): LocalPlanResult {
  const blocks = input.sections
    .map((section) => ({
      id: section.id,
      heading: section.heading?.trim() || null,
      text: section.text.replace(/\s+/g, ' ').trim(),
      raw: section.text.trim(),
      assetId: section.assetId,
      startSec: section.startSec,
      endSec: section.endSec,
    }))
    .filter((block) => block.text.length > 0);
  if (!blocks.length) throw new Error('There is no text to turn into a video.');

  const language = input.language === 'auto' ? detectLanguage(blocks.map((block) => block.text).join(' ')) : input.language;
  const timed = blocks.every((block) => block.startSec !== null && block.endSec !== null && block.endSec > block.startSec);
  let truncated = false;
  let kept = blocks;
  if (!timed && kept.length > MAX_SCENES - 1) {
    const head = kept.slice(0, MAX_SCENES - 2);
    const rest = kept.slice(MAX_SCENES - 2);
    const merged = rest.map((block) => block.raw).join('\n\n');
    head.push({ ...rest[0]!, text: merged.replace(/\s+/g, ' ').trim().slice(0, 3200), raw: merged.slice(0, 100_000) });
    kept = head;
    truncated = merged.length > 3200;
  }

  const title = clip(input.title.trim() || kept[0]!.heading || firstSentence(kept[0]!.text), 120) || 'Untitled';
  const content = kept.map((block) => {
    const items = listItems(block.raw);
    const spoken = clip(block.raw.replace(/\s+/g, ' ').trim(), 3200);
    const heading = clip(block.heading || firstSentence(spoken), 120);
    return { block, items, spoken, heading };
  });

  const single = !timed && content.length === 1 && content[0]!.spoken.length < 280;
  const scenes = single
    ? [
        scene({
          index: 1,
          title,
          spoken: content[0]!.spoken,
          visual: 'title',
          items: content[0]!.items,
          ref: content[0]!.block.id,
          assetId: content[0]!.block.assetId,
          durationSec: 1,
        }),
      ]
    : timed
      ? content.map((item, index) =>
          scene({
            index: index + 1,
            title: index === 0 ? title : item.heading,
            spoken: item.spoken,
            visual: index === 0 && item.spoken.length < 80 ? 'title' : visualFor(item.block.raw, item.items),
            items: item.items,
            ref: item.block.id,
            assetId: item.block.assetId,
            durationSec: 1,
          }),
        )
      : [
          scene({
            index: 1,
            title,
            spoken: title,
            visual: 'title',
            items: [],
            ref: content[0]!.block.id,
            assetId: null,
            durationSec: 1,
          }),
          ...content.map((item, index) =>
            scene({
              index: index + 2,
              title: item.heading,
              spoken: item.spoken,
              visual: visualFor(item.block.raw, item.items),
              items: item.items,
              ref: item.block.id,
              assetId: item.block.assetId,
              durationSec: 1,
            }),
          ),
        ];

  const durations = timed
    ? durationsOnClock(content, input.recordingDurationSec ?? content[content.length - 1]!.block.endSec ?? input.targetDurationSec)
    : fitDurations(
        scenes.map((item) => Math.max(12, item.spokenText.length)),
        input.targetDurationSec,
      );
  durations.forEach((duration, index) => {
    scenes[index]!.durationSec = duration;
  });

  const operations: OperationId[] = ['animations', 'illustrations', 'transitions', 'color'];
  if (input.captions !== false) operations.push('captions');
  if (input.music) operations.push('music');
  if (input.mode === 'audio') operations.push('transcription');

  const plan = StudioPlanSchema.parse({
    version: 1,
    title,
    language,
    operations,
    scenes,
  });
  return { plan, truncated };
}

export function detectLanguage(text: string): 'he' | 'en' {
  const hebrew = text.match(/\p{Script=Hebrew}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return hebrew > latin ? 'he' : 'en';
}

function scene(input: {
  index: number;
  title: string;
  spoken: string;
  visual: 'title' | 'process' | 'comparison' | 'diagram' | 'quote' | 'product' | 'footage';
  items: string[];
  ref: string;
  assetId: string | null;
  durationSec: number;
}) {
  return {
    id: `scene-${String(input.index).padStart(2, '0')}`,
    title: input.title || 'Untitled',
    spokenText: input.spoken,
    purpose: 'From the source',
    visual: input.visual,
    subject: null,
    items: input.items,
    assetId: input.assetId,
    trimStartSec: 0,
    durationSec: input.durationSec,
    sourceRefs: [input.ref.slice(0, 128)],
    startWord: null,
  };
}

function visualFor(text: string, items: string[]): 'process' | 'comparison' | 'quote' | 'diagram' {
  if (items.length === 2 && /(?:\bvs\.?\b|מול)/i.test(text)) return 'comparison';
  if (items.length >= 2) return 'process';
  const trimmed = text.trim();
  if (trimmed.length < 240 && /^["“«]/.test(trimmed)) return 'quote';
  return 'diagram';
}

function listItems(text: string): string[] {
  return text
    .split('\n')
    .flatMap((line) => {
      const match = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line.trim());
      return match ? [clip(match[1]!, 100)] : [];
    })
    .filter(Boolean)
    .slice(0, 6);
}

function firstSentence(text: string): string {
  const match = /^(.{1,120}?)[.!?](?:\s|$)/.exec(text);
  return (match?.[1] ?? text).trim();
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : clean.slice(0, max - 1).trimEnd();
}

function fitDurations(weights: number[], target: number): number[] {
  const min = 2.5;
  const safe = weights.map((weight) => Math.max(1, weight));
  const sum = safe.reduce((total, weight) => total + weight, 0);
  const stretched = safe.map((weight) => Math.max(min, (weight / sum) * target));
  const stretchedSum = stretched.reduce((total, value) => total + value, 0);
  const scaled = stretched.map((value) => Math.round(value * (target / stretchedSum) * 10) / 10);
  const drift = Math.round((target - scaled.reduce((total, value) => total + value, 0)) * 10) / 10;
  scaled[scaled.length - 1] = Math.max(min, Math.round((scaled[scaled.length - 1]! + drift) * 10) / 10);
  return scaled;
}

/** Scenes run from the start of the recording to the next phrase, so the picture stays with the voice. */
function durationsOnClock(content: { block: { startSec: number | null } }[], recordingDuration: number): number[] {
  const end = Math.max(recordingDuration, 0.8);
  const starts = [0, ...content.slice(1).map((item) => item.block.startSec ?? 0)];
  return content.map((_, index) => {
    const next = index + 1 < content.length ? Math.max(starts[index]!, starts[index + 1]!) : end;
    return Math.max(0.8, next - starts[index]!);
  });
}
