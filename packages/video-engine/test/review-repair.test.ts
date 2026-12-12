import { describe, expect, it } from 'vitest';
import { RepairVerificationSchema, type Graphic, type GraphicElement, type ReviewFinding, type TimelineGraphic } from '@vf/contracts';
import {
  captionBandClear,
  captionCollisionCandidates,
  groupReviewImages,
  planRiskSamples,
  reviewStillScale,
  studioDeterministicIssues,
} from '../src/planning/review-samples';
import { compactElement, isTimingFinding, repairDigest, restrictRepairPatch, suppressedByFit } from '../src/planning/repair';
import { fitGraphicsToSafeArea } from '../src/planning/layout';
import { resolveQualityState } from '../src/planning/quality';

export function el(patch: Partial<GraphicElement> & { id: string }): GraphicElement {
  return {
    parent: null,
    type: 'rect',
    x: 0.1,
    y: 0.1,
    w: 0.2,
    h: 0.1,
    rotation: 0,
    opacity: 1,
    fill: '#336699',
    stroke: null,
    strokeWidth: 0,
    radius: 0,
    text: null,
    fontSize: 0.04,
    weight: 600,
    align: 'center',
    dir: 'auto',
    icon: null,
    path: null,
    clip: false,
    values: [],
    labels: [],
    seed: 0,
    tracks: [],
    link: null,
    ...patch,
  };
}

function graphic(id: string, elements: GraphicElement[], start = 0, end = 8): Graphic {
  return { id, label: `Scene ${id}`, start, end, background: 'solid', color: '#101820', elements };
}

function finding(patch: Partial<ReviewFinding>): ReviewFinding {
  return {
    severity: 'warning',
    evidence: 'frame',
    timestampSec: null,
    sceneId: null,
    targetKind: 'element',
    targetId: null,
    elementId: null,
    wordIndex: null,
    description: 'problem',
    suggestedCorrection: 'fix',
    repairable: true,
    ...patch,
  };
}

/** A large scene: many elements with long paths, so it cannot fit a small budget whole. */
function bigScene(id: string, count: number): Graphic {
  const elements = Array.from({ length: count }, (_, i) =>
    el({ id: `e${i}`, type: 'path', path: `M 0 0 ${'L 10 10 '.repeat(30)}Z`, x: i / count, y: 0.2, tracks: [{ prop: 'opacity', keys: [{ t: 0, v: 0, ease: 'easeOut' }, { t: 0.2, v: 1, ease: 'easeOut' }] }] }),
  );
  return graphic(id, [el({ id: 'root', type: 'group', x: 0, y: 0, w: 1, h: 1, fill: null }), ...elements.map((e) => ({ ...e, parent: 'root' }))]);
}

describe('repair digest', () => {
  const graphics = [bigScene('s1', 40), bigScene('s2', 40), bigScene('s3', 40)];

  it('is always valid JSON and within budget, whatever the scene size', () => {
    for (const budget of [400, 1500, 4000, 12_000, 60_000]) {
      const digest = repairDigest(graphics, [finding({ targetId: 's1' }), finding({ targetId: 's2', severity: 'error' }), finding({ targetId: 's3', elementId: 'e5' })], { budgetChars: budget });
      expect(() => JSON.parse(digest.json)).not.toThrow();
      expect(digest.chars).toBe(digest.json.length);
      expect(digest.json.length).toBeLessThanOrEqual(budget);
      expect([...digest.graphicIds, ...digest.omitted].sort()).toEqual(['s1', 's2', 's3']);
    }
  });

  it('puts error findings first and keeps element closure (parent and link targets)', () => {
    const scene = graphic('s9', [
      el({ id: 'grp', type: 'group', fill: null, x: 0, y: 0, w: 1, h: 1 }),
      el({ id: 'a', parent: 'grp' }),
      el({ id: 'b', parent: 'grp', x: 0.6 }),
      el({ id: 'arr', type: 'arrow', link: 'connect a.e b.w' }),
      el({ id: 'lbl', type: 'text', text: 'Label', link: 'label arr' }),
      el({ id: 'unrelated', x: 0.8 }),
    ]);
    const digest = repairDigest([graphics[0]!, scene], [finding({ targetId: 's1' }), finding({ targetId: 's9', elementId: 'arr', severity: 'error' })], { budgetChars: 60_000 });
    const parsed = JSON.parse(digest.json) as { id: string; elements: { id: string }[]; otherElementIds?: string[] }[];
    expect(parsed[0]!.id).toBe('s9');
    expect(parsed[0]!.elements.map((e) => e.id).sort()).toEqual(['a', 'arr', 'b', 'grp', 'lbl']);
    expect(parsed[0]!.otherElementIds).toEqual(['unrelated']);
    expect(digest.partial).toContain('s9');
    expect(digest.partial).not.toContain('s1');
  });

  it('uses real timeline windows to match findings and to report times', () => {
    const scenes = [graphic('s1', [el({ id: 'a' })], 0, 8), graphic('s2', [el({ id: 'b' })], 8, 16)];
    const windows = [{ id: 's1', startSec: 0, endSec: 7.5 }, { id: 's2', startSec: 7.5, endSec: 15.1 }];
    const digest = repairDigest(scenes, [finding({ timestampSec: 7.7 })], { windows });
    const parsed = JSON.parse(digest.json) as { id: string; window: number[] }[];
    expect(parsed.map((p) => p.id)).toEqual(['s2']);
    expect(parsed[0]!.window).toEqual([7.5, 15.1]);
  });

  it('strips null, empty and default fields', () => {
    const compact = compactElement(el({ id: 'x' }));
    expect(compact).not.toHaveProperty('parent');
    expect(compact).not.toHaveProperty('tracks');
    expect(compact).not.toHaveProperty('opacity');
    expect(compact).not.toHaveProperty('fontSize');
    expect(compact).toMatchObject({ id: 'x', type: 'rect', fill: '#336699' });
  });
});

describe('repair patch restrictions', () => {
  it('marks timing findings as not repairable and drops adjustTiming', () => {
    expect(isTimingFinding(finding({ description: 'The planned cuts lag the narration.' }))).toBe(true);
    expect(isTimingFinding(finding({ targetKind: 'interval' }))).toBe(true);
    expect(isTimingFinding(finding({ description: 'Label overlaps the arrow.' }))).toBe(false);
    const restricted = restrictRepairPatch(
      { summary: 's', operations: [{ op: 'adjustTiming', graphicId: 's1', start: 0, end: 4 }] },
      { allowTiming: false, replaceable: new Set(['s1']) },
    );
    expect(restricted.patch).toBeNull();
    expect(restricted.dropped[0]).toMatch(/narration/);
  });

  it('refuses whole-scene replacement of a partially shown scene', () => {
    const g = graphic('s1', [el({ id: 'a' })]);
    const restricted = restrictRepairPatch(
      { summary: 's', operations: [{ op: 'replaceGraphic', graphicId: 's1', graphic: g }, { op: 'adjustLayout', graphicId: 's1', background: null, nudges: [] }] },
      { allowTiming: false, replaceable: new Set() },
    );
    expect(restricted.patch?.operations.map((op) => op.op)).toEqual(['adjustLayout']);
  });
});

describe('caption-fit suppression', () => {
  const frame = { width: 1080, height: 1920 };
  const low = graphic('s4', [el({ id: 'ptxt', type: 'text', text: 'Pressure', x: 0.3, y: 0.85, w: 0.4, h: 0.06 }), el({ id: 'shape', x: 0.1, y: 0.2 })]);
  const other = graphic('s5', [el({ id: 'lbl', type: 'text', text: 'Mass', x: 0.3, y: 0.3, w: 0.4, h: 0.06 })], 8, 16);
  const fitted = fitGraphicsToSafeArea([low, other], { ...frame, captions: true });

  it('moves only the low label', () => {
    expect(fitted.moved).toEqual(['s4:ptxt']);
    expect(captionBandClear(fitted.graphics[0]!, 'ptxt', frame)).toBe(true);
    expect(captionBandClear(low, 'ptxt', frame)).toBe(false);
  });

  it('suppresses only the finding about the moved element, after a geometry re-check', () => {
    const findings = [
      { ...finding({ targetId: 's4', elementId: 'ptxt', description: 'Caption obscures the label' }), id: 'f1' },
      { ...finding({ targetId: 's4', elementId: 'shape', description: 'Label overlaps the shape' }), id: 'f2' },
      { ...finding({ targetId: 's5', elementId: 'lbl', description: 'Caption text overlaps' }), id: 'f3' },
      { ...finding({ targetId: 's4', elementId: 'ptxt', description: 'Wrong word in the label' }), id: 'f4' },
      { ...finding({ targetId: 's4', description: 'Caption collision somewhere' }), id: 'f5' },
    ];
    const suppressed = suppressedByFit(findings, fitted.moved, fitted.graphics, undefined, frame);
    expect([...suppressed]).toEqual(['f1']);
  });

  it('suppresses nothing when the re-check fails', () => {
    const findings = [{ ...finding({ targetId: 's4', elementId: 'ptxt', description: 'Caption obscures the label' }), id: 'f1' }];
    expect(suppressedByFit(findings, ['s4:ptxt'], [low, other], undefined, frame).size).toBe(0);
  });
});

describe('risk-driven sampling', () => {
  const fps = 30;
  const tg = (id: string, from: number, dur: number, elements: GraphicElement[] = [el({ id: 'a' })]): TimelineGraphic => ({
    id,
    background: 'solid',
    color: null,
    elements,
    fromFrame: from,
    durationInFrames: dur,
  });

  it('includes deterministic issue times and stays within 12 frames', () => {
    const graphics = Array.from({ length: 7 }, (_, i) => tg(`s${i + 1}`, i * 240, 240));
    const issues = [{ code: 'CONNECTOR_GAP', graphicId: 's3', elementId: 'arr', fromSec: 17.9, toSec: 18.1, message: 'gap', severity: 'error' as const }];
    const samples = planRiskSamples({ fps, width: 1080, height: 1920, durationInFrames: 7 * 240, graphics }, { maxFrames: 12, issues });
    expect(samples.length).toBe(12);
    expect(samples.some((s) => s.frame === 540 && s.reason?.includes('CONNECTOR_GAP'))).toBe(true);
    // Every scene shows its end state.
    for (const g of graphics) expect(samples.some((s) => s.graphicId === g.id && s.phase === 'final')).toBe(true);
    expect([...samples].map((s) => s.frame)).toEqual([...samples].map((s) => s.frame).sort((a, b) => a - b));
  });

  it('samples intro (25%), middle and final when the budget allows', () => {
    const samples = planRiskSamples({ fps, durationInFrames: 300, graphics: [tg('s1', 0, 300)] }, { maxFrames: 12 });
    expect(samples.map((s) => s.phase).sort()).toEqual(['final', 'intro', 'mid']);
    expect(samples.find((s) => s.phase === 'intro')!.frame).toBe(75);
  });

  it('adds caption-collision candidates', () => {
    const text = el({ id: 'low', type: 'text', text: 'Near the bottom', x: 0.2, y: 0.82, w: 0.6, h: 0.08 });
    const timeline = {
      fps,
      width: 1080,
      height: 1920,
      durationInFrames: 300,
      graphics: [tg('s1', 0, 300, [text])],
      captions: { enabled: true, pages: [{ fromFrame: 30, toFrame: 60 }, { fromFrame: 200, toFrame: 230 }] },
    };
    const candidates = captionCollisionCandidates(timeline);
    expect(candidates.map((c) => c.elementId)).toEqual(['low', 'low']);
    const samples = planRiskSamples(timeline, { maxFrames: 12 });
    expect(samples.some((s) => s.phase === 'caption' && s.reason === 'caption over low')).toBe(true);
  });

  it('feeds diagnostics and caption-band checks as timed issues', () => {
    const text = el({ id: 'low', type: 'text', text: 'Near the bottom', x: 0.2, y: 0.82, w: 0.6, h: 0.08 });
    const issues = studioDeterministicIssues({ fps, width: 1080, height: 1920, graphics: [tg('s1', 300, 300, [text, el({ id: 'b' })])], captions: { enabled: true } });
    const band = issues.find((i) => i.code === 'CAPTION_BAND');
    expect(band).toMatchObject({ graphicId: 's1', elementId: 'low' });
    expect(band!.fromSec).toBeGreaterThanOrEqual(10);
    expect(band!.toSec).toBeLessThanOrEqual(20);
  });

  it('splits frames into at most three images of four and keeps cells large', () => {
    expect(groupReviewImages(12)).toEqual([[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]]);
    expect(groupReviewImages(5).length).toBe(2);
    expect(groupReviewImages(3)).toEqual([[0, 1, 2]]);
    expect(reviewStillScale(1080, 1920) * 1080).toBeGreaterThanOrEqual(720);
    expect(reviewStillScale(640, 360)).toBe(1);
  });
});

describe('quality labels and verification', () => {
  it('labels a rolled-back repair as unresolved', () => {
    const state = resolveQualityState({ jobStatus: 'succeeded', reviewEnabled: true, blockingFindings: 2, repairAttempted: true, repairApplied: false, repairFailed: false, verified: false, coverageComplete: true, graphicCount: 3, rolledBack: true });
    expect(state.state).toBe('unresolved');
    expect(state.label).toMatch(/rolled back/);
  });

  it('parses older verification answers without per-finding checks', () => {
    const parsed = RepairVerificationSchema.parse({ resolved: true, summary: 'ok', findings: [] });
    expect(parsed.checks).toEqual([]);
  });
});
