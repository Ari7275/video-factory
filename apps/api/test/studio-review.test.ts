import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  AppSettingsSchema,
  DEFAULT_GENERATION_SETTINGS,
  StudioBriefSchema,
  StudioPlanSchema,
  type GraphicElement,
  type StudioPlan,
} from '@vf/contracts';
import { AiProviderError, MockProvider } from '@vf/ai-provider';
import { compileStudioTimeline } from '@vf/video-engine';
import { reviewStudioPicture, verificationSamples, type ReviewArgs } from '../src/pipeline/studio-review';
import { STUDIO_STAGE_VERSIONS, readReviewMode } from '../src/pipeline/studio-run';
import { claimAiCall, guardJobTokens, initialCallCount } from '../src/pipeline/ai-session';
import { UsageService } from '../src/usage/usage.service';

const root = mkdtempSync(path.join(tmpdir(), 'vf-studio-review-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const promptsDir = path.resolve(__dirname, '../../../prompts');

function el(patch: Partial<GraphicElement> & { id: string }): GraphicElement {
  return {
    parent: null, type: 'rect', x: 0.2, y: 0.2, w: 0.3, h: 0.2, rotation: 0, opacity: 1, fill: '#336699', stroke: null, strokeWidth: 0,
    radius: 0, text: null, fontSize: 0.04, weight: 600, align: 'center', dir: 'auto', icon: null, path: null, clip: false, values: [], labels: [],
    seed: 0, tracks: [], link: null, ...patch,
  };
}

function plan(): StudioPlan {
  const scene = (id: string, title: string) => ({
    id, title, spokenText: `${title} is explained here.`, purpose: 'explain', visual: 'diagram' as const, subject: null, items: [], assetId: null,
    trimStartSec: 0, durationSec: 6, sourceRefs: [], startWord: null,
  });
  const graphic = (id: string, start: number) => ({
    id, label: id, start, end: start + 6, background: 'solid' as const, color: '#101820',
    elements: [el({ id: 'box' }), el({ id: 'lbl', type: 'text', text: 'Mass', y: 0.5, h: 0.06, fill: '#ffffff' })],
  });
  return StudioPlanSchema.parse({
    version: 1, title: 'Test', language: 'en', operations: ['animations', 'illustrations', 'captions'],
    scenes: [scene('s1', 'Gravity'), scene('s2', 'Orbits')], graphics: [graphic('s1', 0), graphic('s2', 6)],
  });
}

const settings = { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '9:16' as const };

function baseArgs(name: string, provider: MockProvider, patch: Partial<ReviewArgs> = {}): ReviewArgs & { rendered: number[] } {
  const p = plan();
  const timeline = compileStudioTimeline({ plan: p, settings }).timeline;
  const rendered: number[] = [];
  const dir = path.join(root, name);
  return {
    dir, plan: p, timeline, settings, sceneDurations: [], words: [], tools: {} as ReviewArgs['tools'], provider, serveUrl: 'http://bundle', promptsDir,
    brief: StudioBriefSchema.parse({ mode: 'prompt', planning: 'provider', intelligence: 'quality' }),
    app: AppSettingsSchema.parse({ qualityReview: true, autoRepair: true, maxRepairPasses: 1, sharePreviewFrames: true }),
    signal: new AbortController().signal, calls: { n: 0 }, cap: 4,
    usage: { guardQuota: async () => undefined, record: async () => undefined, guardJobTokens: async () => undefined },
    projectId: 'p', versionId: 'v', jobId: 'j', log: async () => undefined,
    renderStill: async (opts) => {
      rendered.push(opts.frame);
      writeFileSync(opts.output, '');
    },
    tile: async (_tools, _images, output) => writeFileSync(output, ''),
    rendered,
    ...patch,
  };
}

const finding = {
  severity: 'error', evidence: 'frame 2', timestampSec: 2, sceneId: 's1', targetKind: 'element', targetId: 's1', elementId: 'box',
  wordIndex: null, description: 'The box is a featureless dark block.', suggestedCorrection: 'Lighten its fill.', repairable: true,
};
const patch = {
  summary: 'Lightened the box.',
  operations: [{ op: 'adjustLayout', graphicId: 's1', graphic: null, elements: null, start: null, end: null, background: null, nudges: [{ elementId: 'box', x: 0.25, y: null, scale: 1.1 }], startWord: null, endWord: null, text: null, confidence: null, reason: null }],
};

function responder(verify: unknown) {
  return (_prompt: string, schemaName: string) => {
    if (schemaName === 'quality-review') return { compliant: false, findings: [finding], factualNotes: [], summary: 'One dark block.' };
    if (schemaName === 'repair-patch') return patch;
    return verify;
  };
}

describe('studio review rollback', () => {
  it('ships the pre-repair plan when verification finds an introduced problem', async () => {
    const provider = new MockProvider(responder({
      resolved: false, summary: 'Worse.', findings: [{ severity: 'error', sceneId: 's1', description: 'black disc', introduced: true }],
      checks: [{ findingId: 'f1', status: 'unresolved', note: 'still dark' }],
    }));
    const args = baseArgs('rollback', provider);
    const result = await reviewStudioPicture(args);
    expect(provider.calls).toHaveLength(3);
    expect(args.calls.n).toBe(3);
    expect(result.plan).toEqual(args.plan);
    expect(result.recompiled).toBe(false);
    expect(result.quality.state).toBe('unresolved');
    expect(result.quality.label).toMatch(/rolled back/);
    expect(result.quality.repair?.applied).toBe(false);
    const saved = JSON.parse(readFileSync(path.join(args.dir, 'review.json'), 'utf8')) as { rolledBack: boolean; results: { id: string; status: string }[] };
    expect(saved.rolledBack).toBe(true);
    expect(saved.results).toEqual([{ id: 'f1', status: 'unresolved', note: 'still dark' }]);
  });

  it('keeps a repair whose findings are each verified, and re-renders the finding moment', async () => {
    const provider = new MockProvider(responder({ resolved: true, summary: 'Fixed.', findings: [], checks: [{ findingId: 'f1', status: 'resolved', note: 'lighter' }] }));
    const args = baseArgs('verified', provider);
    const result = await reviewStudioPicture(args);
    expect(result.recompiled).toBe(true);
    expect(result.plan.graphics[0]!.elements[0]!.x).toBe(0.25);
    expect(result.quality.state).toBe('verified');
    // The verify frame for f1 is at 2s (frame 60) of the repaired timing.
    expect(args.rendered).toContain(60);
    // The repair prompt carried a parseable digest, never truncated JSON.
    const repairPrompt = provider.calls[1]!;
    const scenes = repairPrompt.split('<<<SCENES\n')[1]!.split('\nSCENES>>>')[0]!;
    expect(() => JSON.parse(scenes.split('\n').slice(1).join('\n'))).not.toThrow();
    // Untrusted text is sanitized and the verify prompt names the finding id.
    expect(provider.calls[2]).toContain('f1');
  });

  it('maps each finding moment onto the repaired windows and adds changed scenes', () => {
    const p = plan();
    const before = compileStudioTimeline({ plan: p, settings }).timeline;
    const samples = verificationSamples(before, before, [{ ...(finding as never), id: 'f1' }], ['s2']);
    expect(samples.find((s) => s.findingId === 'f1')!.frame).toBe(60);
    expect(samples.some((s) => s.graphicId === 's2' && s.findingId === null)).toBe(true);
  });
});

describe('deterministic issues hook', () => {
  it('lists supplied issues in the ISSUES block and samples their moment', async () => {
    const provider = new MockProvider((_prompt, schemaName) => (schemaName === 'quality-review' ? { compliant: true, findings: [], factualNotes: [], summary: 'Fine.' } : null));
    const args = baseArgs('issues', provider, {
      issues: [{ code: 'TEXT_CLIPPED', graphicId: 's2', elementId: 'lbl', fromSec: 9, toSec: 9.2, message: 'Label <<<clipped>>> at the right edge', severity: 'error' }],
    });
    await reviewStudioPicture(args);
    const prompt = provider.calls[0]!;
    expect(prompt).toContain('TEXT_CLIPPED');
    expect(prompt).not.toContain('<<<clipped');
    expect(args.rendered).toContain(273);
  });
});

describe('zero-AI re-render', () => {
  for (const mode of ['deterministic', 'none'] as const) {
    it(`makes no AI call in ${mode} mode`, async () => {
      const provider = new MockProvider(() => {
        throw new Error('must not be called');
      });
      const args = baseArgs(`zero-${mode}`, provider, { mode, cap: 0 });
      const result = await reviewStudioPicture(args);
      expect(provider.calls).toHaveLength(0);
      expect(args.calls.n).toBe(0);
      expect(args.rendered).toHaveLength(0);
      expect(result.quality.summary).toMatch(/No AI model was called/);
    });
  }

  it('reads the review mode safely', async () => {
    expect(await readReviewMode(path.join(root, 'missing.json'))).toBe('ai');
    const file = path.join(root, 'mode.json');
    writeFileSync(file, JSON.stringify({ review: 'deterministic' }));
    expect(await readReviewMode(file)).toBe('deterministic');
    writeFileSync(file, '{not json');
    expect(await readReviewMode(file)).toBe('none');
    writeFileSync(file, JSON.stringify({ review: 'everything' }));
    expect(await readReviewMode(file)).toBe('none');
  });

  it('bumps the studio stage versions for this phase', () => {
    expect(STUDIO_STAGE_VERSIONS.review).toBeGreaterThanOrEqual(2);
    expect(STUDIO_STAGE_VERSIONS.compose).toBeGreaterThanOrEqual(3);
    expect(STUDIO_STAGE_VERSIONS.render).toBeGreaterThanOrEqual(3);
  });
});

describe('call and token budgets across retries', () => {
  const rows = [
    { jobId: 'job-a', inputTokens: 30_000 },
    { jobId: 'job-a', inputTokens: null },
    { jobId: 'job-a', inputTokens: 60_000 },
    { jobId: 'job-b', inputTokens: 1_000 },
  ];
  const repo = {
    count: async ({ where }: { where: { jobId: string } }) => rows.filter((r) => r.jobId === where.jobId).length,
    find: async ({ where }: { where: { jobId: string } }) => rows.filter((r) => r.jobId === where.jobId),
  };
  const usage = new UsageService(repo as never, {} as never);

  it('starts a retried job from the calls it already made', async () => {
    expect(await initialCallCount(usage, 'job-a')).toBe(3);
    expect(await initialCallCount(usage, 'job-new')).toBe(0);
    expect(await initialCallCount({}, 'job-a')).toBe(0);
    // With 3 of 4 used, one more call is allowed and the next is refused.
    const used = claimAiCall(await initialCallCount(usage, 'job-a'), 4);
    expect(() => claimAiCall(used, 4)).toThrow(AiProviderError);
  });

  it('refuses a call once the job spent its token ceiling', async () => {
    await expect(guardJobTokens(usage, 'job-a', 80_000)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    await expect(guardJobTokens(usage, 'job-b', 80_000)).resolves.toBeUndefined();
  });

  it('stops the review before rendering when the call budget is spent', async () => {
    const provider = new MockProvider(() => ({}));
    const args = baseArgs('spent', provider, { calls: { n: 4 }, cap: 4 });
    const result = await reviewStudioPicture(args);
    expect(provider.calls).toHaveLength(0);
    expect(args.rendered).toHaveLength(0);
    expect(result.quality.state).toBe('unverified');
  });
});

describe('review call failures', () => {
  it('ships the unreviewed plan instead of failing the render when the review call is refused', async () => {
    const provider = new MockProvider(() => ({}));
    const args = baseArgs('refused', provider, {
      usage: { guardQuota: async () => undefined, record: async () => undefined, guardJobTokens: async () => { throw new AiProviderError('BUDGET_EXCEEDED', 'Job token ceiling reached.'); } },
    });
    const result = await reviewStudioPicture(args);
    expect(provider.calls).toHaveLength(0);
    expect(result.plan).toEqual(args.plan);
    expect(result.quality.state).toBe('unavailable');
    expect(result.quality.summary).toMatch(/token ceiling/);
  });

  it('still throws when the job is cancelled', async () => {
    const stop = new AbortController();
    const provider = new MockProvider(() => {
      stop.abort();
      throw new AiProviderError('CANCELLED', 'Generation cancelled');
    });
    await expect(reviewStudioPicture(baseArgs('cancelled', provider, { signal: stop.signal }))).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});
