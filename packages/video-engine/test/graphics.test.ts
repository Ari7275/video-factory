import { describe, expect, it } from 'vitest';
import { STYLE_PRESETS, blankElement, graphicEase, sampleTrack, sanitizeColor, sanitizePath } from '@vf/contracts';
import { buildCaptionPages, mapWordsToOutput } from '../src/timeline/captions';
import { buildCutList, mapSourceTime, totalOutputDuration } from '../src/timeline/cuts';
import { validateAndRepairPlan } from '../src/planning/validate';
import { makeTranscript, media, plan, settings, words } from './fixtures';

describe('motion primitives', () => {
  it('interpolates keyframes and eases', () => {
    const tracks = [{ prop: 'x' as const, keys: [{ t: 0, v: 0, ease: 'linear' as const }, { t: 1, v: 10, ease: 'linear' as const }] }];
    expect(sampleTrack(tracks, 'x', 0.5, -1)).toBeCloseTo(5);
    expect(sampleTrack(tracks, 'opacity', 0.5, 0.2)).toBe(0.2);
    expect(graphicEase('easeOut', 1)).toBeCloseTo(1);
    expect(graphicEase('spring', 0)).toBeCloseTo(0);
  });

  it('rejects paths and colors that are not drawing commands', () => {
    expect(sanitizePath('M10 10 L90 40')).toBe('M10 10 L90 40');
    expect(sanitizePath('M0 0 L1 1 <script>')).toBeNull();
    expect(sanitizePath('http://evil')).toBeNull();
    expect(sanitizeColor('#38BDF8')).toBe('#38bdf8');
    expect(sanitizeColor('linear(90,#000000,#ffffff)')).toBe('linear(90,#000000,#ffffff)');
    expect(sanitizeColor('red')).toBeNull();
    expect(sanitizeColor('url(#x)')).toBeNull();
  });

  it('keeps a custom graphic only when animations are on, and drops an unsafe path', () => {
    const graphic = {
      id: 'g',
      start: 1,
      end: 4,
      background: 'transparent' as const,
      color: null,
      elements: [
        blankElement({ id: 't', type: 'text', text: 'Hello', x: 0.1, y: 0.1, w: 0.4, h: 0.1 }),
        blankElement({ id: 'p', type: 'path', path: 'M0 0 L10 10 <script>', x: 0, y: 0, w: 0.2, h: 0.2 }),
      ],
    };
    const transcript = makeTranscript(words(20));
    const kept = validateAndRepairPlan(plan({ operations: { animations: true }, graphics: [graphic] }), media(transcript), settings());
    expect(kept.plan.graphics).toHaveLength(1);
    expect(kept.plan.graphics[0].elements.map((e) => e.id)).toEqual(['t']);
    const off = validateAndRepairPlan(plan({ operations: { captions: true }, graphics: [graphic] }), media(transcript), settings());
    expect(off.plan.graphics).toEqual([]);
  });
});

describe('speed and caption fallback', () => {
  it('maps source time through a faster segment', () => {
    const empty = makeTranscript([]);
    const cuts = buildCutList([{ start: 0, end: 4, speed: 2 }], empty, [], { fps: 30, preset: { maxPauseSec: 0.6, wordPaddingSec: 0.08 }, removeSilence: false }, 10);
    expect(totalOutputDuration(cuts)).toBeCloseTo(2);
    expect(mapSourceTime(cuts, 2)).toBeCloseTo(1);
    expect(cuts[0].speed).toBe(2);
  });

  it('falls back to a phrase when word timestamps are not reliable', () => {
    const transcript = makeTranscript(['שלום', 'עולם', 'יפה']);
    for (const w of transcript.words) w.confidence = 0.2;
    const cuts = buildCutList([{ start: 0, end: transcript.durationSec }], transcript, [], { fps: 30, preset: { maxPauseSec: 0.6, wordPaddingSec: 0.08 }, removeSilence: false }, transcript.durationSec);
    const timed = mapWordsToOutput(transcript, cuts, new Set([1]));
    const pages = buildCaptionPages(timed, STYLE_PRESETS.educational, 30, 300);
    expect(pages[0].tokens.every((t) => t.fromFrame === pages[0].fromFrame && !t.highlight)).toBe(true);
  });
});
