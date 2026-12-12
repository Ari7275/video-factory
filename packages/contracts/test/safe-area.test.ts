import { describe, expect, it } from 'vitest';
import {
  CaptionPageSchema,
  STYLE_PRESETS,
  TimelineSchema,
  advanceEm,
  captionRect,
  captionReserve,
  captionStyleGeometry,
  describeSafeAreas,
  formatFractionBox,
  frameClass,
  layoutCaptionPage,
  layoutParagraph,
  layoutTokens,
  measureRun,
  paginateCaptions,
  safeAreas,
  toFractions,
  type EditingStyle,
  type TimedWordLike,
} from '../src';

const FRAMES = { '9:16': { width: 1080, height: 1920 }, '4:5': { width: 1080, height: 1350 }, '1:1': { width: 1080, height: 1080 }, '16:9': { width: 1920, height: 1080 } } as const;
const STYLES: EditingStyle[] = ['educational', 'cinematic', 'minimal', 'energetic'];

/** [font px, 2-line plate top, 1-line plate top, plate bottom, max plate width] in px (plate on, bottom anchor). */
const GOLDEN: Record<string, [number, number, number, number, number]> = {
  '9:16 educational': [67, 1340, 1419, 1536, 950],
  '9:16 cinematic': [48.6, 1394, 1451, 1536, 950],
  '9:16 minimal': [54, 1378, 1442, 1536, 950],
  '9:16 energetic': [77.8, 1309, 1401, 1536, 950],
  '4:5 educational': [50.2, 933, 993, 1080, 950],
  '4:5 cinematic': [36.4, 974, 1017, 1080, 919],
  '4:5 minimal': [40.5, 962, 1010, 1080, 950],
  '4:5 energetic': [58.3, 910, 979, 1080, 950],
  '1:1 educational': [53.6, 816, 879, 972, 950],
  '1:1 cinematic': [38.9, 858, 904, 972, 950],
  '1:1 minimal': [43.2, 846, 897, 972, 950],
  '1:1 energetic': [62.2, 790, 864, 972, 950],
  '16:9 educational': [53.6, 837, 900, 994, 1350],
  '16:9 cinematic': [38.9, 880, 926, 994, 980],
  '16:9 minimal': [43.2, 867, 918, 994, 1089],
  '16:9 energetic': [62.2, 812, 885, 994, 1568],
};

function words(text: string, start = 0, perWord = 0.35): TimedWordLike[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((w, k) => ({ text: w, start: start + k * perWord, end: start + k * perWord + perWord * 0.9 }));
}

describe('frame classes', () => {
  it('uses one threshold for every aspect', () => {
    expect(frameClass(FRAMES['9:16'])).toBe('portrait');
    expect(frameClass(FRAMES['4:5'])).toBe('portrait');
    expect(frameClass(FRAMES['1:1'])).toBe('square');
    expect(frameClass({ width: 1080, height: 1200 })).toBe('square');
    expect(frameClass(FRAMES['16:9'])).toBe('landscape');
  });
});

describe('caption geometry', () => {
  for (const [aspect, frame] of Object.entries(FRAMES)) {
    for (const style of STYLES) {
      it(`plate bounds ${aspect} ${style}`, () => {
        const g = captionStyleGeometry(frame, STYLE_PRESETS[style], true);
        const two = captionRect(frame, g, 2, 'bottom');
        const one = captionRect(frame, g, 1, 'bottom');
        const [font, top2, top1, bottom, width] = GOLDEN[`${aspect} ${style}`]!;
        expect(g.fontPx).toBeCloseTo(font, 0);
        expect(Math.round(two.y)).toBe(top2);
        expect(Math.round(one.y)).toBe(top1);
        expect(Math.round(two.y + two.h)).toBe(bottom);
        expect(Math.round(two.w)).toBe(width);
        // Inside the frame and the side margins.
        expect(two.x).toBeGreaterThanOrEqual(frame.width * 0.04);
        expect(two.x + two.w).toBeLessThanOrEqual(frame.width * 0.96);
      });
    }
  }

  it('sizes landscape educational captions at 4.5 to 5.5% of the height', () => {
    const g = captionStyleGeometry(FRAMES['16:9'], STYLE_PRESETS.educational, false);
    expect(g.fontPx / 1080).toBeGreaterThanOrEqual(0.045);
    expect(g.fontPx / 1080).toBeLessThanOrEqual(0.055);
  });

  it('keeps portrait captions above the platform UI at the bottom', () => {
    for (const style of STYLES) {
      const reserve = captionReserve(FRAMES['9:16'], STYLE_PRESETS[style], true);
      const areas = safeAreas(FRAMES['9:16'], { captions: { preset: STYLE_PRESETS[style], plate: true } });
      const bottomUi = areas.platform.find((r) => r.y > 960)!;
      expect(bottomUi.h / 1920).toBeGreaterThanOrEqual(0.12);
      expect(bottomUi.h / 1920).toBeLessThanOrEqual(0.16);
      expect(reserve.y + reserve.h).toBeLessThanOrEqual(bottomUi.y);
    }
  });

  it('places top and raised anchors where they belong', () => {
    const frame = FRAMES['9:16'];
    const g = captionStyleGeometry(frame, STYLE_PRESETS.educational, true);
    const areas = safeAreas(frame, { captions: { preset: STYLE_PRESETS.educational, plate: true } });
    const topRect = captionRect(frame, g, 2, 'top');
    expect(topRect.y).toBeGreaterThanOrEqual(areas.title.y + areas.title.h);
    const raised = captionRect(frame, g, 1, 'raised');
    expect(raised.y + raised.h).toBeLessThanOrEqual(areas.caption!.y + 0.5);
  });

  it('describes exactly the reserved band in the prompt text', () => {
    for (const [, frame] of Object.entries(FRAMES)) {
      for (const style of STYLES) {
        for (const plate of [true, false]) {
          const preset = STYLE_PRESETS[style];
          const areas = safeAreas(frame, { captions: { preset, plate } });
          const text = describeSafeAreas(areas, frame);
          const r = captionReserve(frame, preset, plate);
          const band = formatFractionBox({ x: r.x / frame.width, y: r.y / frame.height, w: r.w / frame.width, h: r.h / frame.height });
          expect(text).toContain(`Caption band`);
          expect(text).toContain(band);
          expect(toFractions(areas, frame).content.y + toFractions(areas, frame).content.h).toBeCloseTo(r.y / frame.height, 6);
        }
      }
    }
    const off = describeSafeAreas(safeAreas(FRAMES['16:9'], { captions: null }), FRAMES['16:9']);
    expect(off).toContain('Captions are off');
    expect(off).not.toContain('Caption band');
  });
});

describe('text metrics', () => {
  it('reads advance widths from the bundled fonts', () => {
    expect(advanceEm(' ', 'Heebo', 800)).toBeCloseTo(0.25, 2);
    expect(advanceEm(' ', 'Rubik', 800)).toBeCloseTo(0.2, 2);
    expect(advanceEm('W', 'Heebo', 800)).toBeGreaterThan(advanceEm('i', 'Heebo', 800) * 2);
    // Niqqud and bidi controls have no advance.
    expect(advanceEm('ָ', 'Heebo', 800)).toBe(0);
    expect(advanceEm('‏', 'Heebo', 800)).toBe(0);
    // Unloaded weights resolve as the browser does (Rubik 400 -> 500).
    expect(advanceEm('a', 'Rubik', 400)).toBe(advanceEm('a', 'Rubik', 500));
    // Unknown code points fall back to an average instead of zero.
    expect(advanceEm('漢', 'Heebo', 800)).toBeGreaterThan(0.3);
  });

  it('matches widths Chrome measured for the bundled fonts (800, 100 px) within 1.5%', () => {
    // One-off calibration: headless Chrome, @font-face from the same @fontsource WOFF files.
    const CHROME: [string, string, number][] = [
      ['Heebo', 'Photosynthesis converts sunlight', 1513.2],
      ['Heebo', 'INTERNATIONAL COMMUNICATION', 1629.6],
      ['Heebo', 'מהירות האור נשארת זהה לכל צופה', 1517.3],
      ['Heebo', 'שלום world 123', 716.0],
      ['Rubik', 'Photosynthesis converts sunlight', 1749.2],
      ['Rubik', 'INTERNATIONAL COMMUNICATION', 1723.1],
      ['Rubik', 'מהירות האור נשארת זהה לכל צופה', 1510.3],
      ['Rubik', 'The quick brown fox jumps over the lazy dog.', 2269.4],
    ];
    for (const [family, text, px] of CHROME) {
      const measured = measureRun(text, { family, weight: 800, sizePx: 100, lineHeight: 1.18 });
      expect(Math.abs(measured / px - 1)).toBeLessThan(0.015);
    }
  });

  it('measures mixed Hebrew and English per token with the right font', () => {
    const style = { family: 'Heebo', weight: 800, sizePx: 100, lineHeight: 1.18 };
    const mixed = measureRun('שלום world', style);
    expect(mixed).toBeCloseTo(measureRun('שלום', style) + measureRun(' ', style) + measureRun('world', style), 6);
    expect(measureRun('ABC', { ...style, uppercase: true })).toBeCloseTo(measureRun('abc', { ...style, uppercase: true }), 6);
    expect(measureRun('abc', { ...style, family: 'Rubik' })).not.toBeCloseTo(measureRun('abc', style), 1);
  });

  it('breaks caption tokens only between tokens', () => {
    const style = { family: 'Heebo', weight: 800, sizePx: 50, lineHeight: 1.18 };
    const m = layoutTokens(['alpha', 'beta', 'gamma', 'delta'], style, 300, 10);
    expect(m.lines.flat()).toEqual(['alpha', 'beta', 'gamma', 'delta']);
    expect(m.lines.length).toBeGreaterThan(1);
    for (const w of m.lineWidths) expect(w).toBeLessThanOrEqual(300.01);
    expect(layoutTokens(['incomprehensibilities'], style, 100, 0).overflowX).toBe(true);
  });

  it('wraps graphics text with the pre-wrap rule', () => {
    const style = { family: 'Rubik', weight: 700, sizePx: 40, lineHeight: 1.15 };
    const m = layoutParagraph('one two three\nfour', style, 10_000);
    expect(m.lines).toEqual([['one', 'two', 'three'], ['four']]);
    expect(m.height).toBeCloseTo(2 * 40 * 1.15, 6);
    const narrow = layoutParagraph('one two three', style, measureRun('one two', style) + 1);
    expect(narrow.lines).toEqual([['one', 'two'], ['three']]);
    expect(layoutParagraph('supercalifragilistic', style, 50).overflowX).toBe(true);
  });
});

describe('caption pagination', () => {
  const EN = 'photosynthesis converts sunlight into chemical energy and international communication requirements demand pneumonoultramicroscopicsilicovolcanoconiosis awareness worldwide';
  const HE = 'מהירות האור נשארת זהה לכל צופה ולכן הזמן עצמו חייב להתמתח כאשר נעים מהר מספיק ביחס לשעון המעבדה הבינלאומית';

  for (const [aspect, frame] of Object.entries(FRAMES)) {
    for (const style of STYLES) {
      for (const plate of [true, false]) {
        it(`never needs more than two lines: ${aspect} ${style} ${plate ? 'plate' : 'footage'}`, () => {
          for (const text of [EN, HE, `${EN} ${HE}`]) {
            const pages = paginateCaptions(words(text), frame, STYLE_PRESETS[style], plate, { fps: 30, totalFrames: 30 * 120, density: 1.6 });
            expect(pages.flatMap((p) => p.tokens.map((t) => t.text)).join(' ')).toBe(text);
            for (const page of pages) {
              const layout = layoutCaptionPage(page, frame, STYLE_PRESETS[style], plate);
              expect(layout.lines).toBeLessThanOrEqual(2);
              expect(page.layout?.lines).toBe(layout.lines);
              expect(CaptionPageSchema.parse(page)).toEqual(page);
            }
          }
        });
      }
    }
  }

  it('scales a single over-long token instead of clipping it (energetic 9:16)', () => {
    const frame = FRAMES['9:16'];
    const pages = paginateCaptions(words('the pneumonoultramicroscopicsilicovolcanoconiosis case'), frame, STYLE_PRESETS.energetic, true, { fps: 30, totalFrames: 600 });
    const long = pages.find((p) => p.tokens.some((t) => t.text.length > 30))!;
    const layout = layoutCaptionPage(long, frame, STYLE_PRESETS.energetic, true);
    expect(layout.scale).toBeLessThan(1);
    expect(layout.widthPx).toBeLessThanOrEqual(captionStyleGeometry(frame, STYLE_PRESETS.energetic, true).maxContentWidth + 0.5);
    expect(layout.lines).toBeLessThanOrEqual(2);
  });

  it('never lets a page cross a break, even with its closing tail', () => {
    const ws = words('one two three four five six seven eight nine ten', 0, 0.4);
    const breaks = [1.4, 2.6];
    const pages = paginateCaptions(ws, FRAMES['16:9'], STYLE_PRESETS.cinematic, true, { fps: 30, totalFrames: 300, breaks });
    for (const page of pages) {
      for (const b of breaks.map((x) => Math.round(x * 30))) {
        expect(page.fromFrame < b && page.toFrame > b).toBe(false);
      }
    }
    const firstScene = pages.filter((p) => p.fromFrame < 42).flatMap((p) => p.tokens.map((t) => t.text));
    expect(firstScene).toEqual(['one', 'two', 'three', 'four']);
  });

  it('keeps old caption pages (no layout) valid in a timeline', () => {
    const page = { fromFrame: 0, toFrame: 10, tokens: [{ text: 'hi', fromFrame: 0, toFrame: 10, highlight: false }] };
    expect(CaptionPageSchema.parse(page).layout).toBeUndefined();
    expect(layoutCaptionPage(page, FRAMES['9:16'], STYLE_PRESETS.educational, true).anchor).toBe('bottom');
    expect(TimelineSchema.shape.captions.parse({ enabled: true, pages: [page] }).pages[0]!.layout).toBeUndefined();
  });

  it('balances two-line pages', () => {
    const texts = 'time itself must stretch when you move fast enough relative to'.split(' ');
    const page = { fromFrame: 0, toFrame: 10, tokens: texts.map((text) => ({ text, fromFrame: 0, toFrame: 10, highlight: false })) };
    const layout = layoutCaptionPage(page, FRAMES['16:9'], STYLE_PRESETS.educational, true);
    expect(layout.lines).toBe(2);
    expect(Math.abs(layout.tokenLines[0]! - layout.tokenLines[1]!)).toBeLessThanOrEqual(2);
    expect(layout.widthPx).toBeLessThanOrEqual(captionStyleGeometry(FRAMES['16:9'], STYLE_PRESETS.educational, true).maxContentWidth);
  });

  it('shrinks a legacy three-line page instead of clipping a third line', () => {
    const texts = 'photosynthesis converts sunlight into international communication requirements'.split(' ');
    const page = { fromFrame: 0, toFrame: 10, tokens: texts.map((text) => ({ text, fromFrame: 0, toFrame: 10, highlight: false })) };
    const layout = layoutCaptionPage(page, FRAMES['9:16'], STYLE_PRESETS.energetic, true);
    expect(layout.tokenLines.reduce((a, b) => a + b, 0)).toBe(texts.length);
  });
});

describe('hebrew spacing punctuation', () => {
  it('maqaf and sof pasuq have width while niqqud does not', async () => {
    const { advanceEm } = await import('../src/text-metrics');
    expect(advanceEm('־', 'Heebo', 800)).toBeGreaterThan(0);
    expect(advanceEm('׃', 'Heebo', 800)).toBeGreaterThan(0);
    expect(advanceEm('ָ', 'Heebo', 800)).toBe(0);
  });
});
