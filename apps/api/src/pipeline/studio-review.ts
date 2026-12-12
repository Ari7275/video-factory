import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AiEditPlanSchema,
  OPERATION_IDS,
  QualityReviewSchema,
  RepairPatchWireSchema,
  RepairVerificationSchema,
  StudioPlanSchema,
  clampQualityReview,
  intelligenceBudget,
  type AiEditPlan,
  type AppSettings,
  type GenerationSettings,
  type JobQualityDto,
  type ReviewFinding,
  type StudioBrief,
  type StudioPlan,
  type Timeline,
} from '@vf/contracts';
import { toStrictJsonSchema, type AiProvider, type AttemptObservation } from '@vf/ai-provider';
import { tileImages, type MediaTools } from '@vf/media-processing';
import {
  applyRepairPatch,
  compileStudioTimeline,
  fitGraphicsToSafeArea,
  normalizeRepairPatch,
  planReviewSamples,
  qualityLabel,
  repairContext,
  resolveQualityState,
  reviewCoverage,
  renderTimelineStill,
  type SceneWindow,
} from '@vf/video-engine';
import { claimAiCall } from './ai-session';
import type { UsageService } from '../usage/usage.service';

interface ReviewArgs {
  dir: string;
  plan: StudioPlan;
  timeline: Timeline;
  brief: StudioBrief;
  settings: GenerationSettings;
  app: AppSettings;
  sceneDurations: SceneWindow[];
  words: { text: string; start: number; end: number }[];
  tools: MediaTools;
  provider: AiProvider;
  serveUrl: string;
  promptsDir: string;
  signal: AbortSignal;
  calls: { n: number };
  cap: number;
  usage: UsageService;
  projectId: string;
  versionId: string;
  jobId: string;
  log: (message: string) => Promise<void>;
}

export interface StudioReviewResult {
  quality: JobQualityDto;
  plan: StudioPlan;
  recompiled: boolean;
  framesSent: number;
}

/** Reviews rendered scenes with the same schemas footage jobs use, and applies at most one localized repair. */
export async function reviewStudioPicture(args: ReviewArgs): Promise<StudioReviewResult> {
  const profile = intelligenceBudget(args.brief.intelligence);
  const skipped = async (summary: string): Promise<StudioReviewResult> => {
    const quality: JobQualityDto = {
      state: 'unavailable',
      label: qualityLabel('unavailable'),
      summary,
      findings: [],
      coverage: null,
      repair: null,
    };
    await mkdir(args.dir, { recursive: true });
    await writeFile(path.join(args.dir, 'review.json'), JSON.stringify({ quality }, null, 2));
    return { quality, plan: args.plan, recompiled: false, framesSent: 0 };
  };
  if (args.brief.planning !== 'provider') {
    return skipped('Offline planning does not ask a model to review the picture.');
  }
  if (!args.app.qualityReview || !profile.review) {
    return skipped(profile.review ? 'AI review is turned off in Settings.' : `${profile.label} does not spend a call on review.`);
  }

  const samples = planReviewSamples(args.timeline, { maxFrames: 8 });
  await mkdir(args.dir, { recursive: true });
  const stills: string[] = [];
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index]!;
    const file = path.join(args.dir, `frame-${String(index + 1).padStart(2, '0')}.png`);
    await renderTimelineStill({ serveUrl: args.serveUrl, timeline: args.timeline, frame: sample.frame, output: file, scale: 0.5 });
    stills.push(file);
  }
  const coverage = reviewCoverage(args.timeline.graphics, samples, { generated: samples.length, sent: stills.length });
  let images: string[] = [];
  if (args.app.sharePreviewFrames && stills.length) {
    const sheet = path.join(args.dir, 'review-sheet.jpg');
    await tileImages(args.tools, stills, sheet, Math.min(4, stills.length), args.signal);
    images = [sheet];
  }
  if (args.calls.n >= args.cap) {
    const quality: JobQualityDto = {
      state: 'unverified',
      label: qualityLabel('unverified'),
      summary: 'The invocation budget was already used, so the rendered scenes were not reviewed.',
      findings: [],
      coverage,
      repair: null,
    };
    await writeFile(path.join(args.dir, 'review.json'), JSON.stringify({ quality }, null, 2));
    return { quality, plan: args.plan, recompiled: false, framesSent: 0 };
  }

  const legend = samples.map((sample, index) => `${index + 1}. ${(sample.frame / args.timeline.fps).toFixed(1)}s ${sample.graphicId ?? 'picture'} ${sample.phase}`).join('\n');
  const template = readFileSync(path.join(args.promptsDir, 'quality-review.md'), 'utf8');
  const prompt = template
    .replace('{{INSTRUCTIONS}}', (args.brief.instructions || '(none)').slice(0, 4000))
    .replace('{{PLAN}}', JSON.stringify({ title: args.plan.title, interpretation: args.plan.interpretation, direction: args.plan.direction, graphics: args.plan.graphics.map((graphic) => ({ id: graphic.id, label: graphic.label ?? null, start: graphic.start, end: graphic.end })) }).slice(0, 8000))
    .replace('{{ISSUES}}', '(none)')
    .replace('{{TRANSCRIPT}}', args.words.map((word, index) => `[${index}@${word.start.toFixed(1)}]${word.text}`).join(' ').slice(0, 4000))
    .replace('{{FRAMES}}', images.length ? `One contact sheet is attached. Frames, left to right, top to bottom:\n${legend}\n${coverage.note}` : 'No frames attached. Say that the picture was not verified.')
    .replace('{{LIMITS}}', 'These are still frames of generated scenes. There is no source footage. They do not prove animation smoothness or audio synchronization.');

  await args.log(`Reviewing ${samples.length} rendered frame${samples.length === 1 ? '' : 's'} with ${args.provider.label}.`);
  const reviewed = await args.provider.generateStructured({
    schemaName: 'quality-review',
    prompt,
    images: images.length ? images : undefined,
    schema: QualityReviewSchema,
    jsonSchema: toStrictJsonSchema(QualityReviewSchema),
    signal: args.signal,
    timeoutMs: args.app.codexTimeoutSec * 1000,
    maxAttempts: 1,
    beforeAttempt: () => reserve(args),
    onAttempt: (obs) => record(args, 'studio_review', obs),
    onLog: (_level, message) => void args.log(message),
  });
  const review = clampQualityReview(reviewed.data);
  const repairable = review.findings.filter((finding) => finding.repairable && (finding.severity === 'error' || finding.severity === 'warning'));
  let plan = args.plan;
  let repaired = false;
  let repairFailed = false;
  let outcome = repairable.length ? 'not applied' : 'not needed';
  let verified: boolean | null = null;

  if (repairable.length && args.app.autoRepair && profile.repair && args.app.maxRepairPasses > 0) {
    const fitted = fitGraphicsToSafeArea(plan.graphics, { width: args.timeline.width, height: args.timeline.height, captions: true });
    if (fitted.moved.length) {
      plan = StudioPlanSchema.parse({ ...plan, graphics: fitted.graphics });
      repaired = true;
      outcome = 'Moved labels out of the caption band without another model call.';
      await args.log(outcome);
    }
    const pending = repairable.filter((finding) => !(fitted.moved.length && /overlap|caption|obscur|collision|band/i.test(`${finding.description} ${finding.suggestedCorrection}`)));
    if (pending.length && args.calls.n < args.cap) {
      const patched = await requestRepair(args, plan, pending);
      if (patched.ok) {
        plan = patched.plan;
        repaired = true;
        outcome = patched.outcome;
      } else {
        repairFailed = !repaired;
        outcome = patched.outcome;
        await args.log(`Localized repair was not applied: ${outcome}`);
      }
    } else if (pending.length) {
      repairFailed = !repaired;
      outcome = 'The AI call budget was already used, so no repair call was made.';
    }
    if (repaired && args.calls.n < args.cap) {
      const checked = await verifyRepair(args, plan, review.findings);
      verified = checked.verified;
      if (!checked.verified) outcome = `${outcome} Verification did not confirm the repair.`;
    } else if (repaired) {
      verified = null;
      outcome = `${outcome} The budget was used, so the repair was not verified.`;
    }
  } else if (repairable.length && !args.app.autoRepair) {
    outcome = 'Auto-repair is off, so the findings were left as they are.';
  }

  const judged = resolveQualityState({
    jobStatus: 'succeeded',
    reviewEnabled: true,
    compliant: review.compliant && repairable.length === 0,
    blockingFindings: verified === true ? 0 : repairable.length,
    repairAttempted: repairable.length > 0,
    repairApplied: repaired,
    repairFailed,
    verified,
    coverageComplete: coverage.complete,
    graphicCount: plan.graphics.length,
  });
  const quality: JobQualityDto = {
    state: judged.state,
    label: judged.label,
    summary: review.summary,
    findings: review.findings.slice(0, 12).map((finding) => ({
      severity: finding.severity,
      description: finding.description,
      timestampSec: finding.timestampSec,
      targetId: finding.targetId || finding.sceneId,
      repairable: finding.repairable,
    })),
    coverage: { graphics: coverage.graphics, reviewed: coverage.reviewed, complete: coverage.complete, note: coverage.note },
    repair: { attempted: repairable.length > 0, applied: repaired, outcome },
  };
  let recompiled = false;
  if (repaired) {
    const compiled = compileStudioTimeline({
      plan,
      settings: args.settings,
      audience: args.brief.audience,
      sceneDurations: args.sceneDurations,
      words: args.words,
    });
    await writeFile(path.join(args.dir, 'timeline.json'), JSON.stringify(compiled.timeline, null, 2));
    await writeFile(path.join(args.dir, 'studio-plan.json'), JSON.stringify(plan, null, 2));
    recompiled = true;
  }
  await writeFile(path.join(args.dir, 'review.json'), JSON.stringify({ quality, findings: review.findings }, null, 2));
  return { quality, plan, recompiled, framesSent: images.length ? samples.length : 0 };
}

async function requestRepair(args: ReviewArgs, plan: StudioPlan, findings: ReviewFinding[]): Promise<{ ok: true; plan: StudioPlan; outcome: string } | { ok: false; outcome: string }> {
  const wrapped = asEditPlan(plan, args.timeline.durationInFrames / args.timeline.fps);
  const context = repairContext(wrapped, findings, {
    language: plan.language,
    durationSec: args.timeline.durationInFrames / args.timeline.fps,
    model: 'narration',
    words: args.words.map((word, index) => ({ i: index, text: word.text, start: word.start, end: word.end, confidence: null })),
    segments: [],
    correctedFromScript: false,
  });
  const template = readFileSync(path.join(args.promptsDir, 'repair-patch.md'), 'utf8');
  const prompt = template
    .replace('{{BUDGET}}', intelligenceBudget(args.brief.intelligence).guidance)
    .replace('{{SAFE_AREA}}', 'Keep graphic text out of the bottom 18% of the frame. Captions use that band.')
    .replace('{{FINDINGS}}', findings.map((finding) => `- [${finding.severity}] ${finding.targetId ?? finding.sceneId ?? ''} ${finding.timestampSec ?? '?'}s: ${finding.description} Suggested: ${finding.suggestedCorrection}`).join('\n').slice(0, 4000))
    .replace('{{INDEX}}', context.index.slice(0, 2000))
    .replace('{{SCENES}}', JSON.stringify(context.graphics).slice(0, 9000))
    .replace('{{TRANSCRIPT}}', context.excerpt.slice(0, 2500) || '(none)');
  await args.log(`Requesting a localized repair for ${findings.length} finding${findings.length === 1 ? '' : 's'}.`);
  try {
    const patched = await args.provider.generateStructured({
      schemaName: 'repair-patch',
      prompt,
      schema: RepairPatchWireSchema,
      jsonSchema: toStrictJsonSchema(RepairPatchWireSchema),
      signal: args.signal,
      timeoutMs: args.app.codexTimeoutSec * 1000,
      maxAttempts: 1,
      beforeAttempt: () => reserve(args),
      onAttempt: (obs) => record(args, 'studio_review', obs),
    });
    const normalized = normalizeRepairPatch(patched.data);
    if (!normalized.ok) return { ok: false, outcome: normalized.error };
    if (normalized.patch.operations.every((op) => op.op === 'correctCaption')) {
      return { ok: false, outcome: 'The repair only changed caption words. Narration follows the scene script, so that patch was not applied.' };
    }
    const applied = applyRepairPatch(wrapped, normalized.patch, 12);
    if (!applied.ok) return { ok: false, outcome: applied.error };
    const next = StudioPlanSchema.parse({ ...plan, graphics: applied.plan.graphics });
    const illustrated = next.graphics.filter((graphic) => graphic.elements.some((element) => !['text', 'group'].includes(element.type)));
    if (illustrated.length < 2) return { ok: false, outcome: 'The repair would have removed the illustrated scenes.' };
    return { ok: true, plan: next, outcome: normalized.patch.summary };
  } catch (error) {
    return { ok: false, outcome: error instanceof Error ? error.message : 'Repair failed.' };
  }
}

async function verifyRepair(args: ReviewArgs, plan: StudioPlan, findings: ReviewFinding[]): Promise<{ verified: boolean }> {
  const compiled = compileStudioTimeline({ plan, settings: args.settings, audience: args.brief.audience, sceneDurations: args.sceneDurations, words: args.words });
  const samples = planReviewSamples(compiled.timeline, { maxFrames: 6 }).filter((sample) => sample.phase === 'final');
  const stills: string[] = [];
  for (let index = 0; index < samples.length; index++) {
    const file = path.join(args.dir, `verify-${String(index + 1).padStart(2, '0')}.png`);
    await renderTimelineStill({ serveUrl: args.serveUrl, timeline: compiled.timeline, frame: samples[index]!.frame, output: file, scale: 0.5 });
    stills.push(file);
  }
  let images: string[] = [];
  if (args.app.sharePreviewFrames && stills.length) {
    const sheet = path.join(args.dir, 'verify-sheet.jpg');
    await tileImages(args.tools, stills, sheet, Math.min(3, stills.length), args.signal);
    images = [sheet];
  }
  const template = readFileSync(path.join(args.promptsDir, 'repair-verify.md'), 'utf8');
  const prompt = template
    .replace('{{LIMITS}}', 'These are still frames of the repaired scenes.')
    .replace('{{FINDINGS}}', findings.map((finding) => `- [${finding.severity}] ${finding.sceneId ?? ''} ${finding.description}`).join('\n').slice(0, 3000))
    .replace('{{SCENES}}', JSON.stringify(plan.graphics.map((graphic) => ({ id: graphic.id, label: graphic.label ?? null }))).slice(0, 4000))
    .replace('{{ISSUES}}', '(none)')
    .replace('{{TRANSCRIPT}}', args.words.slice(0, 120).map((word) => word.text).join(' ').slice(0, 2000))
    .replace('{{FRAMES}}', images.length ? 'A contact sheet of the repaired scenes is attached.' : 'No frames attached.');
  await args.log('Verifying the repaired scenes.');
  const verdict = await args.provider.generateStructured({
    schemaName: 'repair-verify',
    prompt,
    images: images.length ? images : undefined,
    schema: RepairVerificationSchema,
    jsonSchema: toStrictJsonSchema(RepairVerificationSchema),
    signal: args.signal,
    timeoutMs: args.app.codexTimeoutSec * 1000,
    maxAttempts: 1,
    beforeAttempt: () => reserve(args),
    onAttempt: (obs) => record(args, 'studio_review', obs),
  });
  const introduced = verdict.data.findings.filter((finding) => finding.introduced);
  return { verified: verdict.data.resolved && introduced.length === 0 };
}

function asEditPlan(plan: StudioPlan, durationSec: number): AiEditPlan {
  const enabled = new Set(plan.operations);
  const operations = Object.fromEntries(OPERATION_IDS.filter((id) => id !== 'transcription').map((id) => [id, enabled.has(id)])) as AiEditPlan['operations'];
  return AiEditPlanSchema.parse({
    title: plan.title.slice(0, 120),
    language: plan.language,
    summary: (plan.interpretation || plan.title).slice(0, 1000),
    operations,
    segments: [{ start: 0, end: Math.max(1, durationSec), purpose: 'content', speed: 1 }],
    layout: 'single',
    graphics: plan.graphics,
    corrections: [],
    reframeFocus: { x: 0.5, y: 0.5 },
    overlays: [],
    zooms: [],
    transition: { style: 'fade', fadeInOut: true },
    soundEffects: plan.soundEffects.map((effect) => ({ at: effect.at, kind: effect.kind })),
    progressBar: false,
    highlightWords: [],
    musicMood: enabled.has('music') ? 'calm' : 'none',
    colorGrade: 'none',
    notes: plan.direction.slice(0, 2000),
  });
}

async function reserve(args: ReviewArgs) {
  await args.usage.guardQuota();
  args.calls.n = claimAiCall(args.calls.n, args.cap);
}

function record(args: ReviewArgs, stage: 'studio_review', obs: AttemptObservation) {
  return args.usage.record({
    ...obs,
    projectId: args.projectId,
    versionId: args.versionId,
    jobId: args.jobId,
    stage,
    provider: args.provider.id,
    model: args.app.codexModel,
    reasoningEffort: args.app.codexReasoningEffort,
  });
}
