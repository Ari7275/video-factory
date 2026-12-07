import { describe, expect, it } from 'vitest';
import { STYLE_PRESETS } from '@vf/contracts';
import { buildCutList, mapSourceTime, overlapsCuts, totalOutputDuration } from '../src/timeline/cuts';
import { buildCaptionPages, buildSrt, mapWordsToOutput } from '../src/timeline/captions';
import { buildTimeline, resolveMotionSpecs, reviewSampleFrames } from '../src/timeline/build';
import { planReviewSamples, reviewCoverage } from '../src/planning/review-samples';
import { validateAndRepairPlan } from '../src/planning/validate';
import { makeTranscript, media, overlay, plan, settings, words } from './fixtures';

const FPS = 30;
const preset = { maxPauseSec: 0.6, wordPaddingSec: 0.08 };
const opts = (removeSilence = false) => ({ fps: FPS, preset, removeSilence });
const frameAligned = (t: number) => Math.abs(t * FPS - Math.round(t * FPS)) < 1e-3;

describe('buildCutList', () => {
  // Word k spans 0.5+0.4k .. 0.8+0.4k.
  const transcript = makeTranscript(words(20));
  const dur = transcript.durationSec;

  it('keeps a full-length range as the original timeline', () => {
    const cuts = buildCutList([{ start: 0, end: dur }], transcript, [], opts(), dur);
    expect(cuts).toEqual([{ srcStart: 0, srcEnd: dur, outStart: 0 }]);
  });

  it('moves boundaries that fall inside a word to the word edge, frame-aligned', () => {
    const w = transcript.words;
    const cuts = buildCutList([{ start: w[5].start + 0.1, end: w[9].end - 0.1 }], transcript, [], opts(), dur);
    expect(cuts).toHaveLength(1);
    const [c] = cuts;
    expect(c.srcStart).toBeLessThanOrEqual(w[5].start);
    expect(c.srcStart).toBeGreaterThanOrEqual(w[4].end);
    expect(c.srcEnd).toBeGreaterThanOrEqual(w[9].end);
    expect(c.srcEnd).toBeLessThanOrEqual(w[10].start);
    expect(frameAligned(c.srcStart) && frameAligned(c.srcEnd)).toBe(true);
  });

  it('cuts at exact times when there is no speech', () => {
    const empty = makeTranscript([]);
    const cuts = buildCutList([{ start: 1, end: 3 }, { start: 5, end: 6.5 }], empty, [], opts(), 10);
    expect(cuts).toEqual([
      { srcStart: 1, srcEnd: 3, outStart: 0 },
      { srcStart: 5, srcEnd: 6.5, outStart: 2 },
    ]);
    expect(totalOutputDuration(cuts)).toBeCloseTo(3.5);
  });

  it('tightens long pauses only when silence removal is on', () => {
    const t = makeTranscript(words(6), { gapAfter: { 2: 2 } });
    const silence = { start: t.words[2].end + 0.05, end: t.words[3].start - 0.05 };
    const range = [{ start: 0, end: t.durationSec }];
    expect(buildCutList(range, t, [silence], opts(false), t.durationSec)).toHaveLength(1);
    const cuts = buildCutList(range, t, [silence], opts(true), t.durationSec);
    expect(cuts).toHaveLength(2);
    expect(cuts[1].srcStart - cuts[0].srcEnd).toBeGreaterThan(1.4);
  });

  it('maps source times to output times, snapping removed gaps forward', () => {
    const cuts = [
      { srcStart: 1, srcEnd: 2, outStart: 0 },
      { srcStart: 5, srcEnd: 7, outStart: 1 },
    ];
    expect(mapSourceTime(cuts, 1.5)).toBeCloseTo(0.5);
    expect(mapSourceTime(cuts, 3)).toBe(1);
    expect(mapSourceTime(cuts, 6)).toBeCloseTo(2);
    expect(mapSourceTime(cuts, 9)).toBe(3);
    expect(mapSourceTime([], 1)).toBeNull();
    expect(overlapsCuts(cuts, 2.5, 4.5)).toBe(false);
    expect(overlapsCuts(cuts, 1.9, 2.5)).toBe(true);
  });
});

describe('buildTimeline', () => {
  const transcript = makeTranscript(words(40));
  const build = (p: ReturnType<typeof plan>, s = settings(), size = { w: 1920, h: 1080 }, fps = 25) => {
    const v = validateAndRepairPlan(p, media(transcript), s).plan;
    return buildTimeline({
      plan: v,
      specs: resolveMotionSpecs(v, { width: size.w, height: size.h }),
      transcript,
      silences: [],
      settings: s,
      fps,
      durationSec: transcript.durationSec,
      sourceWidth: size.w,
      sourceHeight: size.h,
    }).timeline;
  };

  it('subtitles only: source size and fps, one full cut, no look, no effects', () => {
    const t = build(plan({ operations: { captions: true } }));
    expect(t).toMatchObject({ width: 1920, height: 1080, fps: 25, fit: 'cover', styleLook: false, drift: false, showProgressBar: false });
    expect(t.cuts).toHaveLength(1);
    expect(t.durationInFrames).toBe(Math.round(transcript.durationSec * 25));
    expect(t.overlays).toHaveLength(0);
    expect(t.zooms).toHaveLength(0);
    expect(t.soundEffects).toHaveLength(0);
    expect(t.captions.enabled).toBe(true);
  });

  it('never burns in captions unless the operation is applied', () => {
    expect(build(plan({ operations: { animations: true }, overlays: [overlay()] })).captions.enabled).toBe(false);
  });

  it('letterboxes into a new aspect ratio unless reframing is applied', () => {
    const vertical = settings({ aspectRatio: '9:16' });
    const fitted = build(plan(), vertical);
    expect(fitted).toMatchObject({ width: 1080, height: 1920, fit: 'contain', focusX: 0.5 });
    const reframed = build(plan({ operations: { reframe: true }, reframeFocus: { x: 0.3, y: 0.4 } }), vertical);
    expect(reframed).toMatchObject({ fit: 'cover', focusX: 0.3, focusY: 0.4 });
  });

  it('places zooms at their focus and maps sound effects to output frames', () => {
    const t = build(
      plan({
        operations: { zooms: true, soundEffects: true },
        zooms: [{ at: 4, effect: 'punchZoom', focus: { x: 0.2, y: 0.7 } }],
        soundEffects: [{ at: 2, kind: 'whoosh' }],
      }),
    );
    expect(t.zooms[0]).toMatchObject({ fromFrame: 100, originX: 0.2, originY: 0.7, kind: 'punch' });
    expect(t.soundEffects).toEqual([{ frame: 50, kind: 'whoosh' }]);
  });
});

describe('captions', () => {
  const transcript = makeTranscript(['Hello', 'there,', 'this', 'is', 'a', 'test.', 'Second', 'sentence', 'here', 'now.']);
  const full = [{ start: 0, end: transcript.durationSec }];
  const cuts = buildCutList(full, transcript, [], opts(), transcript.durationSec);
  const timed = mapWordsToOutput(transcript, cuts, new Set([3]));

  it('maps kept words to monotonic output times and carries highlights', () => {
    expect(timed).toHaveLength(10);
    for (let k = 1; k < timed.length; k++) expect(timed[k].start).toBeGreaterThanOrEqual(timed[k - 1].start);
    expect(timed.find((w) => w.i === 3)?.highlight).toBe(true);
  });

  it('drops words that were cut out', () => {
    const w = transcript.words;
    const partial = buildCutList([{ start: w[6].start, end: transcript.durationSec }], transcript, [], opts(), transcript.durationSec);
    expect(mapWordsToOutput(transcript, partial, new Set()).map((x) => x.i)).toEqual([6, 7, 8, 9]);
  });

  it('builds ordered, non-overlapping pages that break at sentence ends', () => {
    const total = Math.round(totalOutputDuration(cuts) * FPS);
    const pages = buildCaptionPages(timed, STYLE_PRESETS.educational, FPS, total);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    for (let k = 0; k < pages.length; k++) {
      expect(pages[k].toFrame).toBeGreaterThan(pages[k].fromFrame);
      if (pages[k + 1]) expect(pages[k].toFrame).toBeLessThanOrEqual(pages[k + 1].fromFrame);
    }
    const firstPageTexts = pages[0].tokens.map((t) => t.text);
    expect(firstPageTexts).not.toContain('Second');
    expect(firstPageTexts).toContain('there');
  });

  it('renders valid SRT and wraps RTL text with embedding marks', () => {
    const srt = buildSrt(timed, false);
    expect(srt).toMatch(/^1\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\n/);
    expect(srt).toContain('Hello there, this is a test.');
    const he = makeTranscript(['שלום', 'לכולם.'], { language: 'he' });
    const heCuts = buildCutList([{ start: 0, end: he.durationSec }], he, [], opts(), he.durationSec);
    const heSrt = buildSrt(mapWordsToOutput(he, heCuts, new Set()), true);
    expect(heSrt).toContain('\u202Bשלום לכולם.\u202C');
  });
});

describe('reviewSampleFrames', () => {
  it('samples intro, middle and a late state of every graphic', () => {
    const graphics = [{ id: 'g', fromFrame: 126, durationInFrames: 199, elements: [{ tracks: [{}, {}] }] }];
    const samples = planReviewSamples({ fps: 30, durationInFrames: 711, overlays: [], graphics });
    const phases = samples.filter((s) => s.graphicId === 'g').map((s) => s.phase).sort();
    expect(phases).toEqual(['final', 'intro', 'mid']);
    const final = samples.find((s) => s.phase === 'final');
    expect(final!.frame).toBeGreaterThan(126 + 199 * 0.9);
    expect(reviewCoverage(graphics, samples).complete).toBe(true);
    expect(reviewSampleFrames({ fps: 30, durationInFrames: 300, overlays: [], graphics: [] })).toEqual([150]);
  });

  it('adds an event frame for a path follower without dropping the late frame', () => {
    const graphics = [{
      id: 'ray',
      fromFrame: 30,
      durationInFrames: 120,
      elements: [{ link: 'follow beam forward', tracks: [{ keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }] }],
    }];
    const samples = planReviewSamples({ fps: 30, durationInFrames: 200, graphics }, { maxFrames: 8 });
    const phases = samples.filter((s) => s.graphicId === 'ray').map((s) => s.phase);
    expect(phases).toContain('final');
    expect(phases).toContain('event');
    const coverage = reviewCoverage(graphics, samples);
    expect(coverage.note).toContain('Generated');
    expect(coverage.note).toContain('Still frames do not prove');
  });

  it('includes a late frame for more graphics than the old cap of eight', () => {
    const graphics = Array.from({ length: 9 }, (_, i) => ({ id: `g${i + 1}`, fromFrame: i * 40, durationInFrames: 30, elements: [{ tracks: i % 2 ? [{}, {}] : [] }] }));
    const samples = planReviewSamples({ fps: 30, durationInFrames: 400, graphics }, { maxFrames: 18 });
    const coverage = reviewCoverage(graphics, samples);
    expect(coverage.complete).toBe(true);
    expect(coverage.reviewed).toBe(9);
  });
});
