import {
  GraphicSchema,
  ICON_NAMES,
  StudioPlanSchema,
  StudioProviderPlanSchema,
  compileIncomingGraphic,
  designTokenGuide,
  intelligenceBudget,
  parseCastWire,
  type GenerationSettings,
  type IntelligenceProfile,
  type OperationId,
  type StudioPlan,
  type StudioProviderPlan,
  type StudioSection,
} from '@vf/contracts';
import { toStrictJsonSchema, type AiProvider, type StructuredRequest } from '@vf/ai-provider';
import { sanitizeUntrusted } from '../planning/prompt';
import { detectLanguage } from './local-plan';

export interface StudioPlanRequest {
  title: string;
  sections: StudioSection[];
  instructions: string;
  audience: string;
  tone: string;
  targetDurationSec: number;
  narration: 'none' | 'system' | 'recording';
  music: boolean;
  intelligence: IntelligenceProfile;
  settings: GenerationSettings;
  template: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxAttempts?: number;
  beforeAttempt?: StructuredRequest<unknown>['beforeAttempt'];
  onAttempt?: StructuredRequest<unknown>['onAttempt'];
  onLog?: (level: 'info' | 'warn' | 'debug', message: string) => void;
}

const ILLUSTRATED = new Set(['rect', 'ellipse', 'line', 'arrow', 'path', 'chart', 'particles', 'object', 'ring', 'icon', 'character']);

/**
 * A provider plan that cannot be used. `retryable` is false when asking the same provider again with the
 * same request cannot change the outcome, so the job should not spend another call on it.
 */
export class StudioPlanIngestError extends Error {
  constructor(
    readonly code: 'STUDIO_PLAN_EMPTY' | 'STUDIO_PLAN_NOT_ILLUSTRATED',
    message: string,
    readonly hint: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'StudioPlanIngestError';
  }
}

export function studioPlanJsonSchema(): Record<string, unknown> {
  return toStrictJsonSchema(StudioProviderPlanSchema);
}

export function buildStudioPlanPrompt(input: StudioPlanRequest): string {
  const language = input.settings.language === 'he' || input.settings.language === 'en' ? input.settings.language : detectLanguage(input.sections.map((section) => section.text).join(' '));
  const words = language === 'he' ? Math.round((input.targetDurationSec / 60) * 120) : Math.round((input.targetDurationSec / 60) * 150);
  const scenes = input.targetDurationSec <= 45 ? '3 to 5 scenes' : input.targetDurationSec <= 90 ? '4 to 7 scenes' : '5 to 8 scenes';
  const look = input.settings.style === 'cinematic' ? 'cinematic' : input.settings.style === 'minimal' ? 'minimal' : input.settings.style === 'energetic' ? 'infographic' : 'scientific';
  const narration =
    input.narration === 'none'
      ? 'Text on screen only. durationSec is how long the picture stays up.'
      : input.narration === 'recording'
        ? 'The viewer will hear a recording. Write spokenText as the line that matches that part of the source.'
        : 'A system voice will read spokenText aloud. Write speech, not a slide title.';
  const source = formatSource(input.sections);
  const note = source.truncated ? 'The source was shortened to fit this request. Do not invent the missing pages.' : 'This is the source available to you.';
  const budget = intelligenceBudget(input.intelligence);
  return input.template
    .replaceAll('{{LANGUAGE_NAME}}', language === 'he' ? 'Hebrew' : 'English')
    .replaceAll('{{TARGET}}', String(input.targetDurationSec))
    .replaceAll('{{WORDS}}', String(words))
    .replaceAll('{{SCENE_GUIDE}}', scenes)
    .replaceAll('{{LOOK}}', look)
    .replaceAll('{{INSTRUCTIONS}}', sanitizeUntrusted(input.instructions.trim() || '(none)'))
    .replaceAll('{{AUDIENCE}}', sanitizeUntrusted(input.audience.trim() || '(not specified)'))
    .replaceAll('{{TONE}}', sanitizeUntrusted(input.tone.trim() || '(not specified)'))
    .replaceAll('{{NARRATION}}', narration)
    .replaceAll('{{BUDGET}}', budget.guidance)
    .replaceAll('{{ICONS}}', ICON_NAMES.join(', '))
    .replaceAll('{{DESIGN}}', designTokenGuide())
    .replaceAll('{{SOURCE_NOTE}}', note)
    .replaceAll('{{SOURCE}}', source.text);
}

export interface StudioIngestOptions {
  music: boolean;
  /** The brief's narration. With `none` a scene is a picture with no words, and empty spokenText is expected. */
  narration?: 'none' | 'system' | 'recording';
  /** False when the user's captions switch is Off, so the plan does not ask for captions. Default true. */
  captions?: boolean;
}

export function ingestStudioProviderPlan(raw: StudioProviderPlan, input: StudioIngestOptions): StudioPlan {
  const parsed = StudioProviderPlanSchema.parse(raw);
  const silent = input.narration === 'none';
  let cursor = 0;
  const scenes = [];
  const graphics = [];
  let wireGraphics = 0;
  const usedIds = new Set<string>();
  for (const [index, scene] of parsed.scenes.entries()) {
    const spoken = scene.spokenText.replace(/\s+/g, ' ').trim();
    const label = scene.graphic?.label?.replace(/\s+/g, ' ').trim() ?? '';
    // A scene is a picture with or without words. Empty speech is a silent scene (the narration stage writes
    // a gap of the scene's length), never a reason to drop a valid picture.
    const title = (scene.title.replace(/\s+/g, ' ').trim() || label || spoken.split(/(?<=[.!?。])\s/)[0] || '').slice(0, 120).trim();
    if (!spoken && !title && !scene.graphic) continue;
    const duration = Math.min(40, Math.max(2.5, Number.isFinite(scene.durationSec) && scene.durationSec > 0 ? scene.durationSec : 6));
    const start = cursor;
    const end = cursor + duration;
    let id = scene.id.slice(0, 32);
    if (usedIds.has(id)) id = `${id.slice(0, 28)}-${index}`;
    usedIds.add(id);
    let graphicKept = false;
    if (scene.graphic) {
      wireGraphics += 1;
      const compiled = compileIncomingGraphic({
        ...scene.graphic,
        id,
        label: (scene.graphic.label || title || id).slice(0, 80),
        start,
        end,
        enabled: scene.graphic.enabled !== false,
        background: scene.graphic.background === 'transparent' ? 'solid' : scene.graphic.background,
      });
      const graphic = GraphicSchema.safeParse(compiled);
      if (graphic.success && graphic.data.elements.some((element) => ILLUSTRATED.has(element.type))) {
        graphics.push(graphic.data);
        graphicKept = true;
      }
    }
    // A scene with no words and no picture has nothing to show.
    if (!spoken && !graphicKept && !(silent && title)) continue;
    cursor = end;
    scenes.push({
      id,
      title: title || id,
      spokenText: spoken.slice(0, 3200),
      purpose: (scene.purpose || 'Explain the source').slice(0, 200),
      visual: 'diagram' as const,
      subject: null,
      items: [],
      assetId: null,
      trimStartSec: 0,
      durationSec: Math.round(duration * 10) / 10,
      sourceRefs: scene.sourceRefs.slice(0, 16),
      startWord: null,
    });
  }
  if (scenes.length < 1) {
    throw new StudioPlanIngestError(
      'STUDIO_PLAN_EMPTY',
      'The planner returned no usable scenes.',
      'Try the video again. A failed attempt still counts toward the budget.',
      true,
    );
  }
  if (graphics.length < 2) {
    // When the planner did send pictures and they could not be compiled, asking again with the same request
    // reproduces the same contract mismatch; only an empty answer is worth another call.
    const deterministic = wireGraphics >= 2;
    throw new StudioPlanIngestError(
      'STUDIO_PLAN_NOT_ILLUSTRATED',
      deterministic
        ? `The planner's pictures could not be drawn (${graphics.length} of ${wireGraphics} usable). A title card is not a diagram.`
        : 'The planner did not return illustrated scenes. A title card is not a diagram.',
      deterministic ? 'Simplify the creative instructions or switch to offline planning, then make the video again.' : 'Try the video again. A failed attempt still counts toward the budget.',
      !deterministic,
    );
  }
  const spoken = scenes.map((scene) => scene.spokenText).join(' ');
  const languageSample = spoken.trim() || scenes.map((scene) => scene.title).join(' ');
  const operations: OperationId[] = ['animations', 'illustrations', 'transitions'];
  if (input.captions !== false) operations.push('captions');
  if (parsed.music && input.music) operations.push('music');
  if (parsed.soundEffects.length) operations.push('soundEffects');
  const cast = parseCastWire(parsed.cast ?? []);
  return StudioPlanSchema.parse({
    version: 1,
    title: parsed.title.replace(/\s+/g, ' ').trim().slice(0, 160) || scenes[0]!.title,
    language: detectLanguage(languageSample),
    interpretation: parsed.interpretation.replace(/\s+/g, ' ').trim().slice(0, 2000),
    direction: parsed.direction.replace(/\s+/g, ' ').trim().slice(0, 2000),
    operations,
    scenes,
    graphics,
    soundEffects: parsed.soundEffects
      .filter((effect) => effect.at >= 0 && effect.at < cursor)
      .slice(0, 12)
      .map((effect) => ({ at: effect.at, kind: effect.kind })),
    ...(cast.length ? { cast } : {}),
  });
}

export async function planStudioWithProvider(provider: AiProvider, input: StudioPlanRequest): Promise<{ plan: StudioPlan; prompt: string }> {
  const prompt = buildStudioPlanPrompt(input);
  const result = await provider.generateStructured({
    schemaName: 'studio-plan',
    prompt,
    schema: StudioProviderPlanSchema,
    jsonSchema: studioPlanJsonSchema(),
    signal: input.signal,
    timeoutMs: input.timeoutMs,
    maxAttempts: input.maxAttempts ?? 2,
    beforeAttempt: input.beforeAttempt,
    onAttempt: input.onAttempt,
    onLog: input.onLog,
  });
  return { plan: ingestStudioProviderPlan(result.data, { music: input.music, narration: input.narration, captions: input.settings.operations.captions !== 'off' }), prompt };
}

function formatSource(sections: StudioSection[]): { text: string; truncated: boolean } {
  const blocks = sections.map((section) => {
    const heading = section.heading ? `${section.heading}\n` : '';
    return `[${section.id}] ${heading}${section.text}`.trim();
  });
  const joined = blocks.join('\n\n');
  const clean = sanitizeUntrusted(joined);
  return { text: clean, truncated: joined.length > clean.length };
}
