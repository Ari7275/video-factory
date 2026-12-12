import { randomUUID } from 'node:crypto';
import { constants, existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AiEditPlanSchema,
  ingestPlan,
  QualityReviewSchema,
  RepairVerificationSchema,
  clampQualityReview,
  RepairPatchWireSchema,
  OPERATION_META,
  STYLE_PRESETS,
  describeSafeAreas,
  outputDimensions,
  safeAreas,
  planSchemaForBudget,
  type AiEditPlan,
  type JobQualityDto,
  type MediaProbe,
  type PlanOperations,
  type PlanValidationReport,
  type QualityReview,
  type RenderValidationReport,
  type ReviewFinding,
  type SilenceInterval,
  type StageName,
  type Timeline,
  type TranscriptData,
  type VisualAnalysis,
} from '@vf/contracts';
import {
  analyzeSignal,
  assembleCuts,
  buildContactSheet,
  tileImages,
  detectSceneChanges,
  detectSilence,
  extractFrame,
  extractSpeechAudio,
  generateAmbientBed,
  generateSoundEffect,
  hasFaststart,
  normalizeVideo,
  probeMedia,
  remuxFaststart,
  validateProbe,
} from '@vf/media-processing';
import { isModelPresent, modelPath, scriptCorrectionPatches, transcribeWithWhisper } from '@vf/transcription';
import { toStrictJsonSchema } from '@vf/ai-provider';
import { aiSession, runStructured } from './ai-session';
import {
  PLAN_SCHEMA_NAME,
  buildPlanPrompt,
  buildSrt,
  buildTimeline,
  classifyDarkSections,
  fitGraphicsToSafeArea,
  getBundle,
  mergeCorrections,
  motionLibraryHash,
  planJsonSchema,
  planReviewSamples,
  qualityLabel,
  renderTimelineStill,
  renderTimelineVideo,
  REPAIR_DIGEST_LEGEND,
  repairContext,
  repairDigest,
  restrictRepairPatch,
  sanitizeUntrusted,
  suppressedByFit,
  resolveAnimationBudget,
  resolveQualityState,
  reviewCoverage,
  applyRepairPatch,
  normalizeRepairPatch,
  resolveMotionSpecs,
  validateAndRepairPlan,
  type MotionSpec,
  type ReviewSample,
  type TimedWord,
} from '@vf/video-engine';
import { EditingPlanEntity, GeneratedAssetEntity, ProjectEntity, SourceMediaEntity, TranscriptEntity, VideoVersionEntity } from '../entities';
import { StageError } from '../common/errors';
import { hashObject, hashText } from '../common/hash';
import type { StageContext, StageDefinition, StageResult } from './types';

const MAX_SOURCE_DURATION_SEC = 30 * 60;
const MUSIC_EXT = /\.(mp3|m4a|wav|aac)$/i;

async function writeJson(dir: string, name: string, data: unknown) {
  await writeFile(path.join(dir, name), JSON.stringify(data, null, 2));
}

export function readJsonSync<T>(dir: string, name: string): T {
  return JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as T;
}

const has = (dir: string, ...files: string[]) => files.every((f) => existsSync(path.join(dir, f)));

export function stageFileUrl(projectId: string, stage: StageName, hash: string, file: string): string {
  return `/api/media/stage/${projectId}/${stage}/${hash}/${file}`;
}

function sourceAbs(ctx: StageContext) {
  return ctx.ws.abs(ctx.source.storedPath);
}

/** Stages that do not apply to this video or these settings return `{ skipped: reason }`. */
interface Skippable {
  skipped?: string;
}

function sourceProbeOf(ctx: StageContext): MediaProbe {
  return (ctx.upstream('probe').outputs as { probe: MediaProbe }).probe;
}

function normalizedProbeOf(ctx: StageContext): MediaProbe {
  return (ctx.upstream('normalize').outputs as { probe: MediaProbe }).probe;
}

/** Normalization adds a silent track to audio-less sources, so audio presence comes from the original. */
function sourceHasAudio(ctx: StageContext): boolean {
  return sourceProbeOf(ctx).audio !== null;
}

function emptyTranscript(ctx: StageContext): TranscriptData {
  return {
    language: ctx.settings.language === 'he' ? 'he' : 'en',
    durationSec: normalizedProbeOf(ctx).durationSec,
    model: 'none',
    words: [],
    segments: [],
    correctedFromScript: false,
  };
}

function transcriptOf(ctx: StageContext): TranscriptData {
  return readJsonSync<TranscriptData>(ctx.upstream('transcribe').dir, 'transcript.json');
}

/** Corrected words when validation produced them. The Whisper file stays the raw transcript. */
function correctedTranscriptOf(ctx: StageContext): TranscriptData {
  const dir = ctx.upstream('validate_plan').dir;
  if (existsSync(path.join(dir, 'corrected-transcript.json'))) return readJsonSync<TranscriptData>(dir, 'corrected-transcript.json');
  return transcriptOf(ctx);
}

function visualsOf(ctx: StageContext): { analysis: VisualAnalysis; sheet: string | null } {
  const v = ctx.upstream<{ sheet: string | null }>('analyze_visual');
  return { analysis: readJsonSync<VisualAnalysis>(v.dir, 'analysis.json'), sheet: v.outputs.sheet ? path.join(v.dir, v.outputs.sheet) : null };
}

export function describeOperations(ops: PlanOperations): string {
  const on = (Object.keys(ops) as (keyof PlanOperations)[]).filter((k) => ops[k]).map((k) => OPERATION_META[k].label.toLowerCase());
  return on.length ? on.join(', ') : 'no edits (original preserved)';
}

function silencesOf(ctx: StageContext): SilenceInterval[] {
  return readJsonSync<SilenceInterval[]>(ctx.upstream('detect_silence').dir, 'silences.json');
}

function validatedPlanOf(ctx: StageContext): AiEditPlan {
  return (ctx.upstream('validate_plan').outputs as { plan: AiEditPlan }).plan;
}

function timelineOf(ctx: StageContext): Timeline {
  return readJsonSync<Timeline>(ctx.upstream('timeline').dir, 'timeline.json');
}

async function cloneFile(src: string, dst: string) {
  await copyFile(src, dst, constants.COPYFILE_FICLONE);
}

async function replaceAssets(ctx: StageContext, stage: StageName, assets: Omit<GeneratedAssetEntity, 'id' | 'createdAt' | 'projectId' | 'versionId' | 'stage'>[]) {
  const repo = ctx.db.getRepository(GeneratedAssetEntity);
  await repo.delete({ versionId: ctx.version.id, stage });
  if (!assets.length) return;
  await repo.save(
    assets.map((a) => repo.create({ ...a, id: randomUUID(), projectId: ctx.project.id, versionId: ctx.version.id, stage })),
  );
}

// 1 ─────────────────────────────────────────────────────────────────────────────
const probeStage: StageDefinition<{ probe: MediaProbe; thumbnail: string }> = {
  name: 'probe',
  version: 1,
  inputs: (ctx) => ({ sha: ctx.source.sha256 }),
  async run(ctx, dir) {
    const probe = await probeMedia(ctx.tools, sourceAbs(ctx), ctx.signal);
    const problems = validateProbe(probe, { minDurationSec: 2, maxDurationSec: MAX_SOURCE_DURATION_SEC });
    if (problems.length) throw new StageError('MEDIA_INVALID', problems.join(' '), 'Upload a different video file.');
    ctx.log('info', `Source: ${probe.video!.displayWidth}x${probe.video!.displayHeight} @ ${probe.video!.fps}fps, ${probe.durationSec.toFixed(1)}s, rotation ${probe.video!.rotation}°`);
    await writeJson(dir, 'probe.json', probe);
    await extractFrame(ctx.tools, sourceAbs(ctx), Math.min(1.5, probe.durationSec / 3), path.join(dir, 'thumbnail.jpg'), { width: 540, signal: ctx.signal });
    return { probe, thumbnail: 'thumbnail.jpg' };
  },
  verify: (_o, dir) => has(dir, 'probe.json', 'thumbnail.jpg'),
  async apply(ctx, r) {
    if (!ctx.source.probe) {
      ctx.source.probe = r.outputs.probe;
      await ctx.db.getRepository(SourceMediaEntity).save(ctx.source);
    }
    if (!ctx.project.thumbnailPath) {
      ctx.project.thumbnailPath = ctx.ws.rel(path.join(r.dir, 'thumbnail.jpg'));
      await ctx.db.getRepository(ProjectEntity).update(ctx.project.id, { thumbnailPath: ctx.project.thumbnailPath });
    }
  },
  summary: (o) => `${o.probe.video?.displayWidth}x${o.probe.video?.displayHeight}, ${o.probe.durationSec.toFixed(1)}s`,
};

// 2 ─────────────────────────────────────────────────────────────────────────────
const normalizeStage: StageDefinition<{ file: string; probe: MediaProbe }> = {
  name: 'normalize',
  version: 2,
  inputs: (ctx) => ({ probe: ctx.upstream('probe').hash }),
  async run(ctx, dir) {
    const probe = sourceProbeOf(ctx);
    const out = path.join(dir, 'normalized.mp4');
    await normalizeVideo(ctx.tools, sourceAbs(ctx), out, probe, { signal: ctx.signal, onProgress: ctx.progress });
    const normalized = await probeMedia(ctx.tools, out, ctx.signal);
    if (!probe.audio) ctx.log('info', 'The source has no audio track; a silent track was added for editing.');
    return { file: 'normalized.mp4', probe: normalized };
  },
  verify: (_o, dir) => has(dir, 'normalized.mp4'),
  summary: (o) => `${o.probe.video?.width}x${o.probe.video?.height} @ ${o.probe.video?.fps}fps H.264`,
};

// 3 ─────────────────────────────────────────────────────────────────────────────
const SHEET_COLUMNS = 4;

function sampleTimes(durationSec: number): number[] {
  const n = Math.max(4, Math.min(12, Math.round(durationSec / 5)));
  return Array.from({ length: n }, (_, k) => Math.round(((k + 0.5) * durationSec * 100) / n) / 100);
}

function visualPace(sceneChanges: number[], durationSec: number): VisualAnalysis['pace'] {
  const perMinute = (sceneChanges.length / Math.max(1, durationSec)) * 60;
  if (sceneChanges.length === 0) return 'static';
  if (perMinute < 4) return 'slow';
  if (perMinute < 15) return 'medium';
  return 'fast';
}

const analyzeVisualStage: StageDefinition<{ sceneChanges: number; pace: VisualAnalysis['pace']; sheet: string | null }> = {
  name: 'analyze_visual',
  version: 1,
  inputs: (ctx) => ({ normalized: ctx.upstream('normalize').hash }),
  async run(ctx, dir) {
    const n = ctx.upstream<{ file: string; probe: MediaProbe }>('normalize');
    const input = path.join(n.dir, n.outputs.file);
    const durationSec = n.outputs.probe.durationSec;
    const sceneChanges = (await detectSceneChanges(ctx.tools, input, 0.3, ctx.signal)).map((t) => Math.round(t * 100) / 100);
    ctx.progress(0.5);
    const frameTimes = sampleTimes(durationSec);
    let sheet: string | null = 'contact-sheet.jpg';
    try {
      const workDir = path.join(dir, 'frames');
      await mkdir(workDir, { recursive: true });
      await buildContactSheet(ctx.tools, input, frameTimes, workDir, path.join(dir, sheet), {
        columns: SHEET_COLUMNS,
        signal: ctx.signal,
        onProgress: (f) => ctx.progress(0.5 + f * 0.5),
      });
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      ctx.log('warn', `Could not build the frame contact sheet: ${(err as Error).message}`);
      sheet = null;
    }
    const analysis: VisualAnalysis = { sceneChanges, frameTimes, columns: SHEET_COLUMNS, pace: visualPace(sceneChanges, durationSec) };
    await writeJson(dir, 'analysis.json', analysis);
    ctx.log('info', `Visuals: ${sceneChanges.length} scene changes (${analysis.pace} pace), ${frameTimes.length} sampled frames.`);
    return { sceneChanges: sceneChanges.length, pace: analysis.pace, sheet };
  },
  verify: (o, dir) => has(dir, 'analysis.json') && (!o.sheet || has(dir, o.sheet)),
  summary: (o) => `${o.sceneChanges} scene changes, ${o.pace} pace${o.sheet ? ', contact sheet' : ''}`,
};

// 4 ─────────────────────────────────────────────────────────────────────────────
const needsTranscript = (ctx: StageContext) => ctx.settings.operations.transcription !== 'off' || !!ctx.version.transcriptOverrideId;
const needsSilences = (ctx: StageContext) => ctx.settings.operations.silenceRemoval !== 'off';

const extractAudioStage: StageDefinition<{ file: string | null } & Skippable> = {
  name: 'extract_audio',
  version: 2,
  inputs: (ctx) => ({
    normalized: ctx.upstream('normalize').hash,
    hasAudio: sourceHasAudio(ctx),
    needed: needsTranscript(ctx) || needsSilences(ctx),
  }),
  async run(ctx, dir) {
    if (!sourceHasAudio(ctx)) return { file: null, skipped: 'The video has no audio track.' };
    if (!needsTranscript(ctx) && !needsSilences(ctx)) return { file: null, skipped: 'Transcription and silence removal are turned off.' };
    const n = ctx.upstream<{ file: string; probe: MediaProbe }>('normalize');
    await extractSpeechAudio(ctx.tools, path.join(n.dir, n.outputs.file), path.join(dir, 'speech.wav'), {
      signal: ctx.signal,
      durationSec: n.outputs.probe.durationSec,
      onProgress: ctx.progress,
    });
    return { file: 'speech.wav' };
  },
  verify: (o, dir) => !o.file || has(dir, o.file),
  summary: (o) => o.skipped ?? '16 kHz mono PCM',
};

// 4 ─────────────────────────────────────────────────────────────────────────────
interface TranscribeOutputs extends Skippable {
  transcriptId: string | null;
  origin: 'whisper' | 'script' | 'user';
  language: string;
  words: number;
  replacedFromScript: number;
}

const transcribeStage: StageDefinition<TranscribeOutputs> = {
  name: 'transcribe',
  version: 2,
  inputs: (ctx) => ({
    audio: ctx.upstream('extract_audio').hash,
    enabled: needsTranscript(ctx),
    language: ctx.settings.language,
    model: ctx.app.whisperModel,
    script: ctx.settings.originalScript ? hashText(ctx.settings.originalScript) : null,
    override: ctx.version.transcriptOverrideId,
  }),
  async run(ctx, dir) {
    const skip = async (reason: string): Promise<TranscribeOutputs> => {
      await writeJson(dir, 'transcript.json', emptyTranscript(ctx));
      ctx.log('info', `Transcription skipped. ${reason}`);
      return { transcriptId: null, origin: 'whisper', language: emptyTranscript(ctx).language, words: 0, replacedFromScript: 0, skipped: reason };
    };
    if (ctx.version.transcriptOverrideId) {
      const row = await ctx.db.getRepository(TranscriptEntity).findOneBy({ id: ctx.version.transcriptOverrideId });
      if (!row) throw new StageError('TRANSCRIPT_MISSING', 'The edited transcript for this version no longer exists.');
      await writeJson(dir, 'transcript.json', row.data);
      ctx.log('info', 'Using the user-edited transcript.');
      return { transcriptId: row.id, origin: row.origin, language: row.data.language, words: row.data.words.length, replacedFromScript: 0 };
    }
    if (!needsTranscript(ctx)) return skip('Transcription is turned off.');
    const audio = ctx.upstream<{ file: string | null }>('extract_audio');
    if (!audio.outputs.file) return skip('The video has no audio track.');
    const binary = await ctx.settingsService.whisperBinary();
    if (!binary) throw new StageError('WHISPER_MISSING', 'whisper.cpp (whisper-cli) is not installed.', 'Run `brew install whisper-cpp` or `pnpm setup`.');
    if (!(await isModelPresent(ctx.ws.modelsDir, ctx.app.whisperModel))) {
      throw new StageError('WHISPER_MODEL_MISSING', `The Whisper model "${ctx.app.whisperModel}" is not downloaded.`, 'Download it from Settings → Health, or run `pnpm setup`.');
    }
    const probe = normalizedProbeOf(ctx);
    ctx.log('info', `Transcribing with whisper.cpp (${ctx.app.whisperModel}, language: ${ctx.settings.language})…`);
    let data = await transcribeWithWhisper({
      binary,
      modelPath: modelPath(ctx.ws.modelsDir, ctx.app.whisperModel),
      model: ctx.app.whisperModel,
      language: ctx.settings.language,
      audioPath: path.join(audio.dir, audio.outputs.file),
      workDir: path.join(dir, 'whisper'),
      durationSec: probe.durationSec,
      signal: ctx.signal,
      onProgress: ctx.progress,
      onLog: (l) => ctx.log('debug', `whisper: ${l}`),
    });
    const replaced = 0;
    const origin: TranscribeOutputs['origin'] = 'whisper';
    await writeJson(dir, 'transcript.raw.json', data);
    await writeJson(dir, 'transcript.json', data);
    if (ctx.settings.originalScript?.trim()) {
      ctx.log('info', 'The original script is kept for contextual correction during planning. Whisper text is unchanged.');
    }
    ctx.log('info', `Recognized ${data.words.length} words (${data.language}).`);
    return { transcriptId: randomUUID(), origin, language: data.language, words: data.words.length, replacedFromScript: replaced };
  },
  verify: (_o, dir) => has(dir, 'transcript.json'),
  async apply(ctx, r) {
    if (!r.outputs.transcriptId) {
      ctx.version.transcriptId = null;
      await ctx.db.getRepository(VideoVersionEntity).update(ctx.version.id, { transcriptId: null });
      return;
    }
    const repo = ctx.db.getRepository(TranscriptEntity);
    if (!(await repo.existsBy({ id: r.outputs.transcriptId }))) {
      await repo.save(
        repo.create({
          id: r.outputs.transcriptId,
          projectId: ctx.project.id,
          sourceMediaId: ctx.source.id,
          origin: r.outputs.origin,
          parentTranscriptId: null,
          data: readJsonSync<TranscriptData>(r.dir, 'transcript.json'),
        }),
      );
    }
    ctx.version.transcriptId = r.outputs.transcriptId;
    await ctx.db.getRepository(VideoVersionEntity).update(ctx.version.id, { transcriptId: r.outputs.transcriptId });
  },
  summary: (o) =>
    o.skipped ?? `${o.words} words, ${o.language === 'he' ? 'Hebrew' : 'English'}${o.replacedFromScript ? `, ${o.replacedFromScript} corrected` : ''}`,
};

// 6 ─────────────────────────────────────────────────────────────────────────────
const silenceStage: StageDefinition<{ count: number; totalSec: number } & Skippable> = {
  name: 'detect_silence',
  version: 2,
  inputs: (ctx) => ({ audio: ctx.upstream('extract_audio').hash, enabled: needsSilences(ctx) }),
  async run(ctx, dir) {
    const audio = ctx.upstream<{ file: string | null }>('extract_audio');
    const reason = !audio.outputs.file ? 'No audio to analyze.' : !needsSilences(ctx) ? 'Silence removal is turned off.' : null;
    if (reason) {
      await writeJson(dir, 'silences.json', []);
      return { count: 0, totalSec: 0, skipped: reason };
    }
    const silences = await detectSilence(ctx.tools, path.join(audio.dir, audio.outputs.file!), normalizedProbeOf(ctx).durationSec, { signal: ctx.signal });
    await writeJson(dir, 'silences.json', silences);
    const totalSec = silences.reduce((s, x) => s + (x.end - x.start), 0);
    return { count: silences.length, totalSec: Math.round(totalSec * 10) / 10 };
  },
  verify: (_o, dir) => has(dir, 'silences.json'),
  summary: (o) => o.skipped ?? `${o.count} pauses, ${o.totalSec}s of silence`,
};

// 6 ─────────────────────────────────────────────────────────────────────────────
interface PlanOutputs {
  plan: AiEditPlan;
  provider: string;
  model: string | null;
  durationMs: number;
  attempts: number;
}

export async function parentPlan(ctx: Pick<StageContext, 'db' | 'version'>): Promise<AiEditPlan | null> {
  if (!ctx.version.parentVersionId || !ctx.version.revisionInstructions) return null;
  const parent = await ctx.db.getRepository(VideoVersionEntity).findOneBy({ id: ctx.version.parentVersionId });
  if (!parent?.planId) return null;
  const row = await ctx.db.getRepository(EditingPlanEntity).findOneBy({ id: parent.planId });
  return row?.plan ?? null;
}

export function loadPromptTemplate(promptsDir: string): string {
  return readFileSync(path.join(promptsDir, 'edit-plan.md'), 'utf8');
}

export function planPromptFor(ctx: StageContext, previous: AiEditPlan | null): string {
  const probe = normalizedProbeOf(ctx);
  const visuals = visualsOf(ctx);
  return buildPlanPrompt({
    template: loadPromptTemplate(ctx.ws.promptsDir),
    transcript: transcriptOf(ctx),
    silences: silencesOf(ctx),
    visuals: visuals.analysis,
    sheetAttached: !!visuals.sheet,
    media: {
      durationSec: probe.durationSec,
      width: probe.video?.width ?? 0,
      height: probe.video?.height ?? 0,
      fps: probe.video?.fps ?? 30,
      hasAudio: sourceHasAudio(ctx),
    },
    settings: ctx.settings,
    instructions: ctx.version.instructions,
    metadata: {
      'project name': ctx.project.name,
      'source file name': ctx.source.originalFilename,
    },
    revision: previous && ctx.version.revisionInstructions ? { instructions: ctx.version.revisionInstructions, previousPlan: previous } : null,
  });
}

interface RepairFile {
  pass: number;
  plan: AiEditPlan;
  source?: string;
  outcome?: string;
  findings?: ReviewFinding[];
  coverage?: JobQualityDto['coverage'];
  changedIds?: string[];
}

function repairPath(ctx: StageContext): string {
  return path.join(ctx.ws.versionDir(ctx.project.id, ctx.version.id), 'repair.json');
}

function readRepair(ctx: StageContext): RepairFile | null {
  const file = repairPath(ctx);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as RepairFile & { plan?: unknown };
    const plan = AiEditPlanSchema.safeParse(raw.plan);
    if (!plan.success) return null;
    return {
      pass: typeof raw.pass === 'number' ? raw.pass : 1,
      plan: plan.data,
      source: raw.source,
      outcome: raw.outcome,
      findings: Array.isArray(raw.findings) ? raw.findings : [],
      coverage: raw.coverage ?? null,
      changedIds: Array.isArray(raw.changedIds) ? raw.changedIds.filter((id) => typeof id === 'string') : [],
    };
  } catch {
    return null;
  }
}

const planStage: StageDefinition<PlanOutputs> = {
  name: 'plan',
  // 7: Phase 7 wave 2, prompt states exact safe-area bands for the output frame.
  version: 7,
  async inputs(ctx) {
    const previous = await parentPlan(ctx);
    const override = ctx.version.planOverride;
    return {
      transcript: ctx.upstream('transcribe').hash,
      silences: ctx.upstream('detect_silence').hash,
      visuals: ctx.upstream('analyze_visual').hash,
      settings: { ...ctx.settings, originalScript: null },
      script: ctx.settings.originalScript ? hashText(ctx.settings.originalScript) : null,
      instructions: ctx.version.instructions,
      revision: ctx.version.revisionInstructions ? { text: ctx.version.revisionInstructions, previous: previous ? hashObject(previous) : null } : null,
      override: override ? hashObject(override) : null,
      provider: override ? 'override' : ctx.app.aiProvider,
      model: override ? null : ctx.app.codexModel,
      effort: override ? null : ctx.app.codexReasoningEffort,
      nonce: ctx.version.planNonce,
      template: hashText(loadPromptTemplate(ctx.ws.promptsDir)),
      repair: readRepair(ctx)?.pass ?? 0,
      shareSourceFrames: ctx.app.shareSourceFrames,
    };
  },
  async run(ctx, dir) {
    if (ctx.version.planOverride) {
      const plan = ingestPlan(ctx.version.planOverride);
      await writeJson(dir, 'plan.json', plan);
      ctx.log('info', 'Using an imported / manually edited plan.');
      return { plan, provider: 'import', model: null, durationMs: 0, attempts: 0 };
    }
    const repair = readRepair(ctx);
    if (repair) {
      await writeJson(dir, 'plan.json', repair.plan);
      ctx.log('info', 'Using the plan corrected by the quality review. No new planning call.');
      return { plan: repair.plan, provider: 'repair', model: null, durationMs: 0, attempts: 0 };
    }
    const previous = await parentPlan(ctx);
    const prompt = planPromptFor(ctx, previous);
    const probe = normalizedProbeOf(ctx);
    const budget = resolveAnimationBudget(ctx.settings, {
      durationSec: probe.durationSec,
      instructions: ctx.version.instructions,
      graphicsEnabled: ctx.settings.operations.animations !== 'off' || ctx.settings.operations.illustrations !== 'off',
    });
    const schema = planSchemaForBudget(budget.maxGraphics);
    await writeFile(path.join(dir, 'prompt.md'), prompt);
    await writeJson(dir, 'schema.json', planJsonSchema(budget.maxGraphics));
    const provider = await ctx.settingsService.aiProvider();
    const sheet = visualsOf(ctx).sheet;
    const attachFrames = ctx.app.shareSourceFrames && !!sheet;
    if (!ctx.app.shareSourceFrames) ctx.log('warn', 'Source frames are not sent to the AI. Planning uses the transcript and scene times only.');
    ctx.log('info', `Requesting editing plan from ${provider.label}${attachFrames ? ' (with a frame contact sheet)' : ''}…`);
    let tick = 0;
    const timer = setInterval(() => ctx.progress(Math.min(0.95, (tick += 0.02))), 3000);
    try {
      const result = await runStructured(ctx, aiSession(ctx), 'plan', provider, {
        schemaName: PLAN_SCHEMA_NAME,
        prompt,
        images: attachFrames && sheet ? [sheet] : undefined,
        schema,
        jsonSchema: planJsonSchema(budget.maxGraphics),
        signal: ctx.signal,
        timeoutMs: ctx.app.codexTimeoutSec * 1000,
        maxAttempts: 2,
        onLog: (level, msg) => ctx.log(level, msg),
      });
      const plan = ingestPlan(result.data);
      await writeJson(dir, 'plan.json', plan);
      return { plan, provider: result.provider, model: result.model, durationMs: result.durationMs, attempts: result.attempts };
    } finally {
      clearInterval(timer);
    }
  },
  verify: (_o, dir) => has(dir, 'plan.json'),
  summary: (o) => `${describeOperations(o.plan.operations)} via ${o.provider}`,
};

// 7 ─────────────────────────────────────────────────────────────────────────────
interface ValidateOutputs {
  plan: AiEditPlan;
  report: PlanValidationReport;
  provider: string;
  model: string | null;
}

const validatePlanStage: StageDefinition<ValidateOutputs> = {
  name: 'validate_plan',
  // 7: Phase 7 wave 2, output-frame caption fit with the style, Phase 7 element fields kept, characters gated by illustrations.
  version: 7,
  inputs: (ctx) => ({
    plan: ctx.upstream('plan').hash,
    transcript: ctx.upstream('transcribe').hash,
    normalized: ctx.upstream('normalize').hash,
    hasAudio: sourceHasAudio(ctx),
    settings: { ...ctx.settings, originalScript: null },
    script: ctx.settings.originalScript ? hashText(ctx.settings.originalScript) : null,
    instructions: ctx.version.instructions,
  }),
  async run(ctx, dir) {
    const planOut = ctx.upstream<PlanOutputs>('plan').outputs;
    const probe = normalizedProbeOf(ctx);
    const raw = transcriptOf(ctx);
    const scriptPatches = ctx.settings.originalScript?.trim() ? scriptCorrectionPatches(raw, ctx.settings.originalScript) : [];
    const incoming = {
      ...planOut.plan,
      corrections: ctx.version.transcriptOverrideId ? [] : mergeCorrections(scriptPatches, planOut.plan.corrections ?? []),
    };
    const media = {
      durationSec: probe.durationSec,
      hasAudio: sourceHasAudio(ctx),
      transcript: raw,
      width: probe.video?.width ?? 1080,
      height: probe.video?.height ?? 1920,
    };
    const { plan, report, transcript } = validateAndRepairPlan(incoming, media, ctx.settings, { instructions: ctx.version.instructions });
    await writeJson(dir, 'corrected-transcript.json', transcript);
    await writeJson(dir, 'transcript.raw.json', raw);
    ctx.log('info', `Applying: ${describeOperations(plan.operations)}.`);
    await writeJson(dir, 'edit-plan.json', plan);
    await writeJson(dir, 'plan-report.json', report);
    for (const issue of report.issues) ctx.log(issue.level === 'error' ? 'error' : issue.level === 'warning' ? 'warn' : 'info', `Plan: ${issue.message}`);
    if (!report.valid) {
      throw new StageError(
        'PLAN_INVALID',
        report.issues.filter((i) => i.level === 'error').map((i) => i.message).join(' '),
        'Regenerate the plan, adjust the instructions, or import a corrected plan JSON.',
        true,
      );
    }
    return { plan, report, provider: planOut.provider, model: planOut.model };
  },
  verify: (_o, dir) => has(dir, 'edit-plan.json', 'corrected-transcript.json'),
  async apply(ctx, r) {
    const repo = ctx.db.getRepository(EditingPlanEntity);
    const existing = await repo.findOneBy({ versionId: ctx.version.id });
    const row = repo.create({
      id: existing?.id ?? randomUUID(),
      projectId: ctx.project.id,
      versionId: ctx.version.id,
      provider: r.outputs.provider,
      model: r.outputs.model,
      plan: r.outputs.plan,
      report: r.outputs.report,
    });
    await repo.save(row);
    ctx.version.planId = row.id;
    const label = r.outputs.plan.title.slice(0, 200);
    const corrected = readJsonSync<TranscriptData>(r.dir, 'corrected-transcript.json');
    const idFile = path.join(r.dir, 'transcript-id.txt');
    const transcriptId = existsSync(idFile) ? readFileSync(idFile, 'utf8').trim() : randomUUID();
    if (!existsSync(idFile)) await writeFile(idFile, transcriptId);
    const transcripts = ctx.db.getRepository(TranscriptEntity);
    if (!(await transcripts.existsBy({ id: transcriptId }))) {
      await transcripts.save(transcripts.create({
        id: transcriptId,
        projectId: ctx.project.id,
        sourceMediaId: ctx.source.id,
        origin: corrected.correctedFromScript ? 'script' : 'whisper',
        parentTranscriptId: ctx.version.transcriptId,
        data: corrected,
      }));
    }
    ctx.version.transcriptId = transcriptId;
    await ctx.db.getRepository(VideoVersionEntity).update(ctx.version.id, { planId: row.id, label, transcriptId });
  },
  summary: (o) => `${describeOperations(o.plan.operations)}; ${o.report.keptDurationSec.toFixed(1)}s of ${o.report.sourceDurationSec.toFixed(1)}s kept`,
};

// 8 ─────────────────────────────────────────────────────────────────────────────
interface MotionOutputs {
  specs: number;
  music: { file: string; source: 'library' | 'generated'; mood: string } | null;
  /** Sound-effect file per kind. */
  sfx: Record<string, string>;
}

function outputDimsOf(ctx: StageContext) {
  const v = normalizedProbeOf(ctx).video;
  return outputDimensions(ctx.settings.aspectRatio, v?.width ?? 1920, v?.height ?? 1080);
}

const wantsMusic = (plan: AiEditPlan) => plan.operations.music && plan.musicMood !== 'none';

async function musicLibrary(ctx: StageContext, mood: string): Promise<string[]> {
  const dir = ctx.ws.inside('music', mood);
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => MUSIC_EXT.test(f) && !f.startsWith('.')).sort();
}

const motionAssetsStage: StageDefinition<MotionOutputs> = {
  name: 'motion_assets',
  version: 2,
  async inputs(ctx) {
    const plan = validatedPlanOf(ctx);
    return {
      plan: ctx.upstream('validate_plan').hash,
      dims: outputDimsOf(ctx),
      music: wantsMusic(plan) ? { mood: plan.musicMood, library: await musicLibrary(ctx, plan.musicMood) } : null,
    };
  },
  async run(ctx, dir) {
    const plan = validatedPlanOf(ctx);
    const report = ctx.upstream<ValidateOutputs>('validate_plan').outputs.report;
    const specs = resolveMotionSpecs(plan, outputDimsOf(ctx));
    await writeJson(dir, 'motion-specs.json', specs);
    ctx.log('info', `Resolved ${specs.length} declarative motion scenes.`);
    const sfx: Record<string, string> = {};
    for (const kind of new Set(plan.soundEffects.map((s) => s.kind))) {
      sfx[kind] = `sfx-${kind}.wav`;
      await generateSoundEffect(ctx.tools, path.join(dir, sfx[kind]), kind, { signal: ctx.signal });
    }
    if (Object.keys(sfx).length) ctx.log('info', `Synthesized ${Object.keys(sfx).length} sound effects locally.`);
    let music: MotionOutputs['music'] = null;
    if (wantsMusic(plan)) {
      const library = await musicLibrary(ctx, plan.musicMood);
      if (library.length) {
        const pick = library[parseInt(hashText(plan.title, 8), 16) % library.length];
        const file = `music${path.extname(pick).toLowerCase()}`;
        await cloneFile(ctx.ws.inside('music', plan.musicMood, pick), path.join(dir, file));
        music = { file, source: 'library', mood: plan.musicMood };
        ctx.log('info', `Using library track "${pick}" (${plan.musicMood}).`);
      } else {
        await generateAmbientBed(ctx.tools, path.join(dir, 'music.m4a'), report.keptDurationSec + 6, plan.musicMood, {
          signal: ctx.signal,
          onProgress: ctx.progress,
        });
        music = { file: 'music.m4a', source: 'generated', mood: plan.musicMood };
        ctx.log('info', `Synthesized a ${plan.musicMood} ambient music bed locally.`);
      }
    }
    return { specs: specs.length, music, sfx };
  },
  verify: (o, dir) => has(dir, 'motion-specs.json', ...Object.values(o.sfx ?? {})) && (!o.music || has(dir, o.music.file)),
  async apply(ctx, r) {
    const specs = readJsonSync<MotionSpec[]>(r.dir, 'motion-specs.json');
    await replaceAssets(ctx, 'motion_assets', [
      ...specs.map((s) => ({ kind: 'motion' as const, name: `${s.type}: ${s.headline}`.slice(0, 200), path: null, metadata: s as unknown as Record<string, unknown> })),
      ...(r.outputs.music
        ? [{ kind: 'music' as const, name: `${r.outputs.music.mood} (${r.outputs.music.source})`, path: ctx.ws.rel(path.join(r.dir, r.outputs.music.file)), metadata: r.outputs.music }]
        : []),
    ]);
  },
  summary: (o) => {
    const sfx = Object.keys(o.sfx ?? {}).length;
    return `${o.specs} motion scenes${o.music ? `, ${o.music.mood} music (${o.music.source})` : ''}${sfx ? `, ${sfx} sound effects` : ''}`;
  },
};

// 9 ─────────────────────────────────────────────────────────────────────────────
interface TimelineOutputs {
  durationSec: number;
  frames: number;
  cuts: number;
  overlays: number;
  graphics: number;
  zooms: number;
  captionPages: number;
}

const timelineStage: StageDefinition<TimelineOutputs> = {
  name: 'timeline',
  // 5: Phase 7 wave 2, measured, preset-aware caption pages.
  version: 5,
  inputs: (ctx) => ({
    plan: ctx.upstream('validate_plan').hash,
    motion: ctx.upstream('motion_assets').hash,
    silences: ctx.upstream('detect_silence').hash,
    transcript: ctx.upstream('transcribe').hash,
    normalized: ctx.upstream('normalize').hash,
    settings: { ...ctx.settings, originalScript: null },
  }),
  async run(ctx, dir) {
    const probe = normalizedProbeOf(ctx);
    const specs = readJsonSync<MotionSpec[]>(ctx.upstream('motion_assets').dir, 'motion-specs.json');
    const { timeline, words } = buildTimeline({
      plan: validatedPlanOf(ctx),
      specs,
      transcript: correctedTranscriptOf(ctx),
      silences: silencesOf(ctx),
      settings: ctx.settings,
      fps: Math.round(probe.video?.fps ?? 30),
      durationSec: probe.durationSec,
      sourceWidth: probe.video?.width ?? 1920,
      sourceHeight: probe.video?.height ?? 1080,
    });
    await writeJson(dir, 'timeline.json', timeline);
    await writeJson(dir, 'words.json', words);
    const durationSec = timeline.durationInFrames / timeline.fps;
    const graphics = timeline.graphics.filter((g) => g.enabled !== false).length;
    ctx.log('info', `Timeline: ${timeline.cuts.length} cuts, ${durationSec.toFixed(1)}s, ${timeline.overlays.length} overlays, ${graphics} graphics, ${timeline.zooms.length} zooms.`);
    return {
      durationSec,
      frames: timeline.durationInFrames,
      cuts: timeline.cuts.length,
      overlays: timeline.overlays.length,
      graphics,
      zooms: timeline.zooms.length,
      captionPages: timeline.captions.pages.length,
    };
  },
  verify: (_o, dir) => has(dir, 'timeline.json', 'words.json'),
  summary: (o) => `${o.durationSec.toFixed(1)}s, ${o.cuts} cuts, ${o.overlays} overlays, ${o.graphics} graphics`,
};

// 10 ────────────────────────────────────────────────────────────────────────────
const captionsStage: StageDefinition<{ file: string | null; pages: number } & Skippable> = {
  name: 'captions',
  // 5: Phase 7 wave 2, caption pages changed with the timeline.
  version: 5,
  inputs: (ctx) => ({ timeline: ctx.upstream('timeline').hash }),
  async run(ctx, dir) {
    const t = ctx.upstream('timeline');
    const words = readJsonSync<TimedWord[]>(t.dir, 'words.json');
    const timeline = timelineOf(ctx);
    if (!words.length) return { file: null, pages: 0, skipped: 'No speech to caption.' };
    await writeFile(path.join(dir, 'captions.srt'), buildSrt(words, timeline.direction === 'rtl'));
    return { file: 'captions.srt', pages: timeline.captions.pages.length };
  },
  verify: (o, dir) => !o.file || has(dir, o.file),
  apply: async (ctx, r) =>
    replaceAssets(
      ctx,
      'captions',
      r.outputs.file ? [{ kind: 'captions', name: 'captions.srt', path: ctx.ws.rel(path.join(r.dir, r.outputs.file)), metadata: { pages: r.outputs.pages } }] : [],
    ),
  summary: (o) => o.skipped ?? (o.pages ? `${o.pages} caption pages + SRT` : 'SRT sidecar only (captions not burned in)'),
};

// 11 ────────────────────────────────────────────────────────────────────────────
interface AudioMixOutputs {
  file: string;
  durationSec: number;
  enhanced: boolean;
  music: boolean;
  soundEffects: number;
}

const audioMixStage: StageDefinition<AudioMixOutputs> = {
  name: 'audio_mix',
  version: 3,
  inputs: (ctx) => ({
    timeline: ctx.upstream('timeline').hash,
    normalized: ctx.upstream('normalize').hash,
    motion: ctx.upstream('motion_assets').hash,
    plan: ctx.upstream('validate_plan').hash,
  }),
  async run(ctx, dir) {
    const timeline = timelineOf(ctx);
    const plan = validatedPlanOf(ctx);
    const n = ctx.upstream<{ file: string }>('normalize');
    const motion = ctx.upstream<MotionOutputs>('motion_assets');
    const out = path.join(dir, 'base.mp4');
    const sfx = motion.outputs.sfx ?? {};
    const soundEffects = timeline.soundEffects
      .filter((s) => sfx[s.kind])
      .map((s) => ({ path: path.join(motion.dir, sfx[s.kind]), atSec: s.frame / timeline.fps }));
    const enhanced = plan.operations.audioEnhance && sourceHasAudio(ctx);
    await assembleCuts(
      ctx.tools,
      path.join(n.dir, n.outputs.file),
      out,
      timeline.cuts.map((c) => ({ start: c.srcStart, end: c.srcEnd, speed: c.speed })),
      {
        musicPath: motion.outputs.music ? path.join(motion.dir, motion.outputs.music.file) : null,
        audioEnhance: enhanced,
        audioFadeSec: timeline.transition?.fadeInOut ? 0.4 : 0,
        soundEffects,
        signal: ctx.signal,
        onProgress: ctx.progress,
      },
    );
    const probe = await probeMedia(ctx.tools, out, ctx.signal);
    const expected = timeline.durationInFrames / timeline.fps;
    if (Math.abs(probe.durationSec - expected) > 0.25) {
      ctx.log('warn', `Assembled duration ${probe.durationSec.toFixed(2)}s differs from timeline ${expected.toFixed(2)}s.`);
    }
    return { file: 'base.mp4', durationSec: probe.durationSec, enhanced, music: !!motion.outputs.music, soundEffects: soundEffects.length };
  },
  verify: (_o, dir) => has(dir, 'base.mp4'),
  summary: (o) => {
    const parts = [o.enhanced ? 'audio enhanced' : 'original audio untouched'];
    if (o.music) parts.push('music mixed');
    if (o.soundEffects) parts.push(`${o.soundEffects} sound effects`);
    return `${o.durationSec.toFixed(1)}s, ${parts.join(', ')}`;
  },
};

// 12 ────────────────────────────────────────────────────────────────────────────
interface PreviewOutputs {
  file: string;
  stills: string[];
  frames: number[];
  samples: ReviewSample[];
  sampleStats: { generated: number; included: number; deduped: number };
  sheets: string[];
  thumbnail: string;
}

function renderTimeline(ctx: StageContext): Timeline {
  const timeline = timelineOf(ctx);
  const mix = ctx.upstream('audio_mix');
  return { ...timeline, videoSrc: `${ctx.apiOrigin}${stageFileUrl(ctx.project.id, 'audio_mix', mix.hash, 'base.mp4')}` };
}

const previewStage: StageDefinition<PreviewOutputs> = {
  name: 'preview',
  // 8: Phase 7 wave 2, renderer and resolver changes (gradients, circles, fitted objects).
  version: 8,
  inputs: async (ctx) => ({ timeline: ctx.upstream('timeline').hash, mix: ctx.upstream('audio_mix').hash, bundle: await motionLibraryHash() }),
  async run(ctx, dir) {
    const serveUrl = await getBundle(ctx.ws.cacheDir, (m) => ctx.log('info', m), (p) => ctx.progress(p * 0.1));
    const timeline = renderTimeline(ctx);
    await renderTimelineVideo({
      serveUrl,
      timeline,
      output: path.join(dir, 'preview.mp4'),
      scale: 2 / 3,
      quality: 'preview',
      concurrency: ctx.app.renderConcurrency,
      signal: ctx.signal,
      onProgress: (p) => ctx.progress(0.1 + p * 0.75),
      onLog: (m) => ctx.log('info', m),
    });
    const samples = planReviewSamples(timeline, { maxFrames: 28 });
    const stills: string[] = [];
    const frames = samples.map((s) => s.frame);
    for (let k = 0; k < frames.length; k++) {
      if (ctx.signal.aborted) throw new Error('Render cancelled');
      const file = `still-${String(k + 1).padStart(2, '0')}.png`;
      await renderTimelineStill({ serveUrl, timeline, frame: frames[k], output: path.join(dir, file), scale: 0.45 });
      stills.push(file);
      ctx.progress(0.85 + (0.1 * (k + 1)) / Math.max(1, frames.length));
    }
    const sheets: string[] = [];
    const columns = timeline.height > timeline.width ? 3 : 4;
    for (let g = 0; g < stills.length; g += 6) {
      const file = `sheet-${String(sheets.length + 1).padStart(2, '0')}.jpg`;
      await tileImages(ctx.tools, stills.slice(g, g + 6).map((s) => path.join(dir, s)), path.join(dir, file), columns, ctx.signal);
      sheets.push(file);
    }
    await renderTimelineStill({ serveUrl, timeline, frame: frames[0] ?? 0, output: path.join(dir, 'thumbnail.png'), scale: 0.5 });
    const counted = samples as ReviewSample[] & { generated?: number; deduped?: number };
    const sampleStats = { generated: counted.generated ?? samples.length, included: samples.length, deduped: counted.deduped ?? 0 };
    ctx.log('info', `Review samples: generated ${sampleStats.generated}, included ${sampleStats.included}, deduped ${sampleStats.deduped}, ${sheets.length} contact sheet${sheets.length === 1 ? '' : 's'}.`);
    return { file: 'preview.mp4', stills, frames, samples, sampleStats, sheets, thumbnail: 'thumbnail.png' };
  },
  verify: (o, dir) => has(dir, 'preview.mp4', 'thumbnail.png', ...o.stills, ...(o.sheets ?? [])),
  apply: async (ctx, r) =>
    replaceAssets(ctx, 'preview', [
      { kind: 'video', name: 'preview.mp4', path: ctx.ws.rel(path.join(r.dir, 'preview.mp4')), metadata: null },
      ...r.outputs.stills.map((s) => ({ kind: 'still' as const, name: s, path: ctx.ws.rel(path.join(r.dir, s)), metadata: null })),
    ]),
  summary: (o) => `720p preview, ${o.stills.length} stills, ${(o.sheets ?? []).length} contact sheets`,
};

// 13 ────────────────────────────────────────────────────────────────────────────
type Check = RenderValidationReport['checks'][number];

const CRITICAL_CHECKS = new Set(['H.264 video', 'AAC audio', 'Duration matches timeline']);

async function mediaChecks(ctx: StageContext, file: string, timeline: Timeline, expectHeight: number): Promise<Check[]> {
  const probe = await probeMedia(ctx.tools, file, ctx.signal);
  const expected = timeline.durationInFrames / timeline.fps;
  const checks: Check[] = [];
  const v = probe.video;
  checks.push({ name: 'H.264 video', passed: v?.codec === 'h264', detail: `codec ${v?.codec ?? 'none'}` });
  checks.push({ name: 'yuv420p pixel format', passed: v?.pixelFormat === 'yuv420p', detail: `${v?.pixelFormat ?? 'unknown'}` });
  checks.push({ name: 'AAC audio', passed: probe.audio?.codec === 'aac', detail: `codec ${probe.audio?.codec ?? 'none'}` });
  checks.push({
    name: 'Duration matches timeline',
    passed: Math.abs(probe.durationSec - expected) <= 0.35,
    detail: `${probe.durationSec.toFixed(2)}s vs ${expected.toFixed(2)}s expected`,
  });
  const shortSide = v ? Math.min(v.width, v.height) : 0;
  checks.push({ name: 'Resolution', passed: shortSide === expectHeight, detail: `${v?.width}x${v?.height}` });
  checks.push({ name: 'Fast-start (moov before mdat)', passed: await hasFaststart(file), detail: 'web-optimized MP4' });
  return checks;
}

interface ReviewOutputs {
  skipped?: string;
  compliant: boolean;
  findings: number;
  repaired: boolean;
  repairFailed?: boolean;
  framesSent: number;
  rerunFrom?: string;
  quality: JobQualityDto;
}

function compactFindings(findings: ReviewFinding[]): JobQualityDto['findings'] {
  return findings.map((f) => ({
    severity: f.severity,
    description: f.description,
    timestampSec: f.timestampSec,
    targetId: f.targetId || f.sceneId,
    repairable: f.repairable,
  }));
}

function layoutFinding(f: ReviewFinding): boolean {
  return f.targetKind === 'layout' || /overlap|caption|obscur|collision|band/i.test(`${f.description} ${f.suggestedCorrection}`);
}

const qualityReviewStage: StageDefinition<ReviewOutputs> = {
  name: 'quality_review',
  // 5: scoped caption-fit suppression and a budgeted scene digest instead of truncated JSON.
  // 6: Phase 7 wave 2, footage repair fit uses the style and output safe areas.
  version: 6,
  inputs: (ctx) => ({
    preview: ctx.upstream('preview').hash,
    plan: ctx.upstream('validate_plan').hash,
    enabled: ctx.app.qualityReview,
    autoRepair: ctx.app.autoRepair,
    maxPasses: ctx.app.maxRepairPasses,
    sharePreviewFrames: ctx.app.sharePreviewFrames,
    pass: readRepair(ctx)?.pass ?? 0,
    template: hashText(readFileSync(path.join(ctx.ws.promptsDir, 'quality-review.md'), 'utf8')),
    repairTemplate: hashText(readFileSync(path.join(ctx.ws.promptsDir, 'repair-patch.md'), 'utf8')),
  }),
  async run(ctx, dir) {
    const prior = readRepair(ctx);
    const pass = prior?.pass ?? 0;
    const unavailable = (summary: string, extra?: Partial<JobQualityDto>): JobQualityDto => ({
      state: 'unavailable',
      label: qualityLabel('unavailable'),
      summary,
      findings: extra?.findings ?? [],
      coverage: extra?.coverage ?? null,
      repair: extra?.repair ?? null,
    });
    if (!ctx.app.qualityReview) {
      const quality = unavailable('AI review is turned off.');
      await writeJson(dir, 'review.json', { skipped: true, reason: quality.summary, quality });
      return { skipped: quality.summary ?? undefined, compliant: false, findings: 0, repaired: false, framesSent: 0, quality };
    }
    if (pass >= 1 && prior) {
      const preview = ctx.upstream<PreviewOutputs>('preview');
      const timeline = timelineOf(ctx);
      const changed = new Set(prior.changedIds ?? []);
      const samples = (preview.outputs.samples ?? []).filter((s) => !changed.size || (s.graphicId && changed.has(s.graphicId)));
      const coverage = reviewCoverage(timeline.graphics.filter((g) => !changed.size || changed.has(g.id)), samples, {
        generated: preview.outputs.sampleStats?.generated,
        sent: samples.length,
      });
      const report = ctx.upstream<ValidateOutputs>('validate_plan').outputs.report;
      const plan = ctx.upstream<ValidateOutputs>('validate_plan').outputs.plan;
      if (ctx.aiCalls.n >= ctx.app.maxAiInvocationsPerJob) {
        const quality = {
          state: 'unverified' as const,
          label: qualityLabel('unverified'),
          summary: 'A repair was applied. The invocation budget was already used, so the repaired scenes were not verified.',
          findings: compactFindings(prior.findings ?? []),
          coverage,
          repair: { attempted: true, applied: true, outcome: prior.outcome || prior.source || 'applied' },
        };
        await writeJson(dir, 'review.json', { verified: false, quality, findings: prior.findings ?? [] });
        return { compliant: false, findings: quality.findings.length, repaired: true, framesSent: 0, quality };
      }
      const stills = (preview.outputs.samples ?? []).flatMap((sample, index) => {
        if (changed.size && sample.graphicId && !changed.has(sample.graphicId)) return [];
        const file = preview.outputs.stills[index];
        return file ? [path.join(preview.dir, file)] : [];
      }).filter((file) => existsSync(file)).slice(0, 12);
      let images: string[] = [];
      if (ctx.app.sharePreviewFrames && stills.length) {
        const sheet = path.join(dir, 'verify-sheet.jpg');
        await tileImages(ctx.tools, stills, sheet, Math.min(3, stills.length), ctx.signal);
        images = [sheet];
      }
      const transcript = correctedTranscriptOf(ctx);
      const scenes = plan.graphics.filter((g) => !changed.size || changed.has(g.id));
      const template = readFileSync(path.join(ctx.ws.promptsDir, 'repair-verify.md'), 'utf8');
      const prompt = template
        .replace('{{LIMITS}}', 'These are still frames of the repaired scenes. They do not prove motion smoothness or audio synchronization.')
        .replace('{{FINDINGS}}', (prior.findings ?? []).map((f) => `- [${f.severity}] ${f.sceneId ?? f.targetId ?? ''} ${f.description}`).join('\n').slice(0, 3000))
        .replace('{{SCENES}}', JSON.stringify(scenes.map((g) => ({ id: g.id, label: g.label ?? null, start: g.start, end: g.end, fidelity: g.fidelity ?? null, elements: g.elements.map((e) => ({ id: e.id, type: e.type, link: e.link ?? null })) }))).slice(0, 6000))
        .replace('{{ISSUES}}', report.issues.map((i) => `${i.level} ${i.code}: ${i.message}`).join('\n').slice(0, 2500) || '(none)')
        .replace('{{TRANSCRIPT}}', transcript.words.slice(0, 180).map((w) => `[${w.i}@${w.start.toFixed(1)}]${w.text}`).join(' ').slice(0, 2500))
        .replace('{{FRAMES}}', images.length ? `One contact sheet of the repaired scenes is attached (${samples.length} frames).` : 'No frames attached. Say that the picture was not verified.');
      const provider = await ctx.settingsService.aiProvider();
      ctx.log('info', `Verifying ${scenes.length} repaired scene(s) with ${provider.label}.`);
      try {
        const verdict = await runStructured(ctx, aiSession(ctx), 'quality_review', provider, {
          schemaName: 'repair-verify',
          prompt,
          images: images.length ? images : undefined,
          schema: RepairVerificationSchema,
          jsonSchema: toStrictJsonSchema(RepairVerificationSchema),
          signal: ctx.signal,
          timeoutMs: ctx.app.codexTimeoutSec * 1000,
          maxAttempts: 1,
          onLog: (level, msg) => ctx.log(level, msg),
        });
        const introduced = verdict.data.findings.filter((f) => f.introduced);
        const verified = verdict.data.resolved && introduced.length === 0;
        const findings = [
          ...(verified ? [] : (prior.findings ?? []).slice(0, 6)),
          ...verdict.data.findings.map((f) => ({
            severity: f.severity,
            evidence: 'Post-repair verification',
            timestampSec: null,
            sceneId: f.sceneId,
            targetKind: 'graphic' as const,
            targetId: f.sceneId,
            elementId: null,
            wordIndex: null,
            description: f.description,
            suggestedCorrection: '',
            repairable: false,
          })),
        ];
        const judged = resolveQualityState({
          jobStatus: 'succeeded',
          reviewEnabled: true,
          compliant: verified,
          blockingFindings: verified ? 0 : findings.length,
          repairAttempted: true,
          repairApplied: true,
          repairFailed: false,
          verified,
          coverageComplete: coverage.complete,
          graphicCount: timeline.graphics.length,
        });
        const quality = {
          state: judged.state,
          label: judged.label,
          summary: verdict.data.summary,
          findings: compactFindings(findings),
          coverage,
          repair: { attempted: true, applied: true, outcome: prior.outcome || 'applied' },
        };
        await writeJson(dir, 'review.json', { verified, verdict: verdict.data, quality, findings });
        return { compliant: verified, findings: findings.length, repaired: true, framesSent: samples.length, quality };
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        const quality = {
          state: 'unverified' as const,
          label: qualityLabel('unverified'),
          summary: `Repair was applied, but verification could not be completed. ${(err as Error).message.split('\n')[0]}`,
          findings: compactFindings(prior.findings ?? []),
          coverage,
          repair: { attempted: true, applied: true, outcome: prior.outcome || 'applied' },
        };
        await writeJson(dir, 'review.json', { verified: false, quality });
        return { compliant: false, findings: quality.findings.length, repaired: true, framesSent: 0, quality };
      }
    }
    const plan = ctx.upstream<ValidateOutputs>('validate_plan').outputs.plan;
    const report = ctx.upstream<ValidateOutputs>('validate_plan').outputs.report;
    const preview = ctx.upstream<PreviewOutputs>('preview');
    const timeline = timelineOf(ctx);
    const samples = preview.outputs.samples?.length ? preview.outputs.samples : planReviewSamples(timeline, { maxFrames: 28 });
    const coverage = reviewCoverage(timeline.graphics, samples, {
      generated: preview.outputs.sampleStats?.generated,
      sent: samples.length,
    });
    const legend = samples
      .map((s, i) => `${i + 1}. ${(s.frame / timeline.fps).toFixed(1)}s ${s.graphicId ?? 'footage'} ${s.phase} — ${s.label}`)
      .join('\n');
    const sheetFiles = (preview.outputs.sheets ?? []).map((name) => path.join(preview.dir, name)).filter((f) => existsSync(f));
    const images = ctx.app.sharePreviewFrames ? sheetFiles.slice(0, 5) : [];
    if (!images.length) ctx.log('warn', 'No preview frames were sent, so this review cannot judge the rendered picture.');
    else ctx.log('info', `Review coverage: ${coverage.reviewed}/${coverage.graphics} graphics, ${samples.length} frames on ${images.length} contact sheet${images.length === 1 ? '' : 's'}.`);
    const template = readFileSync(path.join(ctx.ws.promptsDir, 'quality-review.md'), 'utf8');
    const transcript = correctedTranscriptOf(ctx);
    const prompt = template
      .replace('{{INSTRUCTIONS}}', (ctx.version.instructions || '(none)').slice(0, 4000))
      .replace('{{PLAN}}', JSON.stringify({ operations: plan.operations, title: plan.title, graphics: plan.graphics.map((g) => ({ id: g.id, label: g.label ?? null, start: g.start, end: g.end, background: g.background })), overlays: plan.overlays, layout: plan.layout }).slice(0, 8000))
      .replace('{{ISSUES}}', report.issues.map((i) => `${i.level} ${i.code}: ${i.message}`).join('\n') || '(none)')
      .replace('{{TRANSCRIPT}}', transcript.words.slice(0, 400).map((w) => `[${w.i}@${w.start.toFixed(1)}]${w.text}`).join(' ').slice(0, 6000))
      .replace('{{FRAMES}}', images.length ? `Contact sheets are attached in order. Each sheet holds up to 6 frames, left to right, top to bottom.\n${legend}\n${coverage.note}` : 'No frames attached. Review the plan only.')
      .replace('{{LIMITS}}', 'These are still frames. They do not prove animation smoothness or audio synchronization.');
    const provider = await ctx.settingsService.aiProvider();
    ctx.log('info', `Reviewing the preview with ${provider.label}${images.length ? ` (${images.length} contact sheets)` : ' (no frames)'}…`);
    let result: { data: QualityReview };
    try {
      result = await runStructured(ctx, aiSession(ctx), 'quality_review', provider, {
        schemaName: 'quality-review',
        prompt,
        images: images.length ? images : undefined,
        schema: QualityReviewSchema,
        jsonSchema: toStrictJsonSchema(QualityReviewSchema),
        signal: ctx.signal,
        timeoutMs: ctx.app.codexTimeoutSec * 1000,
        maxAttempts: 1,
        onLog: (level, msg) => ctx.log(level, msg),
      });
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      const message = (err as Error).message.split('\n')[0] ?? 'The review response was rejected.';
      const quality = unavailable(`The review response could not be used. ${message}`, { coverage });
      ctx.log('warn', quality.summary ?? message);
      await writeJson(dir, 'review.json', { skipped: true, reason: quality.summary, quality, compliant: false, framesSent: samples.length, coverage });
      return { skipped: quality.summary ?? undefined, compliant: false, findings: 0, repaired: false, repairFailed: false, framesSent: samples.length, quality };
    }
    const review = clampQualityReview(result.data);
    const repairable = review.findings.filter((f) => f.repairable && (f.severity === 'error' || f.severity === 'warning'));
    let repaired = false;
    let repairFailed = false;
    let changedIds: string[] = [];
    let repairOutcome = repairable.length ? 'not applied' : 'not needed';
    let rerunFrom: string | undefined;
    const budget = resolveAnimationBudget(ctx.settings, {
      durationSec: timeline.durationInFrames / timeline.fps,
      instructions: ctx.version.instructions,
      graphicsEnabled: plan.operations.animations || plan.operations.illustrations,
    });
    if (ctx.app.autoRepair && ctx.app.maxRepairPasses > 0 && repairable.length) {
      const dims = outputDimsOf(ctx);
      // Footage captions have no plate; the band follows this video's caption style in the output frame.
      const fitted = fitGraphicsToSafeArea(plan.graphics, { width: dims.width, height: dims.height, captions: plan.operations.captions, style: ctx.settings.style, plate: false });
      let working = plan;
      let source = '';
      if (fitted.moved.length && repairable.some(layoutFinding)) {
        working = { ...plan, graphics: fitted.graphics };
        source = 'deterministic layout';
        ctx.log('info', `Moved ${fitted.moved.length} label(s) out of the caption band without an AI call.`);
      }
      // Only findings about the element the fit moved, re-measured clear of the band, are dropped.
      const keyed = repairable.map((f, index) => ({ ...f, id: `f${index + 1}` }));
      const suppressed = source ? suppressedByFit(keyed, fitted.moved, fitted.graphics, undefined, { width: dims.width, height: dims.height }) : new Set<string>();
      const pending = keyed.filter((f) => !suppressed.has(f.id));
      if (suppressed.size) ctx.log('info', `${suppressed.size} layout finding(s) were fixed by the label move and re-checked.`);
      changedIds = [...new Set([
        ...(source ? fitted.moved.map((id) => id.slice(0, id.indexOf(':'))) : []),
        ...pending.map((f) => f.targetId || f.sceneId).filter((id): id is string => !!id),
      ])];
      if (pending.length && ctx.aiCalls.n < ctx.app.maxAiInvocationsPerJob) {
        const context = repairContext(working, pending, transcript);
        const digest = repairDigest(working.graphics, pending, { budgetChars: 12_000 });
        const repairTemplate = readFileSync(path.join(ctx.ws.promptsDir, 'repair-patch.md'), 'utf8');
        const findings = pending
          .map((f) => `- [${f.severity}] ${f.targetKind ?? 'note'} ${f.targetId ?? f.sceneId ?? ''}${f.elementId ? `/${f.elementId}` : ''} ${f.timestampSec ?? '?'}s: ${f.description} Suggested: ${f.suggestedCorrection}`)
          .join('\n');
        const fillIn: Record<string, string> = {
          BUDGET: budget.guidance,
          SAFE_AREA: describeSafeAreas(
            safeAreas(dims, { captions: plan.operations.captions ? { preset: STYLE_PRESETS[ctx.settings.style], plate: false } : null }),
            dims,
          ),
          FINDINGS: sanitizeUntrusted(findings.slice(0, 4000)),
          INDEX: sanitizeUntrusted(context.index.slice(0, 2000)),
          SCENES: `${REPAIR_DIGEST_LEGEND}\n${sanitizeUntrusted(digest.json)}`,
          TRANSCRIPT: sanitizeUntrusted(context.excerpt.slice(0, 2500)) || '(none)',
        };
        // One pass: a placeholder inside an untrusted value is never expanded by a later key.
        const repairPrompt = repairTemplate.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => (Object.hasOwn(fillIn, key) ? fillIn[key]! : match));
        if (digest.omitted.length) ctx.log('warn', `Scene(s) ${digest.omitted.join(', ')} were too large to send for repair.`);
        ctx.log('info', `Requesting a localized repair for ${pending.length} finding(s), ${digest.graphicIds.length} scene(s).`);
        try {
          const patched = await runStructured(ctx, aiSession(ctx), 'quality_review', provider, {
            schemaName: 'repair-patch',
            prompt: repairPrompt,
            schema: RepairPatchWireSchema,
            jsonSchema: toStrictJsonSchema(RepairPatchWireSchema),
            signal: ctx.signal,
            timeoutMs: ctx.app.codexTimeoutSec * 1000,
            maxAttempts: 1,
            onLog: (level, msg) => ctx.log(level, msg),
          });
          const normalized = normalizeRepairPatch(patched.data);
          if (!normalized.ok) throw new Error(normalized.error);
          // A scene shown only in part must not be replaced wholesale: unseen elements would be lost.
          // A scene the model never saw is listed by id only, so it cannot be replaced either.
          const replaceable = new Set(digest.graphicIds.filter((id) => !digest.partial.includes(id)));
          const restricted = restrictRepairPatch(normalized.patch, { allowTiming: true, replaceable });
          for (const reason of restricted.dropped) ctx.log('warn', `Skipped a repair operation: ${reason}.`);
          if (!restricted.patch) throw new Error('The repair had no operation that could be applied.');
          const applied = applyRepairPatch(working, restricted.patch, budget.maxGraphics);
          if (!applied.ok) throw new Error(applied.error);
          const probe = normalizedProbeOf(ctx);
          const checked = validateAndRepairPlan(applied.plan, {
            durationSec: probe.durationSec,
            hasAudio: sourceHasAudio(ctx),
            transcript: transcriptOf(ctx),
            width: probe.video?.width,
            height: probe.video?.height,
          }, ctx.settings, { instructions: ctx.version.instructions });
          const dropped = working.graphics.filter((g) => !checked.plan.graphics.some((x) => x.id === g.id) && !patched.data.operations.some((op) => op.op === 'removeGraphic' && op.graphicId === g.id));
          if (!checked.report.valid || dropped.length) throw new Error(dropped.length ? `Repair dropped ${dropped.map((g) => g.id).join(', ')}.` : 'The repaired plan is invalid.');
          working = checked.plan;
          source = source ? `${source} + patch` : 'patch';
          repairOutcome = patched.data.summary;
        } catch (err) {
          repairOutcome = (err as Error).message;
          ctx.log('warn', `Localized repair was not applied: ${repairOutcome}`);
          if (!source) repairFailed = true;
        }
      } else if (pending.length) {
        repairFailed = !source;
        repairOutcome = 'The AI call budget was already used, so no repair call was made.';
        ctx.log('warn', repairOutcome);
      }
      if (source) {
        await mkdir(path.dirname(repairPath(ctx)), { recursive: true });
        await writeFile(repairPath(ctx), JSON.stringify({
          pass: 1,
          plan: working,
          source,
          outcome: repairOutcome,
          findings: review.findings,
          coverage,
          changedIds,
        }));
        repaired = true;
        rerunFrom = 'plan';
        ctx.log('info', `Repair saved (${source}). Rebuilding from the plan.`);
      }
    } else if (repairable.length && !ctx.app.autoRepair) {
      ctx.log('info', 'Repairable issues were found. Automatic repair is off, so the plan is unchanged.');
    }
    const blocking = review.findings.filter((f) => f.severity === 'error' || f.severity === 'warning').length;
    const visual = images.length > 0;
    const judged = resolveQualityState({
      jobStatus: 'succeeded',
      reviewEnabled: true,
      skipped: false,
      compliant: review.compliant,
      blockingFindings: blocking,
      repairAttempted: repairable.length > 0 && ctx.app.autoRepair,
      repairApplied: repaired,
      repairFailed,
      coverageComplete: visual && coverage.complete,
      graphicCount: coverage.graphics,
    });
    const quality: JobQualityDto = {
      ...judged,
      summary: visual ? `${review.summary} ${coverage.note}` : `No frames were attached. ${review.summary}`,
      findings: compactFindings(review.findings),
      coverage,
      repair: { attempted: repairable.length > 0 && ctx.app.autoRepair, applied: repaired, outcome: repairOutcome },
    };
    await writeJson(dir, 'review.json', {
      ...review,
      framesSent: samples.length,
      sheetsSent: images.length,
      visualReview: visual && coverage.complete,
      coverage,
      repaired,
      repairFailed,
      quality,
      limits: coverage.note,
    });
    return {
      compliant: quality.state === 'passed',
      findings: review.findings.length,
      repaired,
      repairFailed,
      framesSent: samples.length,
      quality,
      ...(rerunFrom ? { rerunFrom } : {}),
    };
  },
  verify: (_o, dir) => has(dir, 'review.json'),
  summary: (o) => o.quality?.label ?? o.skipped ?? `${o.findings} findings`,
};

const validateRenderStage: StageDefinition<{ valid: boolean; failed: string[] }> = {
  name: 'validate_render',
  version: 4,
  inputs: (ctx) => ({ preview: ctx.upstream('preview').hash, plan: ctx.upstream('validate_plan').hash, mix: ctx.upstream('audio_mix').hash }),
  async run(ctx, dir) {
    const p = ctx.upstream<PreviewOutputs>('preview');
    const timeline = timelineOf(ctx);
    const file = path.join(p.dir, p.outputs.file);
    const checks = await mediaChecks(ctx, file, timeline, 720);
    const signal = await analyzeSignal(ctx.tools, file, ctx.signal);
    const blackSec = signal.blackIntervals.reduce((s, b) => s + (b.end - b.start), 0);
    const duration = timeline.durationInFrames / timeline.fps;
    const mix = ctx.upstream<AudioMixOutputs>('audio_mix').outputs;
    if (sourceHasAudio(ctx) || mix.music || mix.soundEffects) {
      checks.push({
        name: 'Audible audio',
        passed: signal.meanVolumeDb !== null && signal.meanVolumeDb > -60,
        detail: `mean ${signal.meanVolumeDb?.toFixed(1)} dB, peak ${signal.maxVolumeDb?.toFixed(1)} dB`,
      });
    }
    const dark = classifyDarkSections({
      black: signal.blackIntervals,
      durationSec: duration,
      graphics: timeline.graphics.filter((g) => g.enabled !== false).map((g) => ({
        id: g.id,
        start: g.fromFrame / timeline.fps,
        end: (g.fromFrame + g.durationInFrames) / timeline.fps,
        background: g.background,
        color: g.color,
      })),
      fadeInOut: !!timeline.transition?.fadeInOut,
    });
    checks.push({ name: 'No unexpected black sections', passed: dark.passed, detail: `${dark.detail} Detector reported ${blackSec.toFixed(1)}s.` });
    checks.push({ name: 'Still frames rendered', passed: p.outputs.stills.length > 0, detail: `${p.outputs.stills.length} stills` });
    const planReport = ctx.upstream<ValidateOutputs>('validate_plan').outputs.report;
    const report: RenderValidationReport = { valid: checks.every((c) => c.passed), checks, plan: planReport, generatedAt: new Date().toISOString() };
    await writeJson(dir, 'validation-report.json', report);
    const failed = checks.filter((c) => !c.passed).map((c) => `${c.name} (${c.detail})`);
    for (const c of checks) ctx.log(c.passed ? 'info' : 'warn', `Check ${c.passed ? 'passed' : 'FAILED'}: ${c.name} — ${c.detail}`);
    const critical = checks.filter((c) => !c.passed && CRITICAL_CHECKS.has(c.name));
    if (critical.length) {
      throw new StageError('RENDER_INVALID', `The preview render failed validation: ${failed.join('; ')}`, 'Retry the job; if it persists, check the log.', true);
    }
    return { valid: report.valid, failed };
  },
  verify: (_o, dir) => has(dir, 'validation-report.json'),
  summary: (o) => (o.valid ? 'All checks passed' : `${o.failed.length} non-critical warnings`),
};

// 14 ────────────────────────────────────────────────────────────────────────────
const finalRenderStage: StageDefinition<{ file: string; checks: Check[] }> = {
  name: 'final_render',
  // 3: Phase 7 wave 2, renderer and resolver changes.
  version: 3,
  inputs: async (ctx) => ({
    timeline: ctx.upstream('timeline').hash,
    mix: ctx.upstream('audio_mix').hash,
    bundle: await motionLibraryHash(),
    resolution: ctx.settings.finalResolution,
  }),
  async run(ctx, dir) {
    const serveUrl = await getBundle(ctx.ws.cacheDir, (m) => ctx.log('info', m));
    const timeline = renderTimeline(ctx);
    const is1080 = ctx.settings.finalResolution === '1080p';
    const raw = path.join(dir, 'final.raw.mp4');
    const out = path.join(dir, 'final.mp4');
    await renderTimelineVideo({
      serveUrl,
      timeline,
      output: raw,
      scale: is1080 ? 1 : 2 / 3,
      quality: 'final',
      concurrency: ctx.app.renderConcurrency,
      signal: ctx.signal,
      onProgress: (p) => ctx.progress(p * 0.97),
      onLog: (m) => ctx.log('info', m),
    });
    await remuxFaststart(ctx.tools, raw, out, ctx.signal);
    await import('node:fs/promises').then((fs) => fs.rm(raw, { force: true }));
    const checks = await mediaChecks(ctx, out, timeline, is1080 ? 1080 : 720);
    const signal = await analyzeSignal(ctx.tools, out, ctx.signal);
    const duration = timeline.durationInFrames / timeline.fps;
    const dark = classifyDarkSections({
      black: signal.blackIntervals,
      durationSec: duration,
      graphics: timeline.graphics.filter((g) => g.enabled !== false).map((g) => ({
        id: g.id,
        start: g.fromFrame / timeline.fps,
        end: (g.fromFrame + g.durationInFrames) / timeline.fps,
        background: g.background,
        color: g.color,
      })),
      fadeInOut: !!timeline.transition?.fadeInOut,
    });
    checks.push({ name: 'Final frame has no unexpected black', passed: dark.passed, detail: dark.detail });
    if (sourceHasAudio(ctx)) {
      const silences = await detectSilence(ctx.tools, out, duration, { signal: ctx.signal, minSilenceSec: 12 });
      const longest = silences.reduce((max, s) => Math.max(max, s.end - s.start), 0);
      checks.push({
        name: 'No unexpected long silence',
        passed: longest < 20,
        detail: longest > 0.2 ? `Longest silence ${longest.toFixed(1)}s.` : 'No silence longer than 12s.',
      });
    }
    await writeJson(dir, 'final-validation.json', { checks, dark });
    for (const c of checks) ctx.log(c.passed ? 'info' : 'warn', `Final check ${c.passed ? 'passed' : 'FAILED'}: ${c.name} — ${c.detail}`);
    const critical = checks.filter((c) => !c.passed && (c.name !== 'Resolution' && c.name !== 'No unexpected long silence'));
    if (critical.length) throw new StageError('FINAL_INVALID', `Final MP4 failed validation: ${critical.map((c) => c.name).join(', ')}`, null, true);
    return { file: 'final.mp4', checks };
  },
  verify: (_o, dir) => has(dir, 'final.mp4'),
  summary: (o) => `${o.checks.filter((c) => c.passed).length}/${o.checks.length} checks passed`,
};

// 15 ────────────────────────────────────────────────────────────────────────────
interface ExportOutputs {
  artifacts: Record<string, string>;
  durationSec: number;
  stills: string[];
}

const exportStage: StageDefinition<ExportOutputs> = {
  name: 'export',
  version: 4,
  inputs: (ctx) => ({
    final: ctx.upstream('final_render').hash,
    preview: ctx.upstream('preview').hash,
    captions: ctx.upstream('captions').hash,
    validation: ctx.upstream('validate_render').hash,
    plan: ctx.upstream('validate_plan').hash,
    transcript: ctx.upstream('transcribe').hash,
  }),
  async run(ctx, dir) {
    const final = ctx.upstream<{ file: string; checks: Check[] }>('final_render');
    const preview = ctx.upstream<PreviewOutputs>('preview');
    const captions = ctx.upstream<{ file: string | null }>('captions');
    const validation = ctx.upstream('validate_render');
    const plan = ctx.upstream('validate_plan');
    const timeline = ctx.upstream('timeline');
    await cloneFile(path.join(final.dir, 'final.mp4'), path.join(dir, 'final.mp4'));
    await cloneFile(path.join(preview.dir, 'preview.mp4'), path.join(dir, 'preview.mp4'));
    await cloneFile(path.join(preview.dir, 'thumbnail.png'), path.join(dir, 'thumbnail.png'));
    if (captions.outputs.file) await cloneFile(path.join(captions.dir, captions.outputs.file), path.join(dir, 'captions.srt'));
    await cloneFile(path.join(timeline.dir, 'timeline.json'), path.join(dir, 'timeline.json'));
    await writeJson(dir, 'transcript.json', correctedTranscriptOf(ctx));
    await writeJson(dir, 'transcript.raw.json', transcriptOf(ctx));
    await writeJson(dir, 'edit-plan.json', JSON.parse(await readFile(path.join(plan.dir, 'edit-plan.json'), 'utf8')));
    const report = readJsonSync<RenderValidationReport>(validation.dir, 'validation-report.json');
    const merged: RenderValidationReport & { final: Check[] } = {
      ...report,
      final: final.outputs.checks,
      valid: report.valid && final.outputs.checks.every((c) => c.passed),
      generatedAt: new Date().toISOString(),
    };
    await writeJson(dir, 'validation-report.json', merged);
    const names = ['final.mp4', 'preview.mp4', 'captions.srt', 'transcript.json', 'edit-plan.json', 'validation-report.json', 'thumbnail.png', 'timeline.json'].filter(
      (n) => n !== 'captions.srt' || captions.outputs.file,
    );
    const t = timelineOf(ctx);
    return {
      artifacts: Object.fromEntries(names.map((n) => [n, n])),
      durationSec: t.durationInFrames / t.fps,
      stills: preview.outputs.stills.map((s) => stageFileUrl(ctx.project.id, 'preview', preview.hash, s)),
    };
  },
  verify: (o, dir) => has(dir, ...Object.values(o.artifacts)),
  async apply(ctx, r) {
    const artifacts = Object.fromEntries(Object.entries(r.outputs.artifacts).map(([name, file]) => [name, ctx.ws.rel(path.join(r.dir, file))]));
    const mix = ctx.upstream('audio_mix');
    artifacts['base.mp4'] = ctx.ws.rel(path.join(mix.dir, 'base.mp4'));
    await ctx.db.getRepository(VideoVersionEntity).update(ctx.version.id, {
      artifacts,
      stills: r.outputs.stills,
      durationSec: r.outputs.durationSec,
    });
    await ctx.db.getRepository(ProjectEntity).update(ctx.project.id, {
      thumbnailPath: artifacts['thumbnail.png'],
      currentVersionId: ctx.version.id,
    });
    await replaceAssets(ctx, 'export', [
      { kind: 'video', name: 'final.mp4', path: artifacts['final.mp4'], metadata: null },
      { kind: 'thumbnail', name: 'thumbnail.png', path: artifacts['thumbnail.png'], metadata: null },
    ]);
  },
  summary: (o) => `${Object.keys(o.artifacts).length} artifacts exported`,
};

export const STAGE_DEFINITIONS: StageDefinition<any>[] = [
  probeStage,
  normalizeStage,
  analyzeVisualStage,
  extractAudioStage,
  transcribeStage,
  silenceStage,
  planStage,
  validatePlanStage,
  motionAssetsStage,
  timelineStage,
  captionsStage,
  audioMixStage,
  previewStage,
  qualityReviewStage,
  validateRenderStage,
  finalRenderStage,
  exportStage,
];

export type { StageResult };
