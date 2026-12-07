import { describe, expect, it } from 'vitest';
import { toStrictJsonSchema } from '@vf/ai-provider';
import { ABSOLUTE_MAX_GRAPHICS, QualityReviewSchema, RepairPatchWireSchema, clampQualityReview, blankElement, type Graphic } from '@vf/contracts';
import { requestedGraphicCount, resolveAnimationBudget } from '../src/planning/budget';
import { applyTranscriptCorrections } from '../src/planning/corrections';
import { classifyDarkSections } from '../src/planning/black';
import { compositionSafeAreas, elementFrameBox, fitGraphicsToSafeArea } from '../src/planning/layout';
import { resolveQualityState } from '../src/planning/quality';
import { applyRepairPatch, normalizeRepairPatch } from '../src/planning/repair';
import { validateAndRepairPlan } from '../src/planning/validate';
import { mapWordsToOutput } from '../src/timeline/captions';
import { buildCutList } from '../src/timeline/cuts';
import { makeTranscript, media, plan, settings, words } from './fixtures';

function graphic(id: string, patch: Partial<Graphic> = {}): Graphic {
  return {
    id,
    start: 1 + patch.start,
    end: 4,
    background: 'solid',
    color: '#0a1220',
    elements: [blankElement({ id: 'label', type: 'text', text: id, x: 0.1, y: 0.2, w: 0.8, h: 0.08, fontSize: 0.04 })],
    ...patch,
    start: patch.start ?? 1,
    end: patch.end ?? 4,
  };
}

const longTranscript = makeTranscript(words(80));

describe('animation budget', () => {
  it('keeps 1, 8, 9 and 15 graphics when automatic mode is under the safety ceiling', () => {
    for (const count of [1, 8, 9, 15]) {
      const graphics = Array.from({ length: count }, (_, i) => graphic(`g${i}`, { start: 1 + i * 0.2, end: 3 + i * 0.2 }));
      const r = validateAndRepairPlan(
        plan({ operations: { animations: true, illustrations: true }, graphics }),
        media(longTranscript, { durationSec: 40, width: 1080, height: 1920 }),
        settings({ animationDensity: 'automatic' }),
        { instructions: 'Explain the ideas with illustrations.' },
      );
      expect(r.plan.graphics).toHaveLength(count);
    }
  });

  it('does not reduce an explicit request for nine illustrations to eight', () => {
    expect(requestedGraphicCount('Please make nine illustrations of the thought experiment.')).toBe(9);
    const budget = resolveAnimationBudget(settings({ animationDensity: 'automatic' }), {
      durationSec: 137,
      instructions: 'nine illustrations',
      graphicsEnabled: true,
    });
    expect(budget.maxGraphics).toBeGreaterThanOrEqual(9);
    const graphics = Array.from({ length: 9 }, (_, i) => graphic(`g${i}`, { start: 1, end: 3 }));
    const r = validateAndRepairPlan(
      plan({ operations: { animations: true }, graphics }),
      media(longTranscript, { durationSec: 40, width: 1920, height: 1080 }),
      settings(),
      { instructions: 'nine illustrations' },
    );
    expect(r.plan.graphics).toHaveLength(9);
  });

  it('honours a custom maximum and the safety ceiling', () => {
    const graphics = Array.from({ length: 15 }, (_, i) => graphic(`g${i}`));
    const custom = validateAndRepairPlan(
      plan({ operations: { animations: true }, graphics }),
      media(longTranscript, { durationSec: 40, width: 1920, height: 1080 }),
      settings({ animationDensity: 'custom', maxAnimations: 8 }),
    );
    expect(custom.plan.graphics).toHaveLength(8);
    expect(custom.report.issues.map((i) => i.code)).toContain('GRAPHICS_BUDGET');
    const overflow = Array.from({ length: ABSOLUTE_MAX_GRAPHICS + 1 }, (_, i) => graphic(`g${i}`));
    const capped = validateAndRepairPlan(
      plan({ operations: { animations: true }, graphics: overflow }),
      media(longTranscript, { durationSec: 40, width: 1920, height: 1080 }),
      settings({ animationDensity: 'automatic' }),
    );
    expect(capped.plan.graphics).toHaveLength(ABSOLUTE_MAX_GRAPHICS);
  });

  it('still strips graphics from a captions-only edit', () => {
    const r = validateAndRepairPlan(
      plan({ operations: { captions: true }, graphics: [graphic('g')] }),
      media(longTranscript),
      settings(),
    );
    expect(r.plan.graphics).toEqual([]);
    expect(r.plan.operations.captions).toBe(true);
    expect(r.plan.segments[0]).toMatchObject({ start: 0 });
  });
});

describe('transcript corrections', () => {
  it('fixes Hebrew recognition errors without rewriting the raw words or their neighbours', () => {
    const raw = makeTranscript(['זורגים', 'את', 'הכדור', 'בנס', 'אשרה', 'שאומטה', 'מרות', 'למטוד', 'תקטוקים'], { language: 'he' });
    const original = raw.words.map((w) => ({ ...w }));
    const patches = [
      { startWord: 0, endWord: 0, text: ['זורקים'], confidence: 'high' as const, reason: 'context' },
      { startWord: 3, endWord: 3, text: ['פנס'], confidence: 'high' as const, reason: 'context' },
      { startWord: 4, endWord: 4, text: ['השערה'], confidence: 'uncertain' as const, reason: 'guess' },
      { startWord: 5, endWord: 5, text: ['שאומתה'], confidence: 'high' as const, reason: 'context' },
      { startWord: 6, endWord: 6, text: ['מראות'], confidence: 'high' as const, reason: 'context' },
      { startWord: 7, endWord: 7, text: ['למדוד'], confidence: 'high' as const, reason: 'context' },
      { startWord: 8, endWord: 8, text: ['תקתוקים'], confidence: 'high' as const, reason: 'context' },
    ];
    const applied = applyTranscriptCorrections(raw, patches);
    expect(raw.words.map((w) => w.text)).toEqual(original.map((w) => w.text));
    expect(applied.transcript.words.map((w) => w.text)).toEqual(['זורקים', 'את', 'הכדור', 'פנס', 'אשרה', 'שאומתה', 'מראות', 'למדוד', 'תקתוקים']);
    expect(applied.records.find((r) => r.replacement[0] === 'השערה')?.status).toBe('pending');
    const accepted = applyTranscriptCorrections(raw, patches, [], { applyUncertain: true });
    expect(accepted.transcript.words.map((w) => w.text)).toEqual(['זורקים', 'את', 'הכדור', 'פנס', 'השערה', 'שאומתה', 'מראות', 'למדוד', 'תקתוקים']);
    expect(applied.transcript.words[1].start).toBe(original[1].start);
    expect(applied.transcript.words[0].start).toBe(original[0].start);
    expect(applied.transcript.words[0].end).toBeCloseTo(original[0].end, 2);
    expect(accepted.uncertainWords).toEqual([accepted.transcript.words.find((w) => w.text === 'השערה')!.i]);
    expect(accepted.transcript.words.find((w) => w.text === 'השערה')?.uncertain).toBe(true);
  });

  it('splits one recognized word and merges several without inventing an empty deletion', () => {
    const raw = makeTranscript(['speedlimit', 'is', 'one', 'twenty'], { language: 'en' });
    const applied = applyTranscriptCorrections(raw, [
      { startWord: 0, endWord: 0, text: ['speed', 'limit'], confidence: 'high', reason: 'split' },
      { startWord: 2, endWord: 3, text: ['120'], confidence: 'high', reason: 'merge' },
      { startWord: 1, endWord: 1, text: [], confidence: 'high', reason: 'delete' },
    ]);
    expect(applied.transcript.words.map((w) => w.text)).toEqual(['speed', 'limit', 'is', '120']);
    const speed = applied.transcript.words[0];
    const limit = applied.transcript.words[1];
    expect(speed.start).toBeCloseTo(raw.words[0].start, 2);
    expect(limit.end).toBeCloseTo(raw.words[0].end, 1);
    expect(applied.transcript.words[3].start).toBeCloseTo(raw.words[2].start, 2);
    expect(applied.transcript.words[3].end).toBeCloseTo(raw.words[3].end, 1);
  });

  it('treats overlapping word timestamps as unreliable for karaoke', () => {
    const transcript = makeTranscript(['one', 'two', 'three']);
    transcript.words[1].start = transcript.words[0].start;
    transcript.words[1].end = transcript.words[0].end;
    const cuts = buildCutList([{ start: 0, end: transcript.durationSec }], transcript, [], { fps: 30, preset: { maxPauseSec: 0.6, wordPaddingSec: 0.08 }, removeSilence: false }, transcript.durationSec);
    const timed = mapWordsToOutput(transcript, cuts, new Set([1]));
    expect(timed[1].reliable).toBe(false);
    expect(timed[1].start).toBeGreaterThanOrEqual(timed[0].start);
  });
});

describe('caption-safe layout', () => {
  it('lifts a full-screen label out of the portrait caption band, including its last keyframe', () => {
    const areas = compositionSafeAreas(1080, 1920, true);
    const moving = blankElement({
      id: 'label',
      type: 'text',
      text: 'אותה מהירות אור',
      x: 0.08,
      y: 0.7,
      w: 0.84,
      h: 0.1,
      fontSize: 0.04,
      tracks: [{ prop: 'y', keys: [{ t: 0, v: 0.5, ease: 'easeOut' }, { t: 1, v: 0.86, ease: 'easeOut' }] }],
    });
    const before = elementFrameBox(moving, [moving], 1);
    expect(before.y + before.h).toBeGreaterThan(areas.caption.y);
    const fitted = fitGraphicsToSafeArea(
      [{ id: 'flashlight', start: 21, end: 29, background: 'solid', color: '#0a1220', elements: [moving] }],
      { width: 1080, height: 1920, captions: true },
    );
    const label = fitted.graphics[0].elements[0];
    for (const t of [0, 0.5, 1]) {
      const box = elementFrameBox(label, fitted.graphics[0].elements, t);
      expect(box.y + box.h).toBeLessThanOrEqual(areas.caption.y + 0.02);
    }
    expect(label.fontSize).toBeGreaterThanOrEqual(0.026);
    expect(fitted.moved.length).toBe(1);
  });

  it('leaves a label that already sits above the captions', () => {
    const safe = blankElement({ id: 'label', type: 'text', text: 'Train', x: 0.1, y: 0.2, w: 0.6, h: 0.08, fontSize: 0.05 });
    const fitted = fitGraphicsToSafeArea(
      [{ id: 'g', start: 1, end: 4, background: 'transparent', color: null, elements: [safe] }],
      { width: 1080, height: 1920, captions: true },
    );
    expect(fitted.graphics[0].elements[0].y).toBe(0.2);
    expect(fitted.moved).toEqual([]);
  });
});

describe('localized repair', () => {
  const base = () =>
    plan({
      operations: { animations: true, captions: true },
      graphics: [
        graphic('keep', { start: 1, end: 4 }),
        graphic('edit', { start: 5, end: 8 }),
      ],
    });

  it('updates one graphic and leaves the other untouched', () => {
    const original = base();
    const result = applyRepairPatch(original, {
      summary: 'Move the second diagram.',
      operations: [{ op: 'adjustTiming', graphicId: 'edit', start: 6, end: 9 }],
    }, 24);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.graphics[0]).toEqual(original.graphics[0]);
    expect(result.plan.graphics[1].start).toBe(6);
    expect(original.graphics[1].start).toBe(5);
  });

  it('rejects a patch that exceeds the budget and keeps the previous plan', () => {
    const original = base();
    const result = applyRepairPatch(original, {
      summary: 'Too many.',
      operations: [{ op: 'addGraphic', graphic: graphic('extra') }],
    }, 2);
    expect(result.ok).toBe(false);
    expect(original.graphics.map((g) => g.id)).toEqual(['keep', 'edit']);
  });

  it('accepts a flat repair operation and rejects a oneOf schema', () => {
    expect(JSON.stringify(toStrictJsonSchema(RepairPatchWireSchema))).not.toContain('oneOf');
    const normalized = normalizeRepairPatch({
      summary: 'Move one scene.',
      operations: [{
        op: 'adjustTiming',
        graphicId: 'edit',
        graphic: null,
        elements: null,
        start: 6,
        end: 9,
        background: null,
        nudges: null,
        startWord: null,
        endWord: null,
        text: null,
        confidence: null,
        reason: null,
      }],
    });
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    const applied = applyRepairPatch(base(), normalized.patch, 8);
    expect(applied.ok).toBe(true);
  });

  it('rejects an empty caption replacement', () => {
    const result = applyRepairPatch(base(), {
      summary: 'Erase speech.',
      operations: [{ op: 'correctCaption', startWord: 1, endWord: 1, text: ['   '], confidence: 'high', reason: 'no' }],
    }, 8);
    expect(result.ok).toBe(false);
  });
});

describe('quality state and dark frames', () => {
  it('keeps a review whose summary is longer than the old 600 character limit', () => {
    const long = 'The diagrams follow the narration. '.repeat(40);
    const parsed = QualityReviewSchema.parse({ compliant: false, findings: [], factualNotes: [long], summary: long });
    expect(parsed.summary.length).toBeGreaterThan(600);
    const clamped = clampQualityReview(parsed);
    expect(clamped.summary.length).toBeLessThanOrEqual(1600);
    expect(clamped.factualNotes[0].length).toBeLessThanOrEqual(400);
  });

  it('rejects the V2 swap of לא for שנינו and keeps שתינו until a real spelling fix', () => {
    const raw = makeTranscript(['אף', 'אחד', 'לא', 'מדד', 'את', 'הזמן', 'לא', 'נכון', 'שתינו', 'מדדנו', 'נכון'], { language: 'he' });
    const applied = applyTranscriptCorrections(raw, [
      { startWord: 6, endWord: 6, text: ['שנינו'], confidence: 'high', reason: 'observer', expected: 'שתינו' },
      { startWord: 8, endWord: 8, text: ['שנינו'], confidence: 'high', reason: 'both of us', expected: 'שתינו' },
    ]);
    expect(applied.transcript.words.map((w) => w.text).join(' ')).toBe('אף אחד לא מדד את הזמן לא נכון שנינו מדדנו נכון');
    expect(applied.records.find((r) => r.startWord === 6)?.status).toBe('rejected');
    expect(applied.records.find((r) => r.startWord === 8)?.status).toBe('applied');
  });

  it('rejects a second patch that overlaps an applied correction', () => {
    const raw = makeTranscript(['one', 'two', 'three'], { language: 'en' });
    const applied = applyTranscriptCorrections(raw, [
      { startWord: 0, endWord: 1, text: ['twelve'], confidence: 'high', reason: 'merge', expected: 'one two' },
      { startWord: 1, endWord: 1, text: ['too'], confidence: 'high', reason: 'overlap', expected: 'two' },
    ]);
    expect(applied.transcript.words.map((w) => w.text)).toEqual(['twelve', 'three']);
    expect(applied.records.find((r) => r.replacement[0] === 'too')?.status).toBe('rejected');
    expect(applied.records.find((r) => r.replacement[0] === 'too')?.detail).toMatch(/Overlaps/);
  });

  it('does not call a failed repair a passed review, and does not fail the render for an open suggestion', () => {
    expect(resolveQualityState({
      jobStatus: 'succeeded', reviewEnabled: true, blockingFindings: 5, repairAttempted: true, repairApplied: false, repairFailed: true, coverageComplete: true, graphicCount: 8, compliant: false,
    }).label).toBe('Render completed, repair failed');
    expect(resolveQualityState({
      jobStatus: 'succeeded', reviewEnabled: true, blockingFindings: 1, repairAttempted: false, repairApplied: false, repairFailed: false, coverageComplete: true, graphicCount: 1, compliant: false,
    }).label).toBe('Render completed with unresolved quality issues');
    expect(resolveQualityState({
      jobStatus: 'succeeded', reviewEnabled: false, blockingFindings: 0, repairAttempted: false, repairApplied: false, repairFailed: false, coverageComplete: false, graphicCount: 0,
    }).label).toBe('Render completed, review unavailable');
    expect(resolveQualityState({
      jobStatus: 'succeeded', reviewEnabled: true, blockingFindings: 0, repairAttempted: false, repairApplied: false, repairFailed: false, coverageComplete: true, graphicCount: 8, compliant: true,
    }).label).toBe('Render completed, review passed');
    expect(resolveQualityState({
      jobStatus: 'failed', reviewEnabled: true, blockingFindings: 0, repairAttempted: false, repairApplied: false, repairFailed: false, coverageComplete: true, graphicCount: 0,
    }).label).toBe('Processing failed');
    expect(resolveQualityState({
      jobStatus: 'succeeded', reviewEnabled: true, blockingFindings: 0, repairAttempted: true, repairApplied: true, repairFailed: false, verified: true, coverageComplete: true, graphicCount: 2, compliant: true,
    }).label).toBe('Repaired and verified');
    expect(resolveQualityState({
      jobStatus: 'succeeded', reviewEnabled: true, blockingFindings: 0, repairAttempted: true, repairApplied: true, repairFailed: false, verified: null, coverageComplete: true, graphicCount: 2, compliant: true,
    }).label).toBe('Repaired but not reverified');
  });

  it('accepts a dark full-screen graphic and flags a blank that no graphic explains', () => {
    const explained = classifyDarkSections({
      black: [{ start: 11.6, end: 19.5 }],
      durationSec: 137,
      graphics: [{ id: 'ball', start: 11.6, end: 19.5, background: 'solid', color: '#0a1220' }],
      fadeInOut: false,
    });
    expect(explained.passed).toBe(true);
    expect(explained.detail).toContain('ball');
    const blank = classifyDarkSections({
      black: [{ start: 30, end: 34 }],
      durationSec: 137,
      graphics: [{ id: 'ball', start: 11, end: 19, background: 'solid', color: '#0a1220' }],
      fadeInOut: false,
    });
    expect(blank.passed).toBe(false);
    expect(blank.unexpectedSec).toBeGreaterThan(3);
    const bright = classifyDarkSections({
      black: [{ start: 1, end: 3 }],
      durationSec: 10,
      graphics: [{ id: 'card', start: 1, end: 3, background: 'solid', color: '#f8fafc' }],
      fadeInOut: false,
    });
    expect(bright.passed).toBe(false);
  });
});
