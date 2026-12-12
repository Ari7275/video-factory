import {
  GraphicSchema,
  ICON_NAMES,
  StudioPlanSchema,
  StudioProviderPlanSchema,
  compileIncomingGraphic,
  designTokenGuide,
  intelligenceBudget,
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

const ILLUSTRATED = new Set(['rect', 'ellipse', 'line', 'arrow', 'path', 'chart', 'particles', 'object', 'ring', 'icon']);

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

export function ingestStudioProviderPlan(raw: StudioProviderPlan, input: { music: boolean }): StudioPlan {
  const parsed = StudioProviderPlanSchema.parse(raw);
  let cursor = 0;
  const scenes = [];
  const graphics = [];
  for (const scene of parsed.scenes) {
    const spoken = scene.spokenText.replace(/\s+/g, ' ').trim();
    const title = scene.title.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!spoken || !title) continue;
    const duration = Math.min(40, Math.max(2.5, scene.durationSec || 6));
    const start = cursor;
    const end = cursor + duration;
    cursor = end;
    const id = scene.id.slice(0, 32);
    if (scene.graphic) {
      const compiled = compileIncomingGraphic({
        ...scene.graphic,
        id,
        label: (scene.graphic.label || title).slice(0, 80),
        start,
        end,
        enabled: scene.graphic.enabled !== false,
        background: scene.graphic.background === 'transparent' ? 'solid' : scene.graphic.background,
      });
      const graphic = GraphicSchema.safeParse(compiled);
      if (graphic.success && graphic.data.elements.some((element) => ILLUSTRATED.has(element.type))) {
        graphics.push(graphic.data);
      }
    }
    scenes.push({
      id,
      title,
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
  if (scenes.length < 1) throw new Error('The planner returned no speakable scenes.');
  if (graphics.length < 2) {
    throw new Error('The planner did not return illustrated scenes. A title card is not a diagram.');
  }
  const spoken = scenes.map((scene) => scene.spokenText).join(' ');
  const operations: OperationId[] = ['animations', 'illustrations', 'transitions', 'captions'];
  if (parsed.music && input.music) operations.push('music');
  if (parsed.soundEffects.length) operations.push('soundEffects');
  return StudioPlanSchema.parse({
    version: 1,
    title: parsed.title.replace(/\s+/g, ' ').trim().slice(0, 160) || scenes[0]!.title,
    language: detectLanguage(spoken),
    interpretation: parsed.interpretation.replace(/\s+/g, ' ').trim().slice(0, 2000),
    direction: parsed.direction.replace(/\s+/g, ' ').trim().slice(0, 2000),
    operations,
    scenes,
    graphics,
    soundEffects: parsed.soundEffects
      .filter((effect) => effect.at >= 0 && effect.at < cursor)
      .slice(0, 12)
      .map((effect) => ({ at: effect.at, kind: effect.kind })),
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
  return { plan: ingestStudioProviderPlan(result.data, { music: input.music }), prompt };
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
