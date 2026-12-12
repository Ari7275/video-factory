import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DataSource } from 'typeorm';
import {
  DeterministicIssueSchema,
  StudioAssetSchema,
  StudioBriefSchema,
  StudioReviewModeSchema,
  StudioPlanSchema,
  StudioSectionsDocumentSchema,
  StudioSectionSchema,
  studioCallCap,
  type AppSettings,
  type Language,
  type StageName,
  type WhisperModel,
  type StudioAsset,
  type StudioBrief,
  type StudioPlan,
  type StudioSection,
  type StudioTimings,
  type DeterministicIssue,
  type StudioReviewMode,
} from '@vf/contracts';
import { AiProviderError, type AiProvider, type AttemptObservation } from '@vf/ai-provider';
import {
  concatAudio,
  convertToWav,
  extractDocument,
  extractFrame,
  extractSpeechAudio,
  fitAudioDuration,
  generateAmbientBed,
  mixVoiceWithBed,
  muxAudioOntoVideo,
  applySpeechTempo,
  chatterboxPython,
  chooseSpeechEngine,
  probeMedia,
  resolveSystemVoice,
  synthesizeChatterbox,
  scaleVideo,
  systemSpeechAvailable,
  synthesizeSpeech,
  writeSilenceWav,
  CHATTERBOX_INSTALL,
  type MediaTools,
} from '@vf/media-processing';
import { isModelPresent, modelPath, transcribeWithWhisper } from '@vf/transcription';
import { StudioPlanIngestError, alignScriptToSpeech, compileStudioTimeline, getBundle, motionLibraryHash, planStudioLocal, planStudioWithProvider, renderTimelineVideo } from '@vf/video-engine';
import { claimAiCall, guardJobTokens } from './ai-session';
import { reviewStudioPicture } from './studio-review';
import type { UsageService } from '../usage/usage.service';
import { ProcessingStageEntity, ProjectEntity, RenderJobEntity, VideoVersionEntity } from '../entities';
import { CancelledError, StageError } from '../common/errors';
import { hashObject } from '../common/hash';
import type { WorkspaceService } from '../common/workspace.service';
import type { SettingsService } from '../settings/settings.service';
interface StudioRunArgs {
  job: RenderJobEntity;
  project: ProjectEntity;
  version: VideoVersionEntity;
  rows: ProcessingStageEntity[];
  signal: AbortSignal;
  db: DataSource;
  ws: WorkspaceService;
  settings: SettingsService;
  apiOrigin: string;
  usage: UsageService;
  aiCalls: { n: number };
  log(stage: StageName | null, level: 'info' | 'warn' | 'error' | 'debug', message: string): Promise<void>;
  saveStage(row: ProcessingStageEntity): Promise<void>;
  saveJob(): Promise<void>;
  computeProgress(): number;
  setProgress(value: number): void;
}

interface Cached<T> {
  outputs: T;
  dir: string;
  hash: string;
}

/** Builds a video from a document, a recording, or written words. Offline planning does not call a model. Provider planning does, inside the profile budget. */
export async function runStudioJob(args: StudioRunArgs): Promise<void> {
  const { job, project, version, rows, signal, ws, settings } = args;
  const tools = await settings.mediaTools();
  const app = await settings.get();
  let lastSave = 0;
  const touch = async (row: ProcessingStageEntity, force = false) => {
    args.setProgress(args.computeProgress());
    const now = Date.now();
    if (!force && now - lastSave < 700) return;
    lastSave = now;
    await args.saveStage(row);
    await args.saveJob();
  };

  const run = async <T extends Record<string, unknown>>(
    name: StageName,
    versionNo: number,
    inputs: Record<string, unknown>,
    produce: (dir: string, note: (fraction: number) => void) => Promise<T>,
    ready: (outputs: T, dir: string) => boolean,
    summary: (outputs: T) => string,
    apply?: (result: Cached<T>) => Promise<void>,
  ): Promise<Cached<T>> => {
    if (signal.aborted) throw new CancelledError();
    const row = rows.find((item) => item.name === name);
    if (!row) throw new StageError('MISSING_STAGE', `The “${name}” step is missing from this job.`);
    job.currentStage = name;
    const hash = hashObject({ stageVersion: versionNo, ...inputs });
    const dir = ws.stageDir(project.id, name, hash);
    const marker = path.join(dir, 'stage.json');
    row.inputHash = hash;
    row.inputs = { stageVersion: versionNo, ...inputs };
    let outputs: T | null = null;
    let cached = false;
    if (existsSync(marker)) {
      try {
        const saved = JSON.parse(await readFile(marker, 'utf8')) as { outputs: T };
        if (ready(saved.outputs, dir)) {
          outputs = saved.outputs;
          cached = true;
        }
      } catch {
        outputs = null;
      }
    }
    if (!outputs) {
      row.status = 'running';
      row.progress = 0;
      row.cached = false;
      row.attempts += 1;
      row.startedAt = new Date();
      row.error = null;
      await touch(row, true);
      await args.log(name, 'info', `▶ ${rowLabel(name)}`);
      await mkdir(dir, { recursive: true });
      outputs = await produce(dir, (fraction) => {
        row.progress = Math.max(0, Math.min(1, fraction));
        void touch(row);
      });
      if (signal.aborted) throw new CancelledError();
      const tmp = `${marker}.tmp`;
      await writeFile(tmp, JSON.stringify({ outputs }, null, 2));
      await rename(tmp, marker);
      await args.log(name, 'info', summary(outputs));
    } else {
      await args.log(name, 'info', `Reused “${rowLabel(name)}”. It was not done again.`);
    }
    row.status = cached ? 'cached' : 'succeeded';
    row.cached = cached;
    row.progress = 1;
    row.outputs = outputs;
    row.summary = summary(outputs).slice(0, 300);
    row.startedAt = row.startedAt ?? new Date();
    row.finishedAt = new Date();
    await touch(row, true);
    const result = { outputs, dir, hash };
    await apply?.(result);
    return result;
  };

  const brief = await readBrief(ws, project.id);
  const assets = await readAssets(ws, project.id);
  const overridePath = path.join(ws.versionDir(project.id, version.id), 'studio-plan.override.json');
  const reviewMode = await readReviewMode(path.join(ws.versionDir(project.id, version.id), STUDIO_RERENDER_FILE));
  if (reviewMode !== 'ai') await args.log(null, 'info', reviewMode === 'none' ? 'Rendering again without a review. No AI model will be called.' : 'Rendering again with checks on this computer only. No AI model will be called.');

  const ingested = await run(
    'studio_ingest',
    STUDIO_STAGE_VERSIONS.ingest,
    {
      brief,
      assets: assets.map((asset) => ({ id: asset.id, sha256: asset.sha256, kind: asset.kind, role: asset.role })),
      language: version.settings.language,
      whisper: brief.mode === 'audio' ? app.whisperModel : null,
    },
    async (dir) => {
      const doc = await collectSections({ brief, assets, dir, tools, app, ws, settings, language: version.settings.language, signal, log: (message) => args.log('studio_ingest', 'info', message) });
      await writeJson(dir, 'sections.json', doc);
      for (const warning of doc.warnings) await args.log('studio_ingest', 'warn', warning);
      return { sections: doc.sections.length, warnings: doc.warnings.length, language: doc.language };
    },
    (_outputs, dir) => existsSync(path.join(dir, 'sections.json')),
    (outputs) => `Read ${outputs.sections} section${outputs.sections === 1 ? '' : 's'}${outputs.warnings ? `, with ${outputs.warnings} note${outputs.warnings === 1 ? '' : 's'}` : ''}.`,
  );

  const planned = await run(
    'studio_plan',
    STUDIO_STAGE_VERSIONS.plan,
    {
      sections: ingested.hash,
      brief,
      title: project.name,
      prompt: hashText(readFileSync(path.join(ws.promptsDir, 'studio-plan.md'), 'utf8')),
      override: existsSync(overridePath) ? await fileHash(overridePath) : null,
      // The plan's operations follow the captions switch.
      captions: version.settings.operations.captions !== 'off',
    },
    async (dir) => {
      const sections = StudioSectionsDocumentSchema.parse(JSON.parse(await readFile(path.join(ingested.dir, 'sections.json'), 'utf8')));
      let plan: StudioPlan;
      let provider: 'local' | 'edited' | 'provider' = 'local';
      let truncated = false;
      let illustrated = 0;
      if (existsSync(overridePath)) {
        plan = StudioPlanSchema.parse(JSON.parse(await readFile(overridePath, 'utf8')));
        provider = 'edited';
        illustrated = plan.graphics.length;
        await args.log('studio_plan', 'info', 'Using your scene edits. No AI model was called.');
      } else if (reviewMode !== 'ai') {
        throw new StageError('STUDIO_PLAN_MISSING', 'This re-render has no saved storyboard to use.', 'Re-render from a finished version, or make the video again.', false);
      } else if (brief.planning === 'provider') {
        const appSettings = await settings.get();
        const cap = studioCallCap(brief.intelligence, appSettings.maxAiInvocationsPerJob);
        const model = await settings.aiProvider();
        await args.log('studio_plan', 'info', `Planning with ${model.label}. This uses your AI account. The budget for this video is ${cap} call${cap === 1 ? '' : 's'}.`);
        try {
          const result = await planStudioWithProvider(model, {
            title: project.name,
            sections: sections.sections,
            instructions: brief.instructions,
            audience: brief.audience,
            tone: brief.tone,
            targetDurationSec: brief.targetDurationSec,
            narration: brief.narration,
            music: brief.music,
            intelligence: brief.intelligence,
            settings: version.settings,
            template: readFileSync(path.join(ws.promptsDir, 'studio-plan.md'), 'utf8'),
            signal,
            timeoutMs: appSettings.codexTimeoutSec * 1000,
            maxAttempts: 2,
            beforeAttempt: async () => {
              await args.usage.guardQuota();
              await guardJobTokens(args.usage, job.id);
              args.aiCalls.n = claimAiCall(args.aiCalls.n, cap);
            },
            onAttempt: (obs) => recordCall(args, 'studio_plan', model.id, appSettings, obs),
            onLog: (level, message) => void args.log('studio_plan', level === 'warn' ? 'warn' : 'info', message),
          });
          plan = result.plan;
        } catch (error) {
          throw studioPlanFailure(error);
        }
        provider = 'provider';
        illustrated = plan.graphics.length;
        await args.log('studio_plan', 'info', `The storyboard has ${plan.scenes.length} scenes and ${illustrated} illustrated pictures. Creative instructions were sent with the source. Calls used: ${args.aiCalls.n} of ${cap}.`);
      } else {
        const recording = sections.sections.find((section) => section.endSec !== null);
        const result = planStudioLocal({
          title: project.name,
          sections: sections.sections,
          language: version.settings.language === 'auto' ? (sections.language ?? 'auto') : version.settings.language,
          targetDurationSec: brief.targetDurationSec,
          narration: brief.narration,
          mode: brief.mode,
          music: brief.music,
          recordingDurationSec: recording ? Math.max(...sections.sections.map((section) => section.endSec ?? 0)) : null,
          captions: version.settings.operations.captions !== 'off',
        });
        plan = result.plan;
        truncated = result.truncated;
        await args.log('studio_plan', 'info', brief.instructions.trim()
          ? 'Offline planning kept your words as written. Creative instructions are saved, and this mode does not ask a model to follow them.'
          : 'The storyboard was shaped from your words on this computer. No AI model was called.');
      }
      await writeJson(dir, 'studio-plan.json', plan);
      return { scenes: plan.scenes.length, provider, truncated, language: plan.language, illustrated };
    },
    (_outputs, dir) => existsSync(path.join(dir, 'studio-plan.json')),
    (outputs) => {
      const scenes = Number(outputs.scenes);
      const pictures = Number(outputs.illustrated ?? 0);
      if (outputs.provider === 'provider') {
        return `${scenes} scene${scenes === 1 ? '' : 's'}, ${pictures} illustrated. Used your AI account.`;
      }
      return `${scenes} scene${scenes === 1 ? '' : 's'} · ${outputs.provider === 'edited' ? 'your edits' : 'from your material'}${outputs.truncated ? ' · some source text was shortened to fit' : ''}. No AI model was called.`;
    },
  );

  // Narration depends only on the spoken words, not on the pictures. Keying on the whole plan made every
  // re-render or graphics edit synthesize the voice again (minutes with Chatterbox, and a different take).
  const spokenPlan = StudioPlanSchema.parse(JSON.parse(await readFile(path.join(planned.dir, 'studio-plan.json'), 'utf8')));
  const narrated = await run(
    'studio_narrate',
    STUDIO_STAGE_VERSIONS.narrate,
    { speech: narrationKey(spokenPlan, brief.narration), transcript: brief.narration === 'recording' ? ingested.hash : null, voice: brief.voice, rate: brief.rate, narration: brief.narration, speechEngine: brief.speechEngine, assets: assets.map((asset) => asset.sha256), whisper: brief.narration === 'system' ? app.whisperModel : null },
    async (dir, note) => {
      const earlier = await findEarlierNarration(args.db, ws, project.id, narrationKey(spokenPlan, brief.narration), {
        voice: brief.voice,
        rate: brief.rate,
        narration: brief.narration,
        speechEngine: brief.speechEngine,
      });
      if (earlier) {
        await args.log('studio_narrate', 'info', 'Reusing the narration already recorded for these exact words.');
        return copyNarration(earlier, dir);
      }
      return narrate({
      dir,
      tools,
      brief,
      assets,
      ws,
      planPath: path.join(planned.dir, 'studio-plan.json'),
      transcriptPath: path.join(ingested.dir, 'transcript.json'),
      whisper: await whisperAligner(settings, ws, app),
      signal,
      note,
      log: (message) => args.log('studio_narrate', 'info', message),
      });
    },
    (outputs, dir) => outputs.audioFile === null || existsSync(path.join(dir, String(outputs.audioFile))),
    (outputs) => ('reused' in outputs && outputs.reused ? `Reused the narration already recorded for these words${outputs.voice ? ` (${outputs.voice})` : ''}. Nothing was spoken again.` : outputs.mode === 'silent' ? 'No narration. The words stay on screen.' : outputs.mode === 'track' ? 'Using your recording as the voice.' : `Spoke on this computer${outputs.voice ? ` with ${outputs.voice}` : ''}.`),
  );

  const composed = await run(
    'studio_compose',
    STUDIO_STAGE_VERSIONS.compose,
    {
      plan: planned.hash,
      narration: narrated.hash,
      aspect: version.settings.aspectRatio,
      style: version.settings.style,
      intensity: version.settings.animationIntensity,
      // Burned-in captions follow the switch, and compile reads it from the settings.
      captions: version.settings.operations.captions,
      music: brief.music,
      audience: brief.audience,
    },
    async (dir) => {
      const plan = StudioPlanSchema.parse(JSON.parse(await readFile(path.join(planned.dir, 'studio-plan.json'), 'utf8')));
      const beats = JSON.parse(await readFile(path.join(narrated.dir, 'beats.json'), 'utf8')) as Beats;
      const compiled = compileStudioTimeline({
        plan,
        settings: version.settings,
        audience: brief.audience,
        sceneDurations: beats.sceneDurations,
        words: beats.words,
      });
      const durationSec = compiled.timeline.durationInFrames / compiled.timeline.fps;
      let mix: string | null = null;
      const voice = beats.audioFile ? path.join(narrated.dir, beats.audioFile) : null;
      if (plan.operations.includes('music')) {
        const bed = path.join(dir, 'bed.m4a');
        const supplied = assets.find((asset) => asset.role === 'music');
        if (supplied) await convertToWav(tools, ws.abs(supplied.src), path.join(dir, 'bed.wav'), { signal });
        else {
          await generateAmbientBed(tools, bed, durationSec, version.settings.style === 'energetic' ? 'energetic' : version.settings.style === 'educational' ? 'focused' : 'calm', { signal });
          await convertToWav(tools, bed, path.join(dir, 'bed.wav'), { signal });
        }
        if (voice) {
          await mixVoiceWithBed(tools, voice, path.join(dir, 'bed.wav'), path.join(dir, 'mix.wav'), durationSec, { signal });
          mix = 'mix.wav';
        } else {
          await fitAudioDuration(tools, path.join(dir, 'bed.wav'), path.join(dir, 'mix.wav'), durationSec, { signal });
          mix = 'mix.wav';
        }
      } else if (voice) {
        await copyFile(voice, path.join(dir, 'mix.wav'));
        mix = 'mix.wav';
      }
      const timings: StudioTimings = {
        ...compiled.timings,
        narration: mix ? [{ src: mix, startSec: 0, durationSec }] : [],
      };
      await writeJson(dir, 'timeline.json', compiled.timeline);
      if (compiled.preflight) await writeJson(dir, 'preflight.json', compiled.preflight);
      await writeJson(dir, 'studio-timings.json', timings);
      if (compiled.srt.trim()) await writeFile(path.join(dir, 'captions.srt'), compiled.srt);
      return { durationSec, width: compiled.timeline.width, height: compiled.timeline.height, mix, captions: compiled.srt.trim() ? 'captions.srt' : null, graphics: compiled.timeline.graphics.length, alignment: beats.alignment };
    },
    (outputs, dir) => existsSync(path.join(dir, 'timeline.json')) && (outputs.mix === null || existsSync(path.join(dir, 'mix.wav'))),
    (outputs) => `Picture is ${outputs.width}×${outputs.height}, ${Number(outputs.durationSec).toFixed(1)}s${Number(outputs.graphics) ? `, ${outputs.graphics} illustrated scenes` : ''}.`,
  );

  const bundleHash = await motionLibraryHash();
  const reviewed = await run(
    'studio_review',
    STUDIO_STAGE_VERSIONS.review,
    {
      compose: composed.hash,
      plan: planned.hash,
      mode: reviewMode,
      intelligence: brief.intelligence,
      review: app.qualityReview,
      repair: app.autoRepair,
      budget: app.maxAiInvocationsPerJob,
      passes: app.maxRepairPasses,
      shareFrames: app.sharePreviewFrames,
      model: reviewMode === 'ai' ? app.codexModel : null,
      effort: reviewMode === 'ai' ? app.codexReasoningEffort : null,
      prompts: reviewMode === 'ai' ? ['quality-review.md', 'repair-patch.md', 'repair-verify.md'].map((name) => promptHash(ws.promptsDir, name)) : null,
      // Review stills and the reviewed timeline come from this renderer and compiler.
      bundle: bundleHash,
      compile: STUDIO_STAGE_VERSIONS.compose,
    },
    async (dir) => {
      const plan = StudioPlanSchema.parse(JSON.parse(await readFile(path.join(planned.dir, 'studio-plan.json'), 'utf8')));
      const beats = JSON.parse(await readFile(path.join(narrated.dir, 'beats.json'), 'utf8')) as Beats;
      const timeline = JSON.parse(await readFile(path.join(composed.dir, 'timeline.json'), 'utf8')) as ReturnType<typeof compileStudioTimeline>['timeline'];
      if (reviewMode === 'ai' && brief.planning !== 'provider') {
        const quality = { state: 'unavailable', label: 'Render completed, review unavailable', summary: 'Offline planning does not ask a model to review the picture.', findings: [], coverage: null, repair: null };
        await writeJson(dir, 'review.json', { quality });
        return { skipped: quality.summary, compliant: false, framesSent: 0, recompiled: false, quality };
      }
      const ai = reviewMode === 'ai';
      const serveUrl = ai ? await getBundle(ws.cacheDir, (message) => void args.log('studio_review', 'info', message)) : '';
      const model = ai ? await settings.aiProvider() : NO_AI_PROVIDER;
      // Zero-AI modes get no call budget at all, so even a mistake cannot reach a model.
      const cap = ai ? studioCallCap(brief.intelligence, app.maxAiInvocationsPerJob) : 0;
      const result = await reviewStudioPicture({
        dir,
        plan,
        timeline,
        brief,
        settings: version.settings,
        app,
        sceneDurations: beats.sceneDurations,
        words: beats.words ?? [],
        tools,
        provider: model,
        serveUrl,
        promptsDir: ws.promptsDir,
        signal,
        calls: args.aiCalls,
        cap,
        usage: args.usage,
        projectId: project.id,
        versionId: version.id,
        jobId: job.id,
        log: (message) => args.log('studio_review', 'info', message),
        mode: reviewMode,
        issues: await readPreflightIssues(path.join(composed.dir, 'preflight.json')),
        preflighted: existsSync(path.join(composed.dir, 'preflight.json')),
      });
      return {
        skipped: result.quality.state === 'unavailable' ? result.quality.summary : undefined,
        compliant: result.quality.state === 'passed' || result.quality.state === 'verified',
        framesSent: result.framesSent,
        recompiled: result.recompiled,
        quality: result.quality,
        mode: reviewMode,
      };
    },
    (_outputs, dir) => existsSync(path.join(dir, 'review.json')),
    (outputs) => String(outputs.quality && typeof outputs.quality === 'object' && 'summary' in outputs.quality ? (outputs.quality as { summary?: string }).summary : outputs.skipped ?? 'Reviewed the rendered scenes.'),
  );

  await run(
    'studio_render',
    STUDIO_STAGE_VERSIONS.render,
    { compose: composed.hash, review: reviewed.hash, bundle: bundleHash, resolution: version.settings.finalResolution },
    async (dir, note) => {
      const reviewedTimeline = path.join(reviewed.dir, 'timeline.json');
      const timelinePath = reviewed.outputs.recompiled && existsSync(reviewedTimeline) ? reviewedTimeline : path.join(composed.dir, 'timeline.json');
      const timeline = JSON.parse(await readFile(timelinePath, 'utf8')) as ReturnType<typeof compileStudioTimeline>['timeline'];
      timeline.videoSrc = '';
      const serveUrl = await getBundle(ws.cacheDir, (message) => void args.log('studio_render', 'info', message), note);
      const raw = path.join(dir, 'render.mp4');
      const withAudio = path.join(dir, 'final.mp4');
      const scale = version.settings.finalResolution === '1080p' ? 1 : 2 / 3;
      await renderTimelineVideo({
        serveUrl,
        timeline,
        output: raw,
        scale,
        quality: 'final',
        concurrency: app.renderConcurrency,
        signal,
        onProgress: (fraction) => note(fraction * 0.9),
        onLog: (message) => void args.log('studio_render', 'info', message),
      });
      const mix = composed.outputs.mix ? path.join(composed.dir, String(composed.outputs.mix)) : null;
      if (mix) await muxAudioOntoVideo(tools, raw, mix, withAudio, { signal });
      else await copyFile(raw, withAudio);
      await rm(raw, { force: true });
      const probe = await probeMedia(tools, withAudio, signal);
      if (!probe.video || probe.durationSec < 0.4) {
        throw new StageError('RENDER_INVALID', 'The finished file has no playable picture.', 'Try the video again.', true);
      }
      if (mix && !probe.audio) throw new StageError('RENDER_INVALID', 'The finished file is missing its audio.', 'Try the video again.', true);
      const short = Math.min(probe.video.displayWidth, probe.video.displayHeight);
      const previewFilter = probe.video.displayWidth >= probe.video.displayHeight ? 'scale=-2:720' : 'scale=720:-2';
      if (short > 720) await scaleVideo(tools, withAudio, path.join(dir, 'preview.mp4'), previewFilter, !!probe.audio, { signal });
      else await copyFile(withAudio, path.join(dir, 'preview.mp4'));
      const at = Math.min(1, probe.durationSec / 3);
      await extractFrame(tools, withAudio, at, path.join(dir, 'thumbnail.png'), { width: 540, signal });
      await extractFrame(tools, withAudio, at, path.join(dir, 'still-01.png'), { width: 640, signal });
      const expected = timeline.durationInFrames / timeline.fps;
      const checks = [
        { name: 'Picture', passed: !!probe.video, detail: probe.video ? `${probe.video.displayWidth}x${probe.video.displayHeight}` : 'none' },
        { name: 'Duration', passed: Math.abs(probe.durationSec - expected) <= 0.75, detail: `${probe.durationSec.toFixed(2)}s vs ${expected.toFixed(2)}s` },
        { name: 'Audio', passed: mix ? !!probe.audio : true, detail: mix ? (probe.audio ? 'present' : 'missing') : 'not requested' },
        { name: 'Scenes', passed: timeline.graphics.length > 0 || timeline.overlays.length > 0, detail: timeline.graphics.length ? `${timeline.graphics.length} illustrated scenes` : `${timeline.overlays.length} text cards` },
      ];
      await writeJson(dir, 'validation-report.json', { valid: checks.every((check) => check.passed), checks, plan: null, generatedAt: new Date().toISOString() });
      await copyFile(path.join(planned.dir, 'studio-plan.json'), path.join(dir, 'studio-plan.json'));
      await copyFile(path.join(ingested.dir, 'sections.json'), path.join(dir, 'studio-sections.json'));
      await copyFile(timelinePath, path.join(dir, 'timeline.json'));
      await copyFile(path.join(composed.dir, 'studio-timings.json'), path.join(dir, 'studio-timings.json'));
      const reviewedPlan = path.join(reviewed.dir, 'studio-plan.json');
      if (existsSync(reviewedPlan)) await copyFile(reviewedPlan, path.join(dir, 'studio-plan.json'));
      const captions = path.join(composed.dir, 'captions.srt');
      if (existsSync(captions)) await copyFile(captions, path.join(dir, 'captions.srt'));
      note(1);
      return { durationSec: probe.durationSec, hasAudio: !!probe.audio, width: probe.video.displayWidth, height: probe.video.displayHeight };
    },
    (_outputs, dir) => existsSync(path.join(dir, 'final.mp4')) && existsSync(path.join(dir, 'preview.mp4')),
    (outputs) => `Playable ${outputs.width}×${outputs.height} video, ${Number(outputs.durationSec).toFixed(1)}s${outputs.hasAudio ? ', with audio' : ''}.`,
    async (result) => {
      const names = ['final.mp4', 'preview.mp4', 'thumbnail.png', 'timeline.json', 'studio-plan.json', 'studio-sections.json', 'studio-timings.json', ...(existsSync(path.join(result.dir, 'captions.srt')) ? ['captions.srt'] : []), ...(existsSync(path.join(result.dir, 'validation-report.json')) ? ['validation-report.json'] : [])];
      const artifacts = Object.fromEntries(names.map((name) => [name, ws.rel(path.join(result.dir, name))]));
      await args.db.getRepository(VideoVersionEntity).update(version.id, {
        artifacts,
        stills: [`/api/media/stage/${project.id}/studio_render/${result.hash}/still-01.png`],
        durationSec: Number(result.outputs.durationSec),
      });
      await args.db.getRepository(ProjectEntity).update(project.id, { thumbnailPath: artifacts['thumbnail.png'], currentVersionId: version.id });
    },
  );
}

/**
 * Studio stage versions. Bump one when its behaviour changes so cached outputs are not reused.
 * plan 3, compose 3, review 2, render 3: Phase 7 (compile changes, risk-driven review with rollback).
 * plan 4, compose 4, review 3, render 4: Phase 7 wave 2 (ingest keeps silent scenes and the cast, plan
 * honors the captions switch, resolver fits circles and objects, caption-safe fit uses the real style and plate).
 */
export const STUDIO_STAGE_VERSIONS = { ingest: 1, plan: 4, narrate: 3, compose: 5, review: 4, render: 5 } as const;

/**
 * The user-facing error for a failed provider storyboard, keeping the code, hint and retry advice.
 * Cancellation and budget errors (thrown by the attempt guards) pass through unchanged.
 */
export function studioPlanFailure(error: unknown): Error {
  if (error instanceof StageError || error instanceof CancelledError) return error;
  if (error instanceof AiProviderError) return new StageError(error.code, error.message, error.hint, error.retryable);
  // The response arrived but could not become a storyboard (nothing usable, or no picture could be drawn).
  if (error instanceof StudioPlanIngestError) return new StageError(error.code, error.message, error.hint, error.retryable);
  const message = error instanceof Error ? error.message : 'The planner response could not be used.';
  return new StageError('STUDIO_PLAN_INVALID', message, 'Try the video again. A failed attempt still counts toward the budget.', true);
}

/** Written next to a version's plan override by a zero-AI re-render. */
export const STUDIO_RERENDER_FILE = 'studio-rerender.json';

/** The review mode a version asked for. Anything unreadable falls back to the normal AI review. */
export async function readReviewMode(file: string): Promise<StudioReviewMode> {
  if (!existsSync(file)) return 'ai';
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { review?: unknown };
    const mode = StudioReviewModeSchema.safeParse(parsed.review);
    // A file that exists but cannot be read must not turn into AI spending.
    return mode.success ? mode.data : 'none';
  } catch {
    return 'none';
  }
}

/** Issues a compose-time preflight saved, if any. Invalid entries are ignored. */
async function readPreflightIssues(file: string): Promise<DeterministicIssue[]> {
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as unknown;
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { issues?: unknown }).issues) ? (raw as { issues: unknown[] }).issues : [];
    return list.flatMap((item) => {
      const parsed = DeterministicIssueSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }).slice(0, 60);
  } catch {
    return [];
  }
}

/** Stands in for a model where none may be called. Any call is a bug, so it fails loudly. */
const NO_AI_PROVIDER: AiProvider = {
  id: 'none',
  label: 'No AI model',
  health: async () => ({ id: 'none', available: false, authenticated: false, authMode: 'none', version: null, detail: 'No AI model is used for this render.' }),
  generateStructured: async () => {
    throw new AiProviderError('BUDGET_EXCEEDED', 'This render does not call an AI model.', null);
  },
};

function promptHash(dir: string, name: string) {
  const file = path.join(dir, name);
  return existsSync(file) ? hashText(readFileSync(file, 'utf8')) : null;
}

function rowLabel(name: StageName) {
  return (
    {
      studio_ingest: 'Reading your material',
      studio_plan: 'Shaping the video',
      studio_narrate: 'Preparing the voice',
      studio_compose: 'Laying out the scenes',
      studio_review: 'Reviewing the picture',
      studio_render: 'Rendering the video',
    } as Partial<Record<StageName, string>>
  )[name] ?? name;
}

async function collectSections(input: {
  brief: StudioBrief;
  assets: StudioAsset[];
  dir: string;
  tools: MediaTools;
  app: Awaited<ReturnType<SettingsService['get']>>;
  ws: WorkspaceService;
  settings: SettingsService;
  language: Language;
  signal: AbortSignal;
  log: (message: string) => Promise<void>;
}): Promise<ReturnType<typeof StudioSectionsDocumentSchema.parse>> {
  const warnings: string[] = [];
  const sections: StudioSection[] = [];
  let language: 'he' | 'en' | null = null;
  if (input.assets.some((asset) => asset.kind === 'image' || asset.kind === 'video')) {
    warnings.push('Photos and extra videos are kept with the project. This version does not place them in the picture.');
  }
  for (const asset of input.assets.filter((item) => item.kind === 'document')) {
    let extracted;
    try {
      extracted = await extractDocument(input.ws.abs(asset.src));
    } catch (error) {
      throw new StageError('DOCUMENT_UNREADABLE', error instanceof Error ? error.message : 'The document could not be read.', 'Try a text, Markdown, PDF, Word, or PowerPoint file with real text.', false);
    }
    warnings.push(...extracted.warnings);
    if (!extracted.textExtractable) continue;
    for (const section of extracted.sections) {
      sections.push(
        StudioSectionSchema.parse({
          id: `s${sections.length + 1}`,
          assetId: asset.id,
          page: section.page,
          heading: section.heading,
          text: section.text,
          startSec: null,
          endSec: null,
        }),
      );
    }
  }
  const recording = input.assets.find((asset) => asset.kind === 'audio' && (asset.role === 'narration' || input.brief.mode === 'audio'));
  if (recording && input.brief.mode === 'audio') {
    const binary = await input.settings.whisperBinary();
    if (!binary) throw new StageError('WHISPER_MISSING', 'whisper.cpp is not installed, so the recording cannot be transcribed.', 'Run `pnpm setup`, or start from written words instead.', false);
    if (!(await isModelPresent(input.ws.modelsDir, input.app.whisperModel))) {
      throw new StageError('WHISPER_MODEL_MISSING', `The speech model “${input.app.whisperModel}” is not downloaded.`, 'Download it from Setup, or run `pnpm setup`.', false);
    }
    const wav = path.join(input.dir, 'speech.wav');
    await extractSpeechAudio(input.tools, input.ws.abs(recording.src), wav, { signal: input.signal });
    const probe = await probeMedia(input.tools, input.ws.abs(recording.src), input.signal);
    await input.log(`Transcribing on this computer with ${input.app.whisperModel}.`);
    const transcript = await transcribeWithWhisper({
      binary,
      modelPath: modelPath(input.ws.modelsDir, input.app.whisperModel),
      model: input.app.whisperModel,
      language: input.language,
      audioPath: wav,
      workDir: path.join(input.dir, 'whisper'),
      durationSec: probe.durationSec || 1,
      signal: input.signal,
      onLog: () => undefined,
    });
    if (!transcript.words.length) {
      throw new StageError('NO_SPEECH', 'No speech was found in the recording.', 'Try another recording, or start from written words.', false);
    }
    language = transcript.language;
    sections.length = 0;
    const pieces = transcript.segments.length
      ? transcript.segments
      : [{ text: transcript.words.map((word) => word.text).join(' '), start: transcript.words[0]!.start, end: transcript.words[transcript.words.length - 1]!.end }];
    for (const piece of pieces) {
      const text = piece.text.trim();
      if (!text) continue;
      sections.push(
        StudioSectionSchema.parse({
          id: `s${sections.length + 1}`,
          assetId: recording.id,
          page: null,
          heading: null,
          text,
          startSec: Math.max(0, piece.start),
          endSec: Math.max(piece.start + 0.2, piece.end),
        }),
      );
    }
    await writeJson(input.dir, 'transcript.json', transcript);
  }
  if (!sections.length && input.brief.sourceText.trim()) {
    const parts = input.brief.sourceText
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean);
    for (const part of parts.length ? parts : [input.brief.sourceText.trim()]) {
      sections.push(
        StudioSectionSchema.parse({
          id: `s${sections.length + 1}`,
          assetId: null,
          page: null,
          heading: null,
          text: part.slice(0, 20_000),
          startSec: null,
          endSec: null,
        }),
      );
    }
  }
  if (!sections.length) {
    throw new StageError('STUDIO_EMPTY', 'There is nothing to make a video from yet.', 'Add a document, a recording, or the words you want on screen.', false);
  }
  return StudioSectionsDocumentSchema.parse({ language, warnings: warnings.slice(0, 30), sections });
}

interface Beats {
  audioFile: string | null;
  sceneDurations: { id: string; durationSec: number }[];
  words?: { text: string; start: number; end: number }[];
  alignment?: 'aligned' | 'estimated' | 'recording' | 'silent';
}

async function narrate(input: {
  dir: string;
  tools: MediaTools;
  brief: StudioBrief;
  assets: StudioAsset[];
  ws: WorkspaceService;
  planPath: string;
  transcriptPath: string;
  whisper: { binary: string; modelPath: string; model: WhisperModel } | null;
  signal: AbortSignal;
  note: (fraction: number) => void;
  log: (message: string) => Promise<void>;
}): Promise<{ mode: 'track' | 'clips' | 'silent'; audioFile: string | null; voice: string | null }> {
  const plan = StudioPlanSchema.parse(JSON.parse(await readFile(input.planPath, 'utf8')));
  const recording = input.assets.find((asset) => asset.kind === 'audio' && (asset.role === 'narration' || input.brief.mode === 'audio'));
  if (recording && (input.brief.narration === 'recording' || input.brief.mode === 'audio')) {
    const duration = plan.scenes.reduce((total, scene) => total + scene.durationSec, 0);
    await fitAudioDuration(input.tools, input.ws.abs(recording.src), path.join(input.dir, 'voice.wav'), duration, { signal: input.signal });
    const beats: Beats = { audioFile: 'voice.wav', sceneDurations: plan.scenes.map((scene) => ({ id: scene.id, durationSec: scene.durationSec })), alignment: 'recording' };
    if (existsSync(input.transcriptPath)) {
      const transcript = JSON.parse(await readFile(input.transcriptPath, 'utf8')) as { words?: { text: string; start: number; end: number }[] };
      beats.words = (transcript.words ?? []).filter((word) => word.end > word.start);
    }
    await writeJson(input.dir, 'beats.json', beats);
    return { mode: 'track', audioFile: 'voice.wav', voice: null };
  }
  if (input.brief.narration !== 'system') {
    await writeJson(input.dir, 'beats.json', { audioFile: null, sceneDurations: plan.scenes.map((scene) => ({ id: scene.id, durationSec: scene.durationSec })), alignment: 'silent' });
    return { mode: 'silent', audioFile: null, voice: null };
  }
  const chatterbox = chatterboxPython(input.ws.root);
  const choice = chooseSpeechEngine(input.brief.speechEngine, !!chatterbox, plan.language);
  if (choice.unavailable) {
    throw new StageError('CHATTERBOX_MISSING', 'Chatterbox is not installed, so this narration was not started.', CHATTERBOX_INSTALL, false);
  }
  if (choice.hebrewOnMac) {
    await input.log('Chatterbox is installed, and Hebrew stays on the Mac voice. On this computer Chatterbox did not pronounce a Hebrew script. No speech service is called.');
  }
  const pieces: string[] = [];
  const sceneDurations: { id: string; durationSec: number }[] = [];
  let voice: string | null = null;
  if (choice.engine === 'chatterbox') {
    await input.log('Speaking with Chatterbox Multilingual on this computer. No speech service is called.');
    const spoken = plan.scenes.filter((scene) => scene.spokenText.trim());
    try {
      const result = await synthesizeChatterbox({
        python: chatterbox!,
        script: path.join(input.ws.repoRoot, 'tools', 'chatterbox', 'narrate.py'),
        language: plan.language,
        scenes: spoken.map((scene) => ({ id: scene.id, text: scene.spokenText, wav: path.join(input.dir, `${scene.id}-raw.wav`) })),
        workDir: input.dir,
        signal: input.signal,
      });
      const gigabytes = result.maxRssBytes / 1_000_000_000;
      await input.log(`Chatterbox loaded in ${result.loadSec.toFixed(1)}s on ${result.device}. Peak memory about ${gigabytes.toFixed(1)} GB.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Chatterbox failed.';
      throw new StageError('CHATTERBOX_FAILED', message.split('\n')[0]?.slice(0, 400) || 'Chatterbox failed.', 'The Mac voice was not used, because this video asked for Chatterbox. Fix the install, or switch the narration engine to the Mac voice.', false);
    }
    voice = 'Chatterbox';
    for (let index = 0; index < plan.scenes.length; index++) {
      const scene = plan.scenes[index]!;
      input.note(index / plan.scenes.length);
      if (!scene.spokenText.trim()) {
        const gap = path.join(input.dir, `${scene.id}-gap.wav`);
        await writeSilenceWav(input.tools, gap, scene.durationSec, { signal: input.signal });
        pieces.push(gap);
        sceneDurations.push({ id: scene.id, durationSec: scene.durationSec });
        continue;
      }
      const paced = path.join(input.dir, `${scene.id}.wav`);
      await applySpeechTempo(input.tools, path.join(input.dir, `${scene.id}-raw.wav`), paced, input.brief.rate, input.signal);
      const measured = (await probeMedia(input.tools, paced, input.signal)).durationSec;
      const duration = Math.max(2.5, measured + 0.25);
      const fitted = path.join(input.dir, `${scene.id}-fit.wav`);
      await fitAudioDuration(input.tools, paced, fitted, duration, { signal: input.signal });
      pieces.push(fitted);
      sceneDurations.push({ id: scene.id, durationSec: duration });
    }
  } else {
    if (!systemSpeechAvailable()) {
      throw new StageError('SPEECH_UNAVAILABLE', 'Spoken narration needs the macOS speech synthesizer, which is not available.', 'Choose “Text on screen” and make the video again.', false);
    }
    if (input.brief.speechEngine === 'auto' && !chatterbox) await input.log('Chatterbox is not installed, so this video uses the Mac voice.');
    try {
      voice = await resolveSystemVoice(input.brief.voice, plan.language, input.signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No speaking voice is available.';
      throw new StageError('SPEECH_VOICE_MISSING', message, plan.language === 'he'
        ? 'On this Mac the Hebrew voice is Carmit. If it is really missing: System Settings → Accessibility → Spoken Content → System Voice → Manage Voices, then download Hebrew. Or choose “Text on screen”.'
        : 'Download an English voice in System Settings → Accessibility → Spoken Content, or choose “Text on screen”.', false);
    }
    for (let index = 0; index < plan.scenes.length; index++) {
      const scene = plan.scenes[index]!;
      input.note(index / plan.scenes.length);
      if (!scene.spokenText.trim()) {
        const gap = path.join(input.dir, `${scene.id}-gap.wav`);
        await writeSilenceWav(input.tools, gap, scene.durationSec, { signal: input.signal });
        pieces.push(gap);
        sceneDurations.push({ id: scene.id, durationSec: scene.durationSec });
        continue;
      }
      const aiff = path.join(input.dir, `${scene.id}.aiff`);
      const wav = path.join(input.dir, `${scene.id}.wav`);
      await synthesizeSpeech({ text: scene.spokenText, aiffPath: aiff, voice, rate: input.brief.rate, signal: input.signal });
      await convertToWav(input.tools, aiff, wav, { signal: input.signal });
      await rm(aiff, { force: true });
      const measured = (await probeMedia(input.tools, wav, input.signal)).durationSec;
      const duration = Math.max(scene.durationSec, measured + 0.25);
      const fitted = path.join(input.dir, `${scene.id}-fit.wav`);
      await fitAudioDuration(input.tools, wav, fitted, duration, { signal: input.signal });
      pieces.push(fitted);
      sceneDurations.push({ id: scene.id, durationSec: duration });
    }
  }
  await concatAudio(input.tools, pieces, path.join(input.dir, 'voice.wav'), { signal: input.signal });
  const beats: Beats = { audioFile: 'voice.wav', sceneDurations, alignment: 'estimated' };
  if (input.whisper) {
    try {
      await input.log('Aligning captions to the spoken audio on this computer.');
      const transcript = await transcribeWithWhisper({
        binary: input.whisper.binary,
        modelPath: input.whisper.modelPath,
        model: input.whisper.model,
        language: plan.language,
        audioPath: path.join(input.dir, 'voice.wav'),
        workDir: path.join(input.dir, 'align'),
        durationSec: sceneDurations.reduce((total, scene) => total + scene.durationSec, 0) || 1,
        signal: input.signal,
        onLog: () => undefined,
      });
      let cursor = 0;
      let matched = 0;
      const words: NonNullable<Beats['words']> = [];
      for (let index = 0; index < plan.scenes.length; index++) {
        const scene = plan.scenes[index]!;
        const duration = sceneDurations[index]!.durationSec;
        const heard = transcript.words.filter((word) => word.start >= cursor - 0.08 && word.start < cursor + duration);
        const aligned = alignScriptToSpeech(scene.spokenText, heard, { start: cursor, end: cursor + duration });
        if (aligned.method === 'aligned') matched += 1;
        words.push(...aligned.words);
        cursor += duration;
      }
      beats.words = words;
      beats.alignment = matched >= Math.ceil(plan.scenes.length / 2) ? 'aligned' : 'estimated';
    } catch (error) {
      await input.log(`Captions are spread by word length. ${error instanceof Error ? error.message : 'Alignment did not finish.'}`);
    }
  } else {
    await input.log('Captions are spread by word length across each measured line. A local speech model was not available for alignment.');
  }
  await writeJson(input.dir, 'beats.json', beats);
  const voiceNote = voice ? `Speaking with ${voice}.` : 'Speaking with the computer’s default voice.';
  const alignNote = beats.alignment === 'aligned' ? ' Captions follow the recognized speech.' : ' Captions follow the measured line, with words spaced by length.';
  await input.log(`${voiceNote}${alignNote}`);
  return { mode: 'clips', audioFile: 'voice.wav', voice };
}

async function readBrief(ws: WorkspaceService, projectId: string): Promise<StudioBrief> {
  const file = path.join(ws.projectDir(projectId), 'studio', 'brief.json');
  if (!existsSync(file)) throw new StageError('STUDIO_BRIEF_MISSING', 'This project has no creative brief.', 'Describe the video and start again.', false);
  return StudioBriefSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}

async function readAssets(ws: WorkspaceService, projectId: string): Promise<StudioAsset[]> {
  const file = path.join(ws.projectDir(projectId), 'studio', 'assets.json');
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.map((asset) => StudioAssetSchema.parse(asset));
}

async function writeJson(dir: string, name: string, value: unknown) {
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `${name}.tmp`);
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, path.join(dir, name));
}

async function fileHash(file: string) {
  return createHash('sha256').update(await readFile(file)).digest('hex').slice(0, 16);
}

function hashText(text: string) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

async function whisperAligner(settings: SettingsService, ws: WorkspaceService, app: AppSettings) {
  const binary = await settings.whisperBinary();
  if (!binary || !(await isModelPresent(ws.modelsDir, app.whisperModel))) return null;
  return { binary, modelPath: modelPath(ws.modelsDir, app.whisperModel), model: app.whisperModel };
}

function recordCall(args: StudioRunArgs, stage: StageName, provider: string, app: AppSettings, obs: AttemptObservation) {
  return args.usage.record({
    ...obs,
    projectId: args.project.id,
    versionId: args.version.id,
    jobId: args.job.id,
    stage,
    provider,
    model: app.codexModel,
    reasoningEffort: app.codexReasoningEffort,
  });
}

/** Everything the voice stage reads from the plan. Graphics edits leave it unchanged, so the cached voice is reused. */
export function narrationKey(plan: Pick<StudioPlan, 'language' | 'scenes'>, mode: string) {
  // Planned durations only matter when there is no synthesized voice (silent scenes or a recording).
  const timed = mode !== 'system';
  return {
    language: plan.language,
    scenes: plan.scenes.map((scene) => (timed ? { id: scene.id, spokenText: scene.spokenText, durationSec: scene.durationSec } : { id: scene.id, spokenText: scene.spokenText })),
  };
}

type VoiceSettings = { voice: unknown; rate: unknown; narration: unknown; speechEngine: unknown };

/**
 * A finished narration of this project with the same spoken words and voice settings, if one exists.
 * Older runs keyed narration on the plan hash, so their plan is read to compare the words.
 */
async function findEarlierNarration(
  db: DataSource,
  ws: WorkspaceService,
  projectId: string,
  key: ReturnType<typeof narrationKey>,
  voice: VoiceSettings,
): Promise<string | null> {
  const rows = await db.getRepository(ProcessingStageEntity).find({ where: { projectId, name: 'studio_narrate', status: 'succeeded' }, order: { startedAt: 'ASC' } });
  const wanted = JSON.stringify(key);
  const seen = new Set<string>();
  // Oldest first, so a re-render keeps the voice of the original version.
  for (const row of rows) {
    if (!row.inputHash || seen.has(row.inputHash)) continue;
    seen.add(row.inputHash);
    const inputs = (row.inputs ?? {}) as Record<string, unknown>;
    if (inputs.voice !== voice.voice || inputs.rate !== voice.rate || inputs.narration !== voice.narration || inputs.speechEngine !== voice.speechEngine) continue;
    if (voice.narration === 'recording') continue;
    let earlierKey: unknown = inputs.speech ?? null;
    if (!earlierKey && typeof inputs.plan === 'string' && /^[a-f0-9]{8,64}$/.test(inputs.plan)) {
      const planFile = path.join(ws.stageDir(projectId, 'studio_plan', inputs.plan), 'studio-plan.json');
      if (!existsSync(planFile)) continue;
      try {
        earlierKey = narrationKey(StudioPlanSchema.parse(JSON.parse(await readFile(planFile, 'utf8'))), String(voice.narration));
      } catch {
        continue;
      }
    }
    if (JSON.stringify(earlierKey) !== wanted) continue;
    const dir = ws.stageDir(projectId, 'studio_narrate', row.inputHash);
    const marker = path.join(dir, 'stage.json');
    if (!existsSync(marker)) continue;
    try {
      const saved = JSON.parse(await readFile(marker, 'utf8')) as { outputs?: Record<string, unknown> };
      const audio = saved.outputs?.audioFile;
      if (saved.outputs && (audio === null || (typeof audio === 'string' && existsSync(path.join(dir, audio))))) return dir;
    } catch {
      continue;
    }
  }
  return null;
}

/** Copies a finished narration into a new stage folder. The earlier folder is never changed. */
async function copyNarration(from: string, to: string): Promise<Record<string, unknown>> {
  const saved = JSON.parse(await readFile(path.join(from, 'stage.json'), 'utf8')) as { outputs: Record<string, unknown> };
  await mkdir(to, { recursive: true });
  const copyTree = async (src: string, dst: string) => {
    for (const entry of await readdir(src, { withFileTypes: true })) {
      if (entry.name === 'stage.json') continue;
      const a = path.join(src, entry.name);
      const b = path.join(dst, entry.name);
      if (entry.isDirectory()) {
        await mkdir(b, { recursive: true });
        await copyTree(a, b);
      } else if (entry.isFile()) {
        await copyFile(a, b);
      }
    }
  };
  await copyTree(from, to);
  return { ...saved.outputs, reused: true };
}
