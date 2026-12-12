import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AI_TOKEN_LIMITS,
  AiEditPlanSchema,
  OPERATION_IDS,
  QualityReviewSchema,
  RepairPatchWireSchema,
  RepairVerificationSchema,
  STYLE_PRESETS,
  StudioPlanSchema,
  clampQualityReview,
  describeSafeAreas,
  safeAreas,
  intelligenceBudget,
  type AiEditPlan,
  type AppSettings,
  type DeterministicIssue,
  type GenerationSettings,
  type JobQualityDto,
  type QualityReview,
  type ReviewFinding,
  type StudioBrief,
  type StudioPlan,
  type StudioReviewMode,
  type Timeline,
} from '@vf/contracts';
import { toStrictJsonSchema, type AiProvider, type AttemptObservation, type StructuredResult } from '@vf/ai-provider';
import { tileImages, type MediaTools } from '@vf/media-processing';
import {
  REPAIR_DIGEST_LEGEND,
  applyRepairPatch,
  compileStudioTimeline,
  findingGraphicIds,
  fitGraphicsToSafeArea,
  formatDeterministicIssues,
  groupReviewImages,
  isTimingFinding,
  normalizeRepairPatch,
  planRiskSamples,
  qualityLabel,
  repairDigest,
  repairIndex,
  resolveQualityState,
  restrictRepairPatch,
  suppressedByFit,
  reviewCoverage,
  reviewStillScale,
  renderTimelineStill,
  sanitizeUntrusted,
  studioDeterministicIssues,
  type GraphicWindow,
  type ReviewSample,
  type SceneWindow,
} from '@vf/video-engine';
import { claimAiCall } from './ai-session';
import type { UsageService } from '../usage/usage.service';

/** Largest prompt text a review, repair or verify call may send, before images. */
const PROMPT_CHAR_LIMIT = 60_000;
/** Character budget of the scene digest in a repair prompt. */
const DIGEST_CHARS = 12_000;

type StillRenderer = (opts: { serveUrl: string; timeline: Timeline; frame: number; output: string; scale?: number }) => Promise<void>;
type Tiler = (tools: MediaTools, images: string[], output: string, columns: number, signal?: AbortSignal) => Promise<void>;

export interface ReviewArgs {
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
  usage: Pick<UsageService, 'guardQuota' | 'record'> & Partial<Pick<UsageService, 'guardJobTokens'>>;
  projectId: string;
  versionId: string;
  jobId: string;
  log: (message: string) => Promise<void>;
  /** `ai` (default) may call the model. `deterministic` and `none` never do. */
  mode?: StudioReviewMode;
  /**
   * Issues found without a model, for example by a compose-time preflight. They are merged with the
   * built-in geometry checks, listed in the reviewer's ISSUES block, and choose extra review frames.
   */
  issues?: DeterministicIssue[];
  /** True when compose ran the collision preflight, so the legacy per-label fitter must not run. */
  preflighted?: boolean;
  /** Review frames, up to 12. They are split over 2–3 images, so the call count does not grow. */
  maxFrames?: number;
  /** Input-token ceilings. Defaults to `AI_TOKEN_LIMITS`. */
  tokenLimits?: { perCallInput: number; perJobInput: number };
  /** Test seams for rendering. Production uses Remotion and ffmpeg. */
  renderStill?: StillRenderer;
  tile?: Tiler;
}

export interface StudioReviewResult {
  quality: JobQualityDto;
  plan: StudioPlan;
  recompiled: boolean;
  framesSent: number;
}

/** Per-finding outcome stored in review.json. */
export interface FindingResult {
  id: string;
  status: 'resolved' | 'unresolved' | 'unclear' | 'suppressed' | 'not_repairable' | 'not_sent' | 'open';
  note: string;
}

/**
 * Reviews rendered scenes and applies at most one localized repair.
 * A repair that its verification does not confirm is rolled back before the render.
 */
export async function reviewStudioPicture(args: ReviewArgs): Promise<StudioReviewResult> {
  const mode = args.mode ?? 'ai';
  const profile = intelligenceBudget(args.brief.intelligence);
  const skipped = async (summary: string): Promise<StudioReviewResult> => {
    const quality: JobQualityDto = { state: 'unavailable', label: qualityLabel('unavailable'), summary, findings: [], coverage: null, repair: null };
    await mkdir(args.dir, { recursive: true });
    await writeFile(path.join(args.dir, 'review.json'), JSON.stringify({ quality, mode }, null, 2));
    return { quality, plan: args.plan, recompiled: false, framesSent: 0 };
  };
  if (mode === 'none') return skipped('Rendered again without a review. No AI model was called.');
  const issues = mergeIssues(args.issues ?? [], studioDeterministicIssues(args.timeline));
  if (mode === 'deterministic') return deterministicReview(args, issues);
  if (args.brief.planning !== 'provider') {
    return skipped('Offline planning does not ask a model to review the picture.');
  }
  if (!args.app.qualityReview || !profile.review) {
    return skipped(profile.review ? 'AI review is turned off in Settings.' : `${profile.label} does not spend a call on review.`);
  }
  await mkdir(args.dir, { recursive: true });
  const samples = planRiskSamples(args.timeline, { maxFrames: args.maxFrames ?? 12, issues });
  const coverageOf = (sent: number) => reviewCoverage(args.timeline.graphics, samples, { generated: samples.length, sent });
  if (args.calls.n >= args.cap) {
    const coverage = coverageOf(0);
    const quality: JobQualityDto = {
      state: 'unverified',
      label: qualityLabel('unverified'),
      summary: 'The invocation budget was already used, so the rendered scenes were not reviewed.',
      findings: issueFindings(issues),
      coverage: { graphics: coverage.graphics, reviewed: 0, complete: false, note: coverage.note },
      repair: null,
    };
    await writeFile(path.join(args.dir, 'review.json'), JSON.stringify({ quality, issues }, null, 2));
    return { quality, plan: args.plan, recompiled: false, framesSent: 0 };
  }

  const images = args.app.sharePreviewFrames ? await renderSheets(args, args.timeline, samples, 'frame', 3) : [];
  const coverage = coverageOf(images.length ? samples.length : 0);
  const windows = timelineWindows(args.timeline);
  const legend = samples
    .map((sample, index) => `${index + 1}. ${(sample.frame / args.timeline.fps).toFixed(1)}s ${sample.graphicId ?? 'picture'} ${sample.phase}${sample.reason ? ` (${sample.reason})` : ''}`)
    .join('\n');
  const sheetNote = images.length > 1 ? `${images.length} images are attached, in order. Each holds up to 4 frames, left to right, top to bottom.` : 'One image is attached. Frames run left to right, top to bottom.';
  const prompt = fill(readFileSync(path.join(args.promptsDir, 'quality-review.md'), 'utf8'), {
    INSTRUCTIONS: sanitizeUntrusted((args.brief.instructions || '(none)').slice(0, 4000)),
    PLAN: sanitizeUntrusted(
      JSON.stringify({
        // Bounded by field, never by cutting the JSON: the schema caps these at 160 / 2000 / 2000 characters.
        title: args.plan.title,
        interpretation: args.plan.interpretation.slice(0, 2000),
        direction: args.plan.direction.slice(0, 2000),
        graphics: args.plan.graphics.map((graphic) => {
          const w = windows.find((item) => item.id === graphic.id);
          return { id: graphic.id, label: graphic.label ?? null, start: round1(w?.startSec ?? graphic.start), end: round1(w?.endSec ?? graphic.end) };
        }),
      }),
    ),
    ISSUES: sanitizeUntrusted(formatDeterministicIssues(issues)),
    TRANSCRIPT: sanitizeUntrusted(args.words.map((word, index) => `[${index}@${word.start.toFixed(1)}]${word.text}`).join(' ').slice(0, 4000)),
    FRAMES: images.length ? `${sheetNote}\n${sanitizeUntrusted(legend)}\n${sanitizeUntrusted(coverage.note)}` : 'No frames attached. Say that the picture was not verified.',
    LIMITS: 'These are still frames of generated scenes. There is no source footage. They do not prove animation smoothness or audio synchronization. Scene times are the real timeline windows. Scene timing follows the narration and cannot be repaired here.',
  });
  if (prompt.length > PROMPT_CHAR_LIMIT) return skipped('The review prompt was too large to send, so no call was made.');

  await args.log(`Reviewing ${samples.length} rendered frame${samples.length === 1 ? '' : 's'} in ${images.length} image${images.length === 1 ? '' : 's'} with ${args.provider.label}.`);
  let reviewed: StructuredResult<QualityReview>;
  try {
    reviewed = await args.provider.generateStructured({
      schemaName: 'quality-review',
      prompt,
      images: images.length ? images : undefined,
      schema: QualityReviewSchema,
      jsonSchema: toStrictJsonSchema(QualityReviewSchema),
      signal: args.signal,
      timeoutMs: args.app.codexTimeoutSec * 1000,
      maxAttempts: 1,
      maxInputTokens: limits(args).perCallInput,
      beforeAttempt: () => reserve(args),
      onAttempt: (obs) => record(args, obs),
      onLog: (_level, message) => void args.log(message),
    });
  } catch (error) {
    // The review is optional. A refused or failed call (budget, tool use, provider error) must not
    // throw away a finished render: the original plan ships, labelled as not reviewed.
    if (args.signal.aborted) throw error;
    const reason = error instanceof Error ? error.message.split('\n')[0]! : 'the review call failed';
    await args.log(`The picture review did not complete: ${reason}`);
    return skipped(`The picture was not reviewed: ${reason}`.slice(0, 1600));
  }
  const review = clampQualityReview(reviewed.data);
  const findings = review.findings.map((finding, index) => ({ ...finding, id: `f${index + 1}` }));
  const results = new Map<string, FindingResult>(findings.map((f) => [f.id, { id: f.id, status: 'open', note: '' }]));
  // Scene windows follow the narration. A timing patch would be a silent no-op, so these are reported, not repaired.
  for (const finding of findings) {
    if (finding.repairable && isTimingFinding(finding)) {
      finding.repairable = false;
      results.set(finding.id, { id: finding.id, status: 'not_repairable', note: 'Scene timing follows the narration, so a plan repair cannot change it.' });
    }
  }
  const repairable = findings.filter((finding) => finding.repairable && (finding.severity === 'error' || finding.severity === 'warning'));
  const original = args.plan;
  let plan = args.plan;
  let fitPlan: StudioPlan | null = null;
  let aiRepaired = false;
  let repairFailed = false;
  let rolledBack = false;
  let outcome = repairable.length ? 'not applied' : 'not needed';
  let verified: boolean | null = null;
  let summary = review.summary;
  let blocking = repairable.length;

  if (repairable.length && args.app.autoRepair && profile.repair && args.app.maxRepairPasses > 0) {
    const frame = { width: args.timeline.width, height: args.timeline.height };
    // Studio captions have a plate and follow the video's style; enabled already honors the captions switch.
    // Compose already ran the collision preflight (caption anchors, cluster moves, scaling). The old per-label
    // fitter would move labels away from their targets, so it only runs when compose skipped the preflight.
    const fitted = args.preflighted
      ? { graphics: plan.graphics, moved: [] as string[], unresolved: [] as string[] }
      : fitGraphicsToSafeArea(plan.graphics, { ...frame, captions: args.timeline.captions.enabled, style: args.settings.style, plate: true });
    if (fitted.moved.length) {
      fitPlan = StudioPlanSchema.parse({ ...plan, graphics: fitted.graphics });
      plan = fitPlan;
      outcome = `Moved ${fitted.moved.length} label${fitted.moved.length === 1 ? '' : 's'} out of the caption band without another model call.`;
      await args.log(outcome);
    }
    const suppressed = suppressedByFit(repairable, fitted.moved, fitPlan?.graphics ?? [], windows, frame);
    for (const id of suppressed) results.set(id, { id, status: 'suppressed', note: 'The label was moved out of the caption band and the geometry check passed.' });
    const pending = repairable.filter((finding) => !suppressed.has(finding.id));
    blocking = pending.length;
    if (pending.length && args.calls.n < args.cap) {
      const patched = await requestRepair(args, plan, pending, windows);
      for (const id of patched.notSent) results.set(id, { id, status: 'not_sent', note: 'The scene was too large for the repair prompt.' });
      if (patched.ok) {
        const checked = geometryRegression(args, plan, patched.plan);
        if (checked) {
          outcome = `${fitPlan ? `${outcome} ` : ''}The model's repair was not applied: ${checked}`;
          repairFailed = !fitPlan;
          await args.log(outcome);
        } else {
          plan = patched.plan;
          aiRepaired = true;
          outcome = fitPlan ? `${outcome} ${patched.outcome}` : patched.outcome;
          const sent = pending.filter((finding) => !patched.notSent.includes(finding.id));
          if (args.calls.n < args.cap) {
            try {
              const checkedRepair = await verifyRepair(args, original, plan, sent, windows);
              verified = checkedRepair.verified;
              for (const result of checkedRepair.results) results.set(result.id, result);
              if (checkedRepair.verified) {
                summary = checkedRepair.summary || summary;
                blocking = pending.length - sent.length;
              } else {
                rolledBack = true;
                plan = fitPlan ?? original;
                aiRepaired = false;
                outcome = `${outcome} Verification did not confirm it${checkedRepair.introduced ? ' and found a new problem' : ''}, so the ${fitPlan ? 'label moves alone were kept' : 'original scenes were kept'}.`;
                await args.log(outcome);
              }
            } catch (error) {
              verified = null;
              outcome = `${outcome} The repair could not be verified: ${error instanceof Error ? error.message : 'verification failed'}.`;
              await args.log(outcome);
            }
          } else {
            verified = null;
            outcome = `${outcome} The budget was used, so the repair was not verified.`;
          }
        }
      } else {
        repairFailed = !fitPlan;
        outcome = fitPlan ? `${outcome} ${patched.outcome}` : patched.outcome;
        await args.log(`Localized repair was not applied: ${patched.outcome}`);
      }
    } else if (pending.length) {
      repairFailed = !fitPlan;
      outcome = `${fitPlan ? `${outcome} ` : ''}The AI call budget was already used, so no repair call was made.`;
    }
  } else if (repairable.length && !args.app.autoRepair) {
    outcome = 'Auto-repair is off, so the findings were left as they are.';
  }

  const repairedAtAll = plan !== original;
  // A fit-only repair is checked by geometry, not by a model: every finding it handled was re-measured.
  const effectiveVerified = aiRepaired ? verified : fitPlan && !rolledBack && blocking === 0 ? true : verified;
  // Errors that no repair may touch (for example timing) keep the result honest.
  const unrepairableErrors = findings.filter((finding) => !finding.repairable && finding.severity === 'error').length;
  const judged = resolveQualityState({
    jobStatus: 'succeeded',
    reviewEnabled: true,
    compliant: repairable.length ? undefined : review.compliant,
    blockingFindings: (effectiveVerified === true ? blocking : repairable.length) + unrepairableErrors,
    repairAttempted: repairable.length > 0,
    repairApplied: repairedAtAll,
    repairFailed,
    verified: effectiveVerified,
    coverageComplete: coverage.complete,
    graphicCount: plan.graphics.length,
    rolledBack,
  });
  const quality: JobQualityDto = {
    state: judged.state,
    label: judged.label,
    summary: rolledBack ? `${review.summary} The repair was rolled back.`.slice(0, 1600) : summary,
    findings: findings.slice(0, 12).map((finding) => ({
      severity: finding.severity,
      description: finding.description,
      timestampSec: finding.timestampSec,
      targetId: finding.targetId || finding.sceneId,
      repairable: finding.repairable,
    })),
    coverage: { graphics: coverage.graphics, reviewed: coverage.reviewed, complete: coverage.complete, note: coverage.note },
    repair: { attempted: repairable.length > 0, applied: repairedAtAll, outcome },
  };
  let recompiled = false;
  if (repairedAtAll) {
    const compiled = compileStudioTimeline({ plan, settings: args.settings, audience: args.brief.audience, sceneDurations: args.sceneDurations, words: args.words });
    await writeFile(path.join(args.dir, 'timeline.json'), JSON.stringify(compiled.timeline, null, 2));
    await writeFile(path.join(args.dir, 'studio-plan.json'), JSON.stringify(plan, null, 2));
    recompiled = true;
  }
  await writeFile(
    path.join(args.dir, 'review.json'),
    JSON.stringify({ quality, findings, results: [...results.values()], issues, samples, rolledBack, mode }, null, 2),
  );
  return { quality, plan, recompiled, framesSent: images.length ? samples.length : 0 };
}

/** Geometry fixes and checks only. Never calls a model. */
async function deterministicReview(args: ReviewArgs, issues: DeterministicIssue[]): Promise<StudioReviewResult> {
  await mkdir(args.dir, { recursive: true });
  let plan = args.plan;
  let outcome = 'No geometry change was needed.';
  let remaining = issues;
  if (args.timeline.captions.enabled && !args.preflighted) {
    const fitted = fitGraphicsToSafeArea(plan.graphics, { width: args.timeline.width, height: args.timeline.height, captions: true, style: args.settings.style, plate: true });
    if (fitted.moved.length) {
      plan = StudioPlanSchema.parse({ ...plan, graphics: fitted.graphics });
      outcome = `Moved ${fitted.moved.length} label${fitted.moved.length === 1 ? '' : 's'} out of the caption band on this computer.`;
      await args.log(outcome);
    }
  }
  let recompiled = false;
  if (plan !== args.plan) {
    const compiled = compileStudioTimeline({ plan, settings: args.settings, audience: args.brief.audience, sceneDurations: args.sceneDurations, words: args.words });
    remaining = mergeIssues((args.issues ?? []).filter((issue) => issue.code !== 'CAPTION_BAND'), studioDeterministicIssues(compiled.timeline));
    await writeFile(path.join(args.dir, 'timeline.json'), JSON.stringify(compiled.timeline, null, 2));
    await writeFile(path.join(args.dir, 'studio-plan.json'), JSON.stringify(plan, null, 2));
    recompiled = true;
  }
  const open = remaining.filter((issue) => issue.severity !== 'info');
  const state = open.length ? 'unresolved' : 'unavailable';
  const quality: JobQualityDto = {
    state,
    label: qualityLabel(state),
    summary: `Checked geometry on this computer. No AI model was called. ${open.length ? `${open.length} issue${open.length === 1 ? '' : 's'} remain.` : 'No geometry issue was found.'}`,
    findings: issueFindings(remaining),
    coverage: null,
    repair: plan !== args.plan ? { attempted: true, applied: true, outcome } : null,
  };
  await writeFile(path.join(args.dir, 'review.json'), JSON.stringify({ quality, issues: remaining, mode: 'deterministic' }, null, 2));
  return { quality, plan, recompiled, framesSent: 0 };
}

const frameOf = (timeline: Pick<Timeline, 'width' | 'height'>) => ({ width: timeline.width, height: timeline.height });

/** Returns a reason when the patched plan has more geometry errors than before in any scene. */
function geometryRegression(args: ReviewArgs, before: StudioPlan, after: StudioPlan): string | null {
  const compile = (plan: StudioPlan) => compileStudioTimeline({ plan, settings: args.settings, audience: args.brief.audience, sceneDurations: args.sceneDurations, words: args.words }).timeline;
  let next: Timeline;
  try {
    next = compile(after);
  } catch (error) {
    return error instanceof Error ? error.message : 'The repaired plan did not compile.';
  }
  const count = (issues: DeterministicIssue[]) => {
    const map = new Map<string, number>();
    for (const issue of issues) if (issue.severity === 'error') map.set(issue.graphicId ?? '', (map.get(issue.graphicId ?? '') ?? 0) + 1);
    return map;
  };
  const was = count(studioDeterministicIssues(compile(before)));
  const now = count(studioDeterministicIssues(next));
  const worse = [...now.entries()].filter(([id, n]) => n > (was.get(id) ?? 0)).map(([id]) => id);
  return worse.length ? `it added geometry errors in ${worse.join(', ')}.` : null;
}

async function requestRepair(
  args: ReviewArgs,
  plan: StudioPlan,
  findings: (ReviewFinding & { id: string })[],
  windows: GraphicWindow[],
): Promise<({ ok: true; plan: StudioPlan; outcome: string } | { ok: false; outcome: string }) & { notSent: string[] }> {
  const digest = repairDigest(plan.graphics, findings, { budgetChars: DIGEST_CHARS, windows });
  const notSent = findings
    .filter((finding) => {
      const ids = findingGraphicIds(plan.graphics, finding, windows);
      return ids.length > 0 && !ids.some((id) => digest.graphicIds.includes(id));
    })
    .map((finding) => finding.id);
  const sent = findings.filter((finding) => !notSent.includes(finding.id));
  if (!sent.length) return { ok: false, outcome: 'The affected scenes were too large to send, so no repair call was made.', notSent };
  const durationSec = args.timeline.durationInFrames / args.timeline.fps;
  const wrapped = asEditPlan(plan, durationSec);
  const captions = args.timeline.captions.enabled;
  const times = sent.map((finding) => finding.timestampSec).filter((t): t is number => t !== null);
  const excerpt = args.words
    .map((word, index) => ({ ...word, index }))
    .filter((word) => sent.some((finding) => finding.wordIndex !== null && Math.abs(word.index - finding.wordIndex) <= 6) || times.some((t) => word.start >= t - 4 && word.end <= t + 6))
    .map((word) => `[${word.index}@${word.start.toFixed(1)}]${word.text}`)
    .join(' ');
  const prompt = fill(readFileSync(path.join(args.promptsDir, 'repair-patch.md'), 'utf8'), {
    BUDGET: intelligenceBudget(args.brief.intelligence).guidance,
    SAFE_AREA: `${describeSafeAreas(safeAreas(frameOf(args.timeline), { captions: captions ? { preset: STYLE_PRESETS[args.settings.style], plate: true } : null }), frameOf(args.timeline))} Coordinates are fractions of the frame. Scene timing follows the narration, so do not use adjustTiming. Do not use correctCaption: captions follow the scene script.`,
    FINDINGS: sanitizeUntrusted(
      sent
        .map((finding) => `- ${finding.id} [${finding.severity}] ${finding.targetId ?? finding.sceneId ?? ''}${finding.elementId ? `/${finding.elementId}` : ''} ${finding.timestampSec ?? '?'}s: ${finding.description} Suggested: ${finding.suggestedCorrection}`)
        .join('\n')
        .slice(0, 4000),
    ),
    INDEX: sanitizeUntrusted(repairIndex(plan.graphics, windows).slice(0, 2000)),
    SCENES: `${REPAIR_DIGEST_LEGEND}\n${sanitizeUntrusted(digest.json)}`,
    TRANSCRIPT: sanitizeUntrusted(excerpt.slice(0, 2500)) || '(none)',
  });
  if (prompt.length > PROMPT_CHAR_LIMIT) return { ok: false, outcome: 'The repair prompt was too large to send, so no call was made.', notSent };
  await args.log(`Requesting a localized repair for ${sent.length} finding${sent.length === 1 ? '' : 's'} in ${digest.graphicIds.length} scene${digest.graphicIds.length === 1 ? '' : 's'} (${digest.chars} characters of scene data).`);
  try {
    const patched = await args.provider.generateStructured({
      schemaName: 'repair-patch',
      prompt,
      schema: RepairPatchWireSchema,
      jsonSchema: toStrictJsonSchema(RepairPatchWireSchema),
      signal: args.signal,
      timeoutMs: args.app.codexTimeoutSec * 1000,
      maxAttempts: 1,
      maxInputTokens: limits(args).perCallInput,
      beforeAttempt: () => reserve(args),
      onAttempt: (obs) => record(args, obs),
      onLog: (_level, message) => void args.log(message),
    });
    const normalized = normalizeRepairPatch(patched.data);
    if (!normalized.ok) return { ok: false, outcome: normalized.error, notSent };
    const replaceable = new Set(digest.graphicIds.filter((id) => !digest.partial.includes(id)));
    const restricted = restrictRepairPatch(normalized.patch, { allowTiming: false, replaceable, allowCaptionCorrections: false });
    for (const reason of restricted.dropped) await args.log(`Skipped a repair operation: ${reason}.`);
    if (!restricted.patch) return { ok: false, outcome: `The repair had no operation this video can apply (${restricted.dropped.join('; ')}).`, notSent };
    const applied = applyRepairPatch(wrapped, restricted.patch, 12);
    if (!applied.ok) return { ok: false, outcome: applied.error, notSent };
    const next = StudioPlanSchema.parse({ ...plan, graphics: applied.plan.graphics });
    const illustrated = next.graphics.filter((graphic) => graphic.elements.some((element) => !['text', 'group'].includes(element.type)));
    if (illustrated.length < 2) return { ok: false, outcome: 'The repair would have removed the illustrated scenes.', notSent };
    return { ok: true, plan: next, outcome: restricted.patch.summary, notSent };
  } catch (error) {
    return { ok: false, outcome: error instanceof Error ? error.message : 'Repair failed.', notSent };
  }
}

/** Frames for each finding at its own moment, mapped onto the repaired windows, plus one frame per changed scene. */
export function verificationSamples(
  before: Timeline,
  after: Timeline,
  findings: (ReviewFinding & { id: string })[],
  changed: string[],
  maxFrames = 8,
): (ReviewSample & { findingId: string | null })[] {
  const out: (ReviewSample & { findingId: string | null })[] = [];
  const push = (sample: ReviewSample & { findingId: string | null }) => {
    if (out.length >= maxFrames) return;
    const frame = Math.max(0, Math.min(after.durationInFrames - 1, sample.frame));
    if (out.some((item) => Math.abs(item.frame - frame) <= 2)) return;
    out.push({ ...sample, frame });
  };
  for (const finding of findings) {
    const id = finding.targetId || finding.sceneId;
    let old = before.graphics.find((g) => g.id === id || g.label === id);
    if (!old && finding.timestampSec !== null) {
      const at = finding.timestampSec * before.fps;
      old = before.graphics.find((g) => at >= g.fromFrame && at < g.fromFrame + g.durationInFrames);
    }
    const next = old ? after.graphics.find((g) => g.id === old!.id) : undefined;
    if (!old || !next) {
      if (finding.timestampSec !== null) push({ frame: Math.round(finding.timestampSec * after.fps), graphicId: null, phase: 'event', label: finding.id, findingId: finding.id });
      continue;
    }
    const frac = finding.timestampSec === null ? 0.92 : Math.min(1, Math.max(0, (finding.timestampSec * before.fps - old.fromFrame) / Math.max(1, old.durationInFrames - 1)));
    push({ frame: next.fromFrame + Math.round(frac * Math.max(0, next.durationInFrames - 1)), graphicId: next.id, phase: 'event', label: `${next.id} ${finding.id}`, findingId: finding.id });
  }
  for (const id of changed) {
    const g = after.graphics.find((item) => item.id === id);
    if (g) push({ frame: g.fromFrame + Math.round(0.5 * Math.max(0, g.durationInFrames - 1)), graphicId: g.id, phase: 'mid', label: `${g.id} changed`, findingId: null });
  }
  return out.sort((a, b) => a.frame - b.frame);
}

async function verifyRepair(
  args: ReviewArgs,
  before: StudioPlan,
  plan: StudioPlan,
  findings: (ReviewFinding & { id: string })[],
  windows: GraphicWindow[],
): Promise<{ verified: boolean; introduced: boolean; summary: string; results: FindingResult[] }> {
  const compiled = compileStudioTimeline({ plan, settings: args.settings, audience: args.brief.audience, sceneDurations: args.sceneDurations, words: args.words });
  const changed = plan.graphics.filter((g) => JSON.stringify(g) !== JSON.stringify(before.graphics.find((x) => x.id === g.id) ?? null)).map((g) => g.id);
  const samples = verificationSamples(args.timeline, compiled.timeline, findings, changed);
  const images = args.app.sharePreviewFrames ? await renderSheets(args, compiled.timeline, samples, 'verify', 2) : [];
  const after = studioDeterministicIssues(compiled.timeline).filter((issue) => issue.graphicId && changed.includes(issue.graphicId));
  const legend = samples.map((sample, index) => `${index + 1}. ${(sample.frame / compiled.timeline.fps).toFixed(1)}s ${sample.graphicId ?? 'picture'}${sample.findingId ? ` checks ${sample.findingId}` : ' (changed scene)'}`).join('\n');
  const newWindows = timelineWindows(compiled.timeline);
  const prompt = fill(readFileSync(path.join(args.promptsDir, 'repair-verify.md'), 'utf8'), {
    LIMITS: 'These are still frames of the repaired scenes, taken at the moments the findings describe, mapped onto the repaired timing.',
    FINDINGS: sanitizeUntrusted(
      findings
        .map((finding) => `- ${finding.id} [${finding.severity}] ${finding.targetId ?? finding.sceneId ?? ''}${finding.elementId ? `/${finding.elementId}` : ''} ${finding.timestampSec ?? '?'}s: ${finding.description}`)
        .join('\n')
        .slice(0, 3000),
    ),
    SCENES: sanitizeUntrusted(
      JSON.stringify(
        changed.map((id) => {
          const g = plan.graphics.find((item) => item.id === id);
          const w = newWindows.find((item) => item.id === id) ?? windows.find((item) => item.id === id);
          return { id, label: g?.label ?? null, start: round1(w?.startSec ?? 0), end: round1(w?.endSec ?? 0) };
        }),
      ),
    ),
    ISSUES: sanitizeUntrusted(formatDeterministicIssues(after)),
    TRANSCRIPT: sanitizeUntrusted(args.words.slice(0, 120).map((word) => word.text).join(' ').slice(0, 2000)),
    FRAMES: images.length ? `${images.length} image${images.length === 1 ? ' is' : 's are'} attached. Frames, in order:\n${sanitizeUntrusted(legend)}` : 'No frames attached.',
  });
  await args.log(`Verifying ${findings.length} finding${findings.length === 1 ? '' : 's'} on ${samples.length} repaired frame${samples.length === 1 ? '' : 's'}.`);
  const verdict = await args.provider.generateStructured({
    schemaName: 'repair-verify',
    prompt,
    images: images.length ? images : undefined,
    schema: RepairVerificationSchema,
    jsonSchema: toStrictJsonSchema(RepairVerificationSchema),
    signal: args.signal,
    timeoutMs: args.app.codexTimeoutSec * 1000,
    maxAttempts: 1,
    maxInputTokens: limits(args).perCallInput,
    beforeAttempt: () => reserve(args),
    onAttempt: (obs) => record(args, obs),
    onLog: (_level, message) => void args.log(message),
  });
  const introduced = verdict.data.findings.some((finding) => finding.introduced && finding.severity !== 'info');
  const checks = new Map((verdict.data.checks ?? []).map((check) => [check.findingId, check]));
  const results: FindingResult[] = findings.map((finding) => {
    const check = checks.get(finding.id);
    if (check) return { id: finding.id, status: check.status, note: check.note.slice(0, 300) };
    // Older answers carry one verdict. Without a per-finding check, a finding is not proven resolved.
    return { id: finding.id, status: verdict.data.resolved && checks.size === 0 ? 'resolved' : 'unclear', note: '' };
  });
  const geometryErrors = after.some((issue) => issue.severity === 'error');
  const verified = !introduced && !geometryErrors && results.every((result) => result.status === 'resolved');
  return { verified, introduced: introduced || geometryErrors, summary: verdict.data.summary.slice(0, 1600), results };
}

/** Renders frames at a readable size and tiles them into 1–3 images of up to 4 frames. */
async function renderSheets(args: ReviewArgs, timeline: Timeline, samples: ReviewSample[], prefix: string, maxImages: number): Promise<string[]> {
  const render = args.renderStill ?? renderTimelineStill;
  const tile = args.tile ?? tileImages;
  const scale = reviewStillScale(timeline.width, timeline.height);
  const stills: string[] = [];
  for (let index = 0; index < samples.length; index++) {
    const file = path.join(args.dir, `${prefix}-${String(index + 1).padStart(2, '0')}.png`);
    await render({ serveUrl: args.serveUrl, timeline, frame: samples[index]!.frame, output: file, scale });
    stills.push(file);
  }
  const groups = groupReviewImages(stills.length, { perImage: 4, maxImages });
  const sheets: string[] = [];
  for (let index = 0; index < groups.length; index++) {
    const files = groups[index]!.map((k) => stills[k]!);
    const sheet = path.join(args.dir, `${prefix}-sheet-${index + 1}.jpg`);
    await tile(args.tools, files, sheet, Math.min(2, files.length), args.signal);
    sheets.push(sheet);
  }
  return sheets;
}

function timelineWindows(timeline: Timeline): GraphicWindow[] {
  return timeline.graphics.map((g) => ({ id: g.id, startSec: g.fromFrame / timeline.fps, endSec: (g.fromFrame + g.durationInFrames) / timeline.fps }));
}

function mergeIssues(...lists: DeterministicIssue[][]): DeterministicIssue[] {
  const seen = new Set<string>();
  const out: DeterministicIssue[] = [];
  for (const issue of lists.flat()) {
    const key = `${issue.code}:${issue.graphicId}:${issue.elementId ?? ''}:${issue.fromSec.toFixed(1)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out;
}

function issueFindings(issues: DeterministicIssue[]): JobQualityDto['findings'] {
  return issues
    .filter((issue) => issue.severity !== 'info')
    .slice(0, 12)
    .map((issue) => ({ severity: issue.severity, description: issue.message, timestampSec: issue.fromSec, targetId: issue.graphicId, repairable: false }));
}

/** Template fill that never interprets `$` patterns in untrusted values. */
function fill(template: string, values: Record<string, string>): string {
  // One pass: a placeholder inside an untrusted value is never expanded by a later key.
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key: string) => (Object.hasOwn(values, key) ? values[key]! : match));
}

const round1 = (n: number) => Math.round(n * 10) / 10;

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

function limits(args: ReviewArgs) {
  return args.tokenLimits ?? { perCallInput: AI_TOKEN_LIMITS.perCallInput, perJobInput: AI_TOKEN_LIMITS.perJobInput };
}

async function reserve(args: ReviewArgs) {
  await args.usage.guardQuota();
  await args.usage.guardJobTokens?.(args.jobId, limits(args).perJobInput);
  args.calls.n = claimAiCall(args.calls.n, args.cap);
}

function record(args: ReviewArgs, obs: AttemptObservation) {
  return args.usage.record({
    ...obs,
    projectId: args.projectId,
    versionId: args.versionId,
    jobId: args.jobId,
    stage: 'studio_review',
    provider: args.provider.id,
    model: args.app.codexModel,
    reasoningEffort: args.app.codexReasoningEffort,
  });
}
