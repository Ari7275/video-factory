import { DEFAULT_GENERATION_SETTINGS, STYLE_PRESETS, captionReserve, layoutCaptionPage, type StudioSection } from '@vf/contracts';
import { describe, expect, it } from 'vitest';
import { compositionSafeAreas, formatSafeAreas } from '../src/planning/layout';
import { compileStudioTimeline } from '../src/studio/compile';
import { planStudioLocal } from '../src/studio/local-plan';
import { buildCaptionPages } from '../src/timeline/captions';

const section = (id: string, text: string): StudioSection => ({ id, assetId: null, page: null, heading: null, text, startSec: null, endSec: null });

const SCENES = [
  'Photosynthesis converts sunlight into chemical energy inside every green leaf on the planet.',
  'International communication requirements demand careful coordination between many organisations.',
  'Short closing line.',
];

function studioPlan(captions?: boolean) {
  return planStudioLocal({
    title: 'Energy',
    sections: SCENES.map((text, k) => section(`s${k + 1}`, text)),
    language: 'en',
    targetDurationSec: 30,
    narration: 'system',
    mode: 'document',
    music: false,
    captions,
  }).plan;
}

describe('studio captions', () => {
  it('honors the captions switch: Off means no burned-in captions, the SRT sidecar remains', () => {
    const plan = studioPlan();
    const settings = { ...DEFAULT_GENERATION_SETTINGS, operations: { ...DEFAULT_GENERATION_SETTINGS.operations, captions: 'off' as const } };
    const compiled = compileStudioTimeline({ plan, settings });
    expect(compiled.timeline.captions.enabled).toBe(false);
    expect(compiled.timeline.captions.pages).toEqual([]);
    expect(compiled.srt).toContain('Photosynthesis');
  });

  it('drops the captions operation from a local plan when the switch is Off', () => {
    expect(studioPlan(false).operations).not.toContain('captions');
    expect(studioPlan().operations).toContain('captions');
    const compiled = compileStudioTimeline({ plan: studioPlan(false), settings: DEFAULT_GENERATION_SETTINGS });
    expect(compiled.timeline.captions.enabled).toBe(false);
  });

  for (const aspectRatio of ['9:16', '16:9'] as const) {
    for (const style of ['energetic', 'educational'] as const) {
      it(`pages never cross scene boundaries and fit two lines (${aspectRatio} ${style})`, () => {
        const plan = studioPlan();
        const settings = { ...DEFAULT_GENERATION_SETTINGS, aspectRatio, style };
        const { timeline, timings } = compileStudioTimeline({ plan, settings });
        expect(timeline.captions.enabled).toBe(true);
        const walls = timings.scenes.slice(1).map((s) => Math.round(s.startSec * timeline.fps));
        for (const page of timeline.captions.pages) {
          for (const wall of walls) expect(page.fromFrame < wall && page.toFrame > wall).toBe(false);
          const layout = layoutCaptionPage(page, timeline, STYLE_PRESETS[style], true);
          expect(layout.lines).toBeLessThanOrEqual(2);
          expect(page.layout).toMatchObject({ anchor: 'bottom' });
        }
        // Each scene's words stay on that scene's pages.
        const bounds = [0, ...walls, Number.POSITIVE_INFINITY];
        plan.scenes.forEach((scene, k) => {
          const own = timeline.captions.pages.filter((p) => p.fromFrame >= bounds[k]! && p.toFrame <= bounds[k + 1]!).flatMap((p) => p.tokens.map((t) => t.text));
          expect(own.join(' ')).toBe(scene.spokenText.split(/\s+/).map((w) => w.replace(/[.,;:]+$/, '')).join(' '));
        });
      });
    }
  }

  it('follows the preset size: energetic pages are shorter than cinematic ones', () => {
    const plan = studioPlan();
    const count = (style: 'energetic' | 'cinematic') =>
      compileStudioTimeline({ plan, settings: { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '9:16', style } }).timeline.captions.pages.length;
    expect(count('energetic')).toBeGreaterThan(count('cinematic'));
  });
});

describe('footage captions', () => {
  it('measures pages on the output frame without a plate', () => {
    const text = 'international communication requirements demand pneumonoultramicroscopicsilicovolcanoconiosis awareness from everyone involved today';
    const words = text.split(' ').map((w, k) => ({ i: k, text: w, start: k * 0.3, end: k * 0.3 + 0.28, highlight: false, confidence: 0.9, reliable: true }));
    const frame = { width: 1080, height: 1920 };
    const pages = buildCaptionPages(words, STYLE_PRESETS.energetic, 30, 300, 1, frame, false);
    for (const page of pages) expect(layoutCaptionPage(page, frame, STYLE_PRESETS.energetic, false).lines).toBeLessThanOrEqual(2);
    expect(pages.flatMap((p) => p.tokens.map((t) => t.text)).join(' ')).toBe(text);
  });
});

describe('layout.ts safe areas', () => {
  it('uses exactly the worst-case two-line caption plate plus clearance as the caption band', () => {
    for (const [w, h] of [[1080, 1920], [1920, 1080], [1080, 1080], [1080, 1350]] as const) {
      const frame = { width: w, height: h };
      for (const style of ['educational', 'energetic', 'minimal', 'cinematic'] as const) {
        for (const plate of [true, false]) {
          const areas = compositionSafeAreas(w, h, true, { style, plate });
          const reserve = captionReserve(frame, STYLE_PRESETS[style], plate);
          expect(areas.caption.y).toBeCloseTo(reserve.y / h, 9);
          expect(areas.caption.y + areas.caption.h).toBeCloseTo((reserve.y + reserve.h) / h, 9);
          expect(areas.graphic.y + areas.graphic.h).toBeCloseTo(reserve.y / h, 9);
        }
      }
      // Without a style the band is the most conservative one (energetic, with a plate).
      const worst = captionReserve(frame, STYLE_PRESETS.energetic, true);
      expect(compositionSafeAreas(w, h, true).caption.y).toBeCloseTo(worst.y / h, 9);
    }
  });

  it('keeps the portrait band above the platform UI and the text formatter in sync', () => {
    const areas = compositionSafeAreas(1080, 1920, true, { style: 'educational', plate: true });
    expect(areas.caption.y + areas.caption.h).toBeLessThanOrEqual(areas.social.y + 1e-9);
    expect(formatSafeAreas(areas, true)).toContain(`y ${areas.caption.y.toFixed(2)}`);
    const off = compositionSafeAreas(1080, 1920, false);
    expect(off.caption.y).toBeGreaterThan(0.8);
  });
});

describe('review fixes', () => {
  const words = ['one', 'two', 'three', 'four'].map((text, k) => ({ i: k, text, start: k * 0.3, end: k * 0.3 + 0.25, highlight: k === 1, confidence: null, reliable: true }));

  it('footage words without a recognizer score show as a phrase, as before', () => {
    const [page] = buildCaptionPages(words, STYLE_PRESETS.energetic, 30, 300, 1, { width: 1080, height: 1920 }, false);
    expect(page!.tokens.every((t) => t.fromFrame === page!.fromFrame && !t.highlight)).toBe(true);
  });

  it('studio words keep word-by-word timing', () => {
    const out = compileStudioTimeline({ plan: studioPlan(), settings: DEFAULT_GENERATION_SETTINGS });
    const page = out.timeline.captions.pages.find((p) => p.tokens.length > 1)!;
    expect(new Set(page.tokens.map((t) => t.fromFrame)).size).toBeGreaterThan(1);
  });

  it('the page rect width matches the balanced line width', () => {
    const tokens = 'alpha beta gamma delta epsilon zeta eta theta iota'.split(' ').map((text) => ({ text, fromFrame: 0, toFrame: 10, highlight: false }));
    const l = layoutCaptionPage({ tokens }, { width: 1080, height: 1920 }, STYLE_PRESETS.educational, true);
    expect(l.lines).toBe(2);
    // Plate padding is 0.6 font sizes on each side.
    expect(l.rect.w - l.widthPx).toBeCloseTo(2 * 0.6 * l.fontPx, 5);
  });
});
