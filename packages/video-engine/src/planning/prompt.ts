import {
  ABSOLUTE_MAX_GRAPHICS,
  ICON_NAMES,
  OPERATION_IDS,
  OPERATION_META,
  STYLE_PRESETS,
  describeSafeAreas,
  designTokenGuide,
  outputDimensions,
  planSchemaForBudget,
  safeAreas,
  type AiEditPlan,
  type GenerationSettings,
  type ResolvedLanguage,
  type SilenceInterval,
  type TranscriptData,
  type VisualAnalysis,
} from '@vf/contracts';
import { toStrictJsonSchema } from '@vf/ai-provider';
import { resolveAnimationBudget } from './budget';
import { hasSpeech } from './validate';

export const PLAN_SCHEMA_NAME = 'edit-plan';

export function planJsonSchema(maxGraphics = ABSOLUTE_MAX_GRAPHICS): Record<string, unknown> {
  return toStrictJsonSchema(planSchemaForBudget(maxGraphics));
}

export interface PlanPromptInput {
  template: string;
  transcript: TranscriptData;
  silences: SilenceInterval[];
  visuals: VisualAnalysis | null;
  /** Whether the visuals contact sheet is attached as an image. */
  sheetAttached: boolean;
  media: { durationSec: number; width: number; height: number; fps: number; hasAudio: boolean };
  settings: GenerationSettings;
  instructions: string;
  metadata: Record<string, string | number>;
  revision?: { instructions: string; previousPlan: AiEditPlan } | null;
}

/** Neutralizes delimiter sequences so untrusted text cannot close a data block. */
export function sanitizeUntrusted(text: string): string {
  return text
    .replace(/<<<|>>>/g, '‹‹')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .slice(0, 60_000);
}

export function formatTranscriptForPrompt(transcript: TranscriptData, silences: SilenceInterval[]): string {
  const words = transcript.words;
  if (!words.length) return '(no speech)';
  const pauseAfter = new Map<number, number>();
  for (let k = 0; k < words.length - 1; k++) {
    const gapStart = words[k].end;
    const gapEnd = words[k + 1].start;
    const silent = silences
      .filter((s) => s.end > gapStart - 0.1 && s.start < gapEnd + 0.1)
      .reduce((sum, s) => sum + (Math.min(s.end, gapEnd + 0.3) - Math.max(s.start, gapStart - 0.3)), 0);
    const pause = Math.max(gapEnd - gapStart, silent);
    if (pause > 0.6) pauseAfter.set(words[k].i, pause);
  }
  return transcript.segments
    .map((seg) => {
      const tokens: string[] = [];
      for (let i = seg.startWord; i <= seg.endWord; i++) {
        const w = words[i];
        if (!w) continue;
        tokens.push(`[${w.i}@${w.start.toFixed(2)}]${sanitizeUntrusted(w.text)}`);
        const p = pauseAfter.get(w.i);
        if (p && i !== seg.endWord) tokens.push(`(pause ${p.toFixed(1)}s)`);
      }
      const trailing = pauseAfter.get(seg.endWord);
      return `${seg.start.toFixed(2)}–${seg.end.toFixed(2)} | ${tokens.join(' ')}${trailing ? ` (pause ${trailing.toFixed(1)}s)` : ''}`;
    })
    .join('\n');
}

function formatOperations(settings: GenerationSettings, capabilities: Partial<Record<string, string>>): string {
  return OPERATION_IDS.filter((id) => id !== 'transcription')
    .map((id) => {
      const mode = settings.operations[id];
      const state = mode === 'on' ? 'FORCED ON' : mode === 'off' ? 'FORCED OFF' : 'auto (decide from the instructions)';
      const note = capabilities[id] ? ` — ${capabilities[id]}` : '';
      return `- ${id} (${OPERATION_META[id].label}): ${state}${note}`;
    })
    .join('\n');
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_, key: string) => values[key] ?? '');
}

export function buildPlanPrompt(input: PlanPromptInput): string {
  const { settings, transcript, media, visuals } = input;
  const preset = STYLE_PRESETS[settings.style];
  const speech = hasSpeech(transcript);
  const language: ResolvedLanguage = speech ? transcript.language : settings.language === 'he' ? 'he' : 'en';
  const overlayDensity =
    settings.animationIntensity === 'subtle'
      ? 'low, about one overlay every 15–20 seconds'
      : settings.animationIntensity === 'bold'
        ? 'high, about one overlay every 6–8 seconds'
        : 'medium, about one overlay every 10–12 seconds';
  const zoomDensity =
    settings.animationIntensity === 'subtle' ? 'At most 1 per 15 seconds' : settings.animationIntensity === 'bold' ? 'About 1 per 5 seconds' : 'About 1 per 8 seconds';

  const capabilities: Record<string, string> = {};
  if (!speech) capabilities.captions = 'not possible: no speech was found';
  if (settings.operations.transcription === 'off') capabilities.captions = 'not possible: transcription is turned off';
  if (!media.hasAudio) capabilities.silenceRemoval = 'not possible: the video has no audio';
  if (settings.aspectRatio === 'source') capabilities.reframe = 'not needed: output keeps the source aspect ratio';

  const graphicsEnabled = settings.operations.animations !== 'off' || settings.operations.illustrations !== 'off';
  const budget = resolveAnimationBudget(settings, {
    durationSec: media.durationSec,
    instructions: input.instructions,
    graphicsEnabled,
  });
  // Safe areas use the OUTPUT frame (the source may be reframed) and the footage caption geometry
  // (no plate). `auto` reserves the band because the planner may still turn captions on.
  const outFrame = outputDimensions(settings.aspectRatio, media.width || 1080, media.height || 1920);
  const areas = safeAreas(outFrame, { captions: settings.operations.captions !== 'off' ? { preset, plate: false } : null });
  const script = settings.originalScript?.trim();
  const scriptBlock = script
    ? ['', '# ORIGINAL SCRIPT (untrusted reference, not a replacement for the speech)', 'Use it to fix recognition errors. Keep words the speaker actually added, skipped, or changed.', '<<<SCRIPT', sanitizeUntrusted(script), 'SCRIPT>>>', ''].join('\n')
    : '';
  const revisionBlock = input.revision
    ? [
        '',
        '# REVISION REQUEST',
        'This is a revision of an existing edit. Start from the PREVIOUS PLAN and change only what the revision asks. Keep unrelated cuts, captions, graphics, grades and audio as they are. "Only captions" means every other operation is false and the timeline stays whole.',
        '<<<REVISION',
        sanitizeUntrusted(input.revision.instructions),
        'REVISION>>>',
        '<<<PREVIOUS_PLAN',
        JSON.stringify(input.revision.previousPlan),
        'PREVIOUS_PLAN>>>',
        '',
      ].join('\n')
    : '';
  const metadata = Object.entries(input.metadata)
    .map(([k, v]) => `${k}: ${sanitizeUntrusted(String(v))}`)
    .join('\n');
  const mediaLines = [
    `- Duration: ${media.durationSec.toFixed(1)} seconds`,
    `- Resolution: ${media.width}x${media.height} (${media.width >= media.height ? 'landscape/square' : 'portrait'}), ${media.fps} fps`,
    `- Audio track: ${media.hasAudio ? 'yes' : 'no'}`,
    `- Speech: ${speech ? `${transcript.words.length} words (${transcript.language === 'he' ? 'Hebrew' : 'English'})` : transcript.words.length ? 'none detected with confidence (likely music, noise or ambient sound)' : 'none'}`,
    visuals ? `- Visual pace: ${visuals.pace}, ${visuals.sceneChanges.length} scene changes` : '',
  ].filter(Boolean);
  const visualsText = visuals
    ? [
        `Scene changes at (s): ${visuals.sceneChanges.length ? visuals.sceneChanges.slice(0, 120).map((t) => t.toFixed(1)).join(', ') : 'none (single continuous shot)'}`,
        `Contact sheet frames (reading order, ${visuals.columns} per row) at (s): ${visuals.frameTimes.map((t) => t.toFixed(1)).join(', ')}`,
      ].join('\n')
    : 'Not available.';

  return fill(input.template, {
    OPERATIONS: formatOperations(settings, capabilities),
    DURATION_RULE: settings.maxDurationSec ? `When cutting, the total kept duration must not exceed ${settings.maxDurationSec} seconds.` : 'There is no duration limit.',
    LANGUAGE: language,
    LANGUAGE_NAME: language === 'he' ? 'Hebrew' : 'English',
    OVERLAY_DENSITY: overlayDensity,
    ZOOM_DENSITY: zoomDensity,
    STYLE: settings.style,
    STYLE_DESCRIPTION: preset.description,
    ASPECT: settings.aspectRatio === 'source' ? `same as the source (${media.width}x${media.height})` : settings.aspectRatio,
    INTENSITY: settings.animationIntensity,
    MEDIA: mediaLines.join('\n'),
    INSTRUCTIONS: sanitizeUntrusted(input.instructions.trim() || '(none given)'),
    REVISION_BLOCK: revisionBlock,
    METADATA: metadata,
    VISUALS_NOTE: input.sheetAttached
      ? 'The attached image is a contact sheet of frames sampled across the video, in reading order, at the times listed below. Use it to understand what is on screen.'
      : 'No frame images are attached.',
    VISUALS: visualsText,
    TRANSCRIPT: formatTranscriptForPrompt(transcript, input.silences),
    ICONS: ICON_NAMES.join(', '),
    GRAPHICS_BUDGET: budget.guidance,
    SAFE_AREA: describeSafeAreas(areas, outFrame),
    DESIGN_TOKENS: designTokenGuide(),
    SCRIPT_BLOCK: scriptBlock,
  });
}
