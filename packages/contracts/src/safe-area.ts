import { captionDensityFor, type StylePreset } from './presets';
import type { CaptionPage } from './timeline';
import { layoutTokens, measureRun, type MeasuredText, type TextStyle } from './text-metrics';

/**
 * The single source of truth for caption geometry and frame safe areas. The renderer
 * (motion-library captions), the Player, the planners' prompt text, the footage and studio pagers
 * and the layout fit pass all derive their numbers from here. All rects are in px unless a function
 * says otherwise.
 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameSpec {
  width: number;
  height: number;
}

export type FrameClass = 'portrait' | 'square' | 'landscape';
export type CaptionAnchor = 'bottom' | 'top' | 'raised';

/**
 * One aspect threshold for everyone. 4:5 and 9:16 are portrait, 1:1 (and near-square sources such
 * as 1080x1200) square, 16:9 landscape.
 */
export function frameClass(f: FrameSpec): FrameClass {
  const r = f.width / Math.max(1, f.height);
  if (r < 0.88) return 'portrait';
  if (r > 1.15) return 'landscape';
  return 'square';
}

/**
 * Frame layout constants (fractions of the frame), chosen per class:
 * - Portrait (Reels/Shorts/TikTok): the platform draws its UI (description, buttons, nav) over the
 *   lowest ~14% and status/tabs over the top ~8%. The caption plate sits on 0.80H, 6% above that UI.
 * - Square feed posts: a thin bottom UI strip (6%); plate bottom at 0.90H.
 * - Landscape (players, broadcast): no overlay UI, keep a title-safe margin; plate bottom at 0.92H,
 *   which also clears the 6% cinematic letterbox bar.
 */
const FRAME_LAYOUT: Record<FrameClass, { side: number; top: number; platformTop: number; platformBottom: number; titleH: number; captionBottom: number }> = {
  portrait: { side: 0.06, top: 0.08, platformTop: 0.08, platformBottom: 0.14, titleH: 0.12, captionBottom: 0.8 },
  square: { side: 0.06, top: 0.06, platformTop: 0, platformBottom: 0.06, titleH: 0.12, captionBottom: 0.9 },
  landscape: { side: 0.05, top: 0.06, platformTop: 0, platformBottom: 0, titleH: 0.14, captionBottom: 0.92 },
};

/** Caption line height multiplier (CSS line-height). */
export const CAPTION_LINE_HEIGHT = 1.18;
/** Caption text weight. */
export const CAPTION_FONT_WEIGHT = 800;
/** Lines of a caption page. The pager never makes more. */
export const CAPTION_MAX_LINES = 2;
/** The longest a caption line may be, in caption font sizes (about 45 to 50 characters). */
const MAX_LINE_EM = 24;
/** Smallest font scale for a single token that is wider than the frame. */
const MIN_TOKEN_SCALE = 0.25;

export interface CaptionStyleGeometry {
  frame: FrameClass;
  fontPx: number;
  lineHeightPx: number;
  /** Plate padding (0 when there is no plate). */
  padX: number;
  padY: number;
  radius: number;
  /** Widest text line in px (excludes the plate padding). */
  maxContentWidth: number;
  maxLines: 2;
  plate: boolean;
  /** Horizontal space each token adds around its own text (margins, plus box padding for boxed presets). */
  tokenGap: number;
  /** Margin of each token on each side. */
  tokenMargin: number;
  /** Horizontal padding of every token (boxed presets keep it on every token so widths never change). */
  tokenPadX: number;
  uppercase: boolean;
  family: string;
  weight: number;
  /** Clearance kept around a caption plate by other content. */
  clearance: number;
}

/**
 * Caption font size, line height, padding and widths for a frame and preset.
 * Font: `fontSizeRatio * min(W, k*H)` with k = 0.6 for portrait and 0.8 otherwise. Portrait 1080x1920
 * is unchanged from earlier versions (educational 67 px = 3.5% of H); 4:5 educational is 50 px (3.7%
 * of H); landscape 1920x1080 and 1:1 educational are 54 px = 5.0% of H (broadcast captions are 4.5
 * to 5.5% of H).
 */
export function captionStyleGeometry(f: FrameSpec, preset: StylePreset, plate: boolean): CaptionStyleGeometry {
  const cls = frameClass(f);
  const L = FRAME_LAYOUT[cls];
  const fontPx = preset.caption.fontSizeRatio * Math.min(f.width, (cls === 'portrait' ? 0.6 : 0.8) * f.height);
  const padX = plate ? fontPx * 0.6 : 0;
  const padY = plate ? fontPx * 0.28 : 0;
  const tokenMargin = fontPx * 0.13;
  const tokenPadX = preset.caption.box ? fontPx * 0.14 : 0;
  const maxPlate = f.width * (1 - 2 * L.side);
  return {
    frame: cls,
    fontPx,
    lineHeightPx: fontPx * CAPTION_LINE_HEIGHT,
    padX,
    padY,
    radius: plate ? fontPx * 0.35 : 0,
    maxContentWidth: Math.max(fontPx * 4, Math.min(maxPlate - 2 * padX, fontPx * MAX_LINE_EM)),
    maxLines: 2,
    plate,
    tokenGap: 2 * tokenMargin + 2 * tokenPadX,
    tokenMargin,
    tokenPadX,
    uppercase: preset.caption.uppercase,
    family: preset.bodyFont,
    weight: CAPTION_FONT_WEIGHT,
    clearance: Math.max(f.height * 0.012, fontPx * 0.25),
  };
}

function captionTextStyle(g: CaptionStyleGeometry, scale = 1): TextStyle {
  return { family: g.family, weight: g.weight, sizePx: g.fontPx * scale, lineHeight: CAPTION_LINE_HEIGHT, uppercase: g.uppercase };
}

function titleRect(f: FrameSpec): Rect {
  const L = FRAME_LAYOUT[frameClass(f)];
  return { x: f.width * L.side, y: f.height * L.top, w: f.width * (1 - 2 * L.side), h: f.height * L.titleH };
}

/**
 * The rect of a caption plate (or the text block when there is no plate), centered horizontally.
 * `widthPx` is the content width; omitted means the widest possible line.
 * - bottom: the plate's bottom edge sits on the class's caption line.
 * - top: below the title safe area.
 * - raised: directly above the reserved bottom caption band.
 */
export function captionRect(f: FrameSpec, g: CaptionStyleGeometry, lines: number, anchor: CaptionAnchor, widthPx?: number): Rect {
  const L = FRAME_LAYOUT[g.frame];
  const w = Math.min(f.width, (widthPx ?? g.maxContentWidth) + 2 * g.padX);
  const h = Math.max(1, lines) * g.lineHeightPx + 2 * g.padY;
  const x = (f.width - w) / 2;
  if (anchor === 'top') {
    const title = titleRect(f);
    return { x, y: title.y + title.h + g.clearance, w, h };
  }
  if (anchor === 'raised') {
    const reserveTop = f.height * L.captionBottom - (CAPTION_MAX_LINES * g.fontPx * CAPTION_LINE_HEIGHT + 2 * g.padY) - g.clearance;
    return { x, y: reserveTop - h, w, h };
  }
  return { x, y: f.height * L.captionBottom - h, w, h };
}

/** Worst case bottom caption: 2 lines at full width, plus clearance on every side. */
export function captionReserve(f: FrameSpec, preset: StylePreset, plate: boolean): Rect {
  const g = captionStyleGeometry(f, preset, plate);
  return expand(captionRect(f, g, CAPTION_MAX_LINES, 'bottom'), g.clearance, f);
}

function expand(r: Rect, m: number, f: FrameSpec): Rect {
  const x = Math.max(0, r.x - m);
  const y = Math.max(0, r.y - m);
  return { x, y, w: Math.min(f.width, r.x + r.w + m) - x, h: Math.min(f.height, r.y + r.h + m) - y };
}

export interface SafeAreas {
  frame: Rect;
  /** Areas platform UI may cover (vertical apps). Empty when platformUi is false or for landscape. */
  platform: Rect[];
  title: Rect;
  /** Where graphics, labels and important marks belong. */
  content: Rect;
  /** Reserved bottom caption band (worst case), or null when captions are off. */
  caption: Rect | null;
  /** The alternative top caption position (worst case), or null when captions are off. */
  captionAlt: Rect | null;
}

export interface SafeAreaOptions {
  captions: { preset: StylePreset; plate: boolean } | null;
  /** Reserve the platform UI margins (vertical and feed apps). Default true. */
  platformUi?: boolean;
}

export function safeAreas(f: FrameSpec, opts: SafeAreaOptions): SafeAreas {
  const cls = frameClass(f);
  const L = FRAME_LAYOUT[cls];
  const { width: W, height: H } = f;
  const platformUi = opts.platformUi !== false;
  const platform: Rect[] = [];
  if (platformUi && L.platformTop > 0) platform.push({ x: 0, y: 0, w: W, h: H * L.platformTop });
  if (platformUi && L.platformBottom > 0) platform.push({ x: 0, y: H * (1 - L.platformBottom), w: W, h: H * L.platformBottom });
  const title = titleRect(f);
  let caption: Rect | null = null;
  let captionAlt: Rect | null = null;
  // Without captions the content area still stops at the platform UI (or a title-safe margin).
  let contentBottom = H * (1 - Math.max(platformUi ? L.platformBottom : 0, L.top));
  if (opts.captions) {
    const g = captionStyleGeometry(f, opts.captions.preset, opts.captions.plate);
    caption = captionReserve(f, opts.captions.preset, opts.captions.plate);
    captionAlt = expand(captionRect(f, g, CAPTION_MAX_LINES, 'top'), g.clearance, f);
    contentBottom = Math.min(contentBottom, caption.y);
  }
  const top = H * L.top;
  return {
    frame: { x: 0, y: 0, w: W, h: H },
    platform,
    title,
    content: { x: W * L.side, y: top, w: W * (1 - 2 * L.side), h: Math.max(H * 0.28, contentBottom - top) },
    caption,
    captionAlt,
  };
}

const frac = (r: Rect, f: FrameSpec): Rect => ({ x: r.x / f.width, y: r.y / f.height, w: r.w / f.width, h: r.h / f.height });

/** The same areas as fractions of the frame (graphics coordinates). */
export function toFractions(a: SafeAreas, f: FrameSpec): SafeAreas {
  return {
    frame: frac(a.frame, f),
    platform: a.platform.map((r) => frac(r, f)),
    title: frac(a.title, f),
    content: frac(a.content, f),
    caption: a.caption ? frac(a.caption, f) : null,
    captionAlt: a.captionAlt ? frac(a.captionAlt, f) : null,
  };
}

/** "x 0.06–0.94, y 0.67–1.00" in frame fractions. Shared by every prompt so the numbers match. */
export function formatFractionBox(r: Rect): string {
  return `x ${r.x.toFixed(2)}–${(r.x + r.w).toFixed(2)}, y ${r.y.toFixed(2)}–${(r.y + r.h).toFixed(2)}`;
}

/** The single prompt text for safe areas (footage and studio planners, both repair prompts). */
export function describeSafeAreas(a: SafeAreas, f: FrameSpec): string {
  const r = toFractions(a, f);
  const parts = [`Frame ${f.width}x${f.height} (${frameClass(f)}). Coordinates are fractions of the frame.`, `Graphic content area: ${formatFractionBox(r.content)}.`];
  if (r.caption) {
    parts.push(
      `Caption band (captions are on: at most two lines, keep graphic text, labels and important marks out of it for the whole animation): ${formatFractionBox(r.caption)}.`,
    );
    if (r.captionAlt) parts.push(`When the lower band is busy a caption page may move to the top position: ${formatFractionBox(r.captionAlt)}.`);
  } else {
    parts.push('Captions are off, so there is no caption band.');
  }
  parts.push(`Title area: ${formatFractionBox(r.title)}.`);
  if (r.platform.length) parts.push(`Social-platform UI margins (keep clear): ${r.platform.map(formatFractionBox).join('; ')}.`);
  return parts.join(' ');
}

export interface CaptionPageLayout {
  /** Lines actually laid out. The pager guarantees at most 2; old timelines may be shrunk to fit. */
  lines: number;
  /** Tokens per line, in logical order. */
  tokenLines: number[];
  /** Widest line in px (content, excluding plate padding), at `fontPx`. */
  widthPx: number;
  anchor: CaptionAnchor;
  rect: Rect;
  /** Font size actually used: smaller than the style size only when one token is wider than the frame. */
  fontPx: number;
  /** fontPx / style fontPx. */
  scale: number;
}

function measureTokens(texts: string[], g: CaptionStyleGeometry, scale: number): MeasuredText {
  return layoutTokens(texts, captionTextStyle(g, scale), g.maxContentWidth, g.tokenGap * scale);
}

/** Line breaks, size and position of one caption page, exactly as the renderer draws it. */
export function layoutCaptionPage(page: Pick<CaptionPage, 'tokens'> & { layout?: { anchor?: CaptionAnchor } | null }, f: FrameSpec, preset: StylePreset, plate: boolean, anchor?: CaptionAnchor): CaptionPageLayout {
  const g = captionStyleGeometry(f, preset, plate);
  const texts = page.tokens.map((t) => t.text);
  let scale = 1;
  let m = measureTokens(texts, g, scale);
  // A single token wider than the line: shrink it instead of clipping it.
  if (m.overflowX) {
    const widest = Math.max(...texts.map((t) => layoutTokens([t], captionTextStyle(g), Number.POSITIVE_INFINITY, g.tokenGap).width));
    scale = Math.max(MIN_TOKEN_SCALE, Math.min(1, g.maxContentWidth / widest));
    m = measureTokens(texts, g, scale);
  }
  // Pages from older timelines may hold more than two lines: shrink a little before allowing a third.
  while (m.lines.length > CAPTION_MAX_LINES && scale > 0.72) {
    scale = Math.max(0.72, scale * 0.94);
    m = measureTokens(texts, g, scale);
  }
  const chosen = anchor ?? page.layout?.anchor ?? 'bottom';
  const scaled = { ...g, lineHeightPx: g.lineHeightPx * scale };
  const lines = Math.max(1, m.lines.length);
  let tokenLines = m.lines.map((l) => l.length);
  let widthPx = m.width;
  // Two lines: balance them (the renderer draws explicit rows, so any split that fits is safe).
  if (lines === 2) {
    const style = captionTextStyle(g, scale);
    const widths = texts.map((t) => measureRun(t, style) + g.tokenGap * scale);
    const total = widths.reduce((a, b) => a + b, 0);
    let first = 0;
    for (let k = 1; k < widths.length; k++) {
      first += widths[k - 1]!;
      const widest = Math.max(first, total - first);
      if (widest <= g.maxContentWidth + 0.01 && widest < widthPx - 0.01) {
        widthPx = widest;
        tokenLines = [k, widths.length - k];
      }
    }
  }
  return {
    lines,
    tokenLines,
    widthPx,
    anchor: chosen,
    rect: captionRect(f, scaled, lines, chosen, widthPx),
    fontPx: g.fontPx * scale,
    scale,
  };
}

/** A word on the output clock. Extra fields from the footage transcript are optional. */
export interface TimedWordLike {
  text: string;
  start: number;
  end: number;
  highlight?: boolean;
  confidence?: number | null;
  /** False when the word's own timestamps cannot drive word-by-word highlighting. */
  reliable?: boolean;
}

export interface PaginateOptions {
  fps: number;
  totalFrames: number;
  /** Words per page multiplier; default captionDensityFor(frame). */
  density?: number;
  /** Times (seconds) a page must never cross, such as studio scene boundaries. */
  breaks?: number[];
  /**
   * Words with `confidence: null` (no recognizer score): 'phrase' shows the page as one phrase
   * without word highlighting (footage transcripts, the pre-Phase-7 rule); 'words' keeps word-by-word
   * timing (studio narration, whose timing is synthetic but trusted). Default 'words'.
   */
  unknownConfidence?: 'phrase' | 'words';
}

const STRIP_PUNCT = /[.,;:،؛]+$/u;
const SENTENCE_END = /[.!?…׃]["'”״)]*$/u;
const CLAUSE_END = /[,;:،؛]$/u;

/** Caption token text: trailing punctuation removed (case is applied by the renderer). */
export function captionTokenText(text: string): string {
  return text.replace(STRIP_PUNCT, '');
}

/**
 * Splits timed words into caption pages. Breaks at sentence ends, long pauses, clause ends after the
 * preset's soft size, the preset's hard size, any `breaks` time, and whenever the page would need a
 * third line when measured with the real font. A single word that is too wide gets its own page
 * (the renderer scales it down). Page frames never cross a break.
 */
export function paginateCaptions(words: TimedWordLike[], f: FrameSpec, preset: StylePreset, plate: boolean, opts: PaginateOptions): CaptionPage[] {
  const { fps, totalFrames } = opts;
  const g = captionStyleGeometry(f, preset, plate);
  const density = opts.density ?? captionDensityFor(f.width, f.height);
  const softWords = Math.max(2, Math.round(preset.caption.maxWordsPerPage * density));
  const hardWords = Math.max(softWords + 3, Math.round(softWords * 1.8));
  const softChars = Math.round(preset.caption.maxCharsPerPage * density);
  const hardChars = Math.round(softChars * 1.7);
  const breaks = [...(opts.breaks ?? [])].filter(Number.isFinite).sort((a, b) => a - b);
  const sceneOf = (w: TimedWordLike) => {
    const mid = (w.start + w.end) / 2;
    let k = 0;
    while (k < breaks.length && breaks[k]! <= mid) k++;
    return k;
  };
  const usable = words.filter((w) => captionTokenText(w.text).trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
  const groups: TimedWordLike[][] = [];
  let cur: TimedWordLike[] = [];
  let chars = 0;
  const flush = () => {
    if (cur.length) groups.push(cur);
    cur = [];
    chars = 0;
  };
  const fitsTwoLines = (group: TimedWordLike[]) => measureTokens(group.map((w) => captionTokenText(w.text)), g, 1).lines.length <= CAPTION_MAX_LINES;
  for (const w of usable) {
    const len = w.text.length + (cur.length ? 1 : 0);
    if (cur.length) {
      const last = cur[cur.length - 1]!;
      const hard = cur.length >= hardWords || chars + len > hardChars;
      const sentence = SENTENCE_END.test(last.text);
      const pause = w.start - last.end > 0.45;
      const clause = CLAUSE_END.test(last.text) && (cur.length >= softWords || chars >= softChars);
      const scene = sceneOf(w) !== sceneOf(last);
      if (hard || sentence || pause || clause || scene || !fitsTwoLines([...cur, w])) flush();
    }
    cur.push(w);
    chars += w.text.length + (cur.length > 1 ? 1 : 0);
    if (SENTENCE_END.test(w.text)) flush();
  }
  flush();

  const breakFrames = breaks.map((b) => Math.round(b * fps));
  const pages: CaptionPage[] = groups.map((group) => {
    const known = group.map((w) => w.confidence).filter((c): c is number => typeof c === 'number');
    const reliable = group.filter((w) => w.reliable !== false).length / group.length >= 0.6;
    const unscored = known.length === 0 && opts.unknownConfidence === 'phrase';
    const phrase = !reliable || unscored || (known.length > 0 && known.reduce((a, b) => a + b, 0) / known.length < 0.55);
    const fromFrame = Math.round(group[0]!.start * fps);
    const toFrame = Math.round(group[group.length - 1]!.end * fps);
    const tokens = group.map((w) => ({
      text: captionTokenText(w.text),
      fromFrame: phrase ? fromFrame : Math.round(w.start * fps),
      toFrame: phrase ? Math.max(toFrame, fromFrame + 1) : Math.max(Math.round(w.end * fps), Math.round(w.start * fps) + 1),
      highlight: phrase ? false : !!w.highlight,
    }));
    return { fromFrame, toFrame, tokens };
  });
  // Close small gaps between pages to avoid flicker, keep pages ordered, and never cross a break.
  for (let k = 0; k < pages.length; k++) {
    const p = pages[k]!;
    const next = pages[k + 1];
    if (next) {
      if (next.fromFrame <= p.fromFrame) next.fromFrame = p.fromFrame + 1;
      const gap = next.fromFrame - p.toFrame;
      p.toFrame = gap < fps * 0.6 ? next.fromFrame : p.toFrame + Math.round(fps * 0.25);
      p.toFrame = Math.min(p.toFrame, next.fromFrame);
    } else {
      p.toFrame = Math.min(totalFrames, p.toFrame + Math.round(fps * 0.4));
    }
    const wall = breakFrames.find((b) => b > p.fromFrame);
    if (wall !== undefined) p.toFrame = Math.min(p.toFrame, wall);
    p.toFrame = Math.max(p.toFrame, p.fromFrame + 1);
    for (const t of p.tokens) {
      t.toFrame = Math.min(t.toFrame, p.toFrame);
      t.fromFrame = Math.min(t.fromFrame, t.toFrame - 1);
    }
  }
  return pages
    .filter((p) => p.fromFrame < totalFrames)
    .map((p) => {
      const lines = layoutCaptionPage(p, f, preset, plate).lines;
      return { ...p, layout: { anchor: 'bottom' as const, lines: lines <= 1 ? 1 : 2 } };
    });
}
