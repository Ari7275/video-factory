import { blankElement, type GraphicElement, type GraphicTrack, type Timeline, type TimelineGraphic } from '@vf/contracts';

/**
 * Fixture timelines for the motion engine. The subjects live only in this data.
 * Nothing here is special-cased by the renderer.
 */

const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const TRAIN = '#2563eb';
const BALL = '#f59e0b';
const LIGHT = '#fde68a';
const MIRROR = '#cbd5e1';
const PLATFORM = '#334155';

function keys(prop: GraphicTrack['prop'], points: Array<[number, number]>, ease: GraphicTrack['keys'][number]['ease'] = 'easeInOut'): GraphicTrack {
  return { prop, keys: points.map(([t, v]) => ({ t, v, ease })) };
}

function el(partial: Pick<GraphicElement, 'id' | 'type'> & Partial<GraphicElement>): GraphicElement {
  return blankElement(partial);
}

function scene(
  id: string,
  fromFrame: number,
  durationInFrames: number,
  elements: GraphicElement[],
  color = '#0b1220',
  background: TimelineGraphic['background'] = 'solid',
): TimelineGraphic {
  return { id, fromFrame, durationInFrames, background, color, elements };
}

function base(over: Partial<Timeline> & Pick<Timeline, 'title' | 'durationInFrames' | 'graphics'>): Timeline {
  const seconds = over.durationInFrames / (over.fps ?? 30);
  return {
    version: 2,
    fps: 30,
    width: 1280,
    height: 720,
    aspectRatio: '16:9',
    language: 'en',
    direction: 'ltr',
    style: 'educational',
    intensity: 'balanced',
    colorGrade: 'none',
    styleLook: false,
    videoSrc: '',
    sourceWidth: 1280,
    sourceHeight: 720,
    fit: 'cover',
    focusX: 0.5,
    focusY: 0.5,
    cuts: [{ srcStart: 0, srcEnd: seconds, outStart: 0 }],
    zooms: [],
    drift: false,
    overlays: [],
    layout: 'single',
    transition: { style: 'none', fadeInOut: false },
    soundEffects: [],
    captions: { enabled: false, pages: [] },
    showProgressBar: false,
    ...over,
  };
}

function train(id: string, x: number, y: number, tracks: GraphicTrack[] = []): GraphicElement[] {
  return [
    el({ id, type: 'group', x, y, w: 0.34, h: 0.16, tracks }),
    el({ id: `${id}-body`, parent: id, type: 'rect', x: 0, y: 0.15, w: 1, h: 0.62, fill: TRAIN, radius: 0.02 }),
    el({ id: `${id}-win`, parent: id, type: 'rect', x: 0.55, y: 0.28, w: 0.28, h: 0.32, fill: '#dbeafe', radius: 0.01 }),
    el({ id: `${id}-w1`, parent: id, type: 'ellipse', x: 0.12, y: 0.68, w: 0.16, h: 0.32, fill: '#0f172a' }),
    el({ id: `${id}-w2`, parent: id, type: 'ellipse', x: 0.7, y: 0.68, w: 0.16, h: 0.32, fill: '#0f172a' }),
  ];
}

/** Educational film about special relativity, built only from generic primitives. */
export function relativityTimeline(videoSrc: string): Timeline {
  const fps = 30;
  const title = scene('title', 0, 4 * fps, [
    el({ id: 'kicker', type: 'text', x: 0.08, y: 0.28, w: 0.84, h: 0.08, text: 'A diagram, not a template', fill: '#38bdf8', fontSize: 0.028, weight: 600 }),
    el({ id: 'h', type: 'text', x: 0.08, y: 0.38, w: 0.84, h: 0.16, text: 'Special relativity', fill: INK, fontSize: 0.09, weight: 800, tracks: [keys('opacity', [[0, 0], [0.2, 1]], 'easeOut'), keys('y', [[0, 0.42], [0.25, 0.38]])] }),
    el({ id: 'sub', type: 'text', x: 0.14, y: 0.58, w: 0.72, h: 0.1, text: 'The speed of light is the same for every observer.', fill: MUTED, fontSize: 0.034, weight: 500 }),
  ]);

  const ball = scene('ball', 4 * fps, 6 * fps, [
    el({ id: 'h1', type: 'text', x: 0.06, y: 0.06, w: 0.4, h: 0.08, text: 'Inside the train', fill: INK, fontSize: 0.034, align: 'start' }),
    el({ id: 'h2', type: 'text', x: 0.06, y: 0.5, w: 0.5, h: 0.08, text: 'From the platform', fill: INK, fontSize: 0.034, align: 'start' }),
    ...train('t1', 0.28, 0.16),
    el({ id: 'b1', parent: 't1', type: 'ellipse', x: 0.2, y: 0.28, w: 0.16, h: 0.34, fill: BALL, tracks: [keys('x', [[0.1, 0.15], [0.9, 0.72]])] }),
    el({ id: 'p1', type: 'rect', x: 0.06, y: 0.4, w: 0.88, h: 0.012, fill: PLATFORM }),
    ...train('t2', 0.06, 0.6, [keys('x', [[0.05, 0.06], [0.95, 0.48]])]),
    el({ id: 'b2', parent: 't2', type: 'ellipse', x: 0.15, y: 0.28, w: 0.16, h: 0.34, fill: BALL, tracks: [keys('x', [[0.1, 0.12], [0.9, 0.74]])] }),
    el({ id: 'p2', type: 'rect', x: 0.06, y: 0.84, w: 0.88, h: 0.012, fill: PLATFORM }),
    el({ id: 'cap', type: 'text', x: 0.06, y: 0.9, w: 0.88, h: 0.08, text: 'The ball’s speed adds to the train’s speed.', fill: MUTED, fontSize: 0.03, align: 'start' }),
  ]);

  const light = scene('light', 10 * fps, 6 * fps, [
    el({ id: 'lh', type: 'text', x: 0.06, y: 0.05, w: 0.88, h: 0.1, text: 'Now replace the ball with a beam of light', fill: INK, fontSize: 0.04, align: 'start' }),
    el({ id: 'l1', type: 'text', x: 0.06, y: 0.18, w: 0.3, h: 0.06, text: 'Inside', fill: MUTED, fontSize: 0.026, align: 'start' }),
    ...train('lt1', 0.2, 0.24),
    el({ id: 'beam1', parent: 'lt1', type: 'rect', x: 0.18, y: 0.4, w: 0.02, h: 0.14, fill: LIGHT, tracks: [keys('w', [[0.15, 0.02], [0.75, 0.78]], 'easeOut')] }),
    el({ id: 'l2', type: 'text', x: 0.06, y: 0.5, w: 0.4, h: 0.06, text: 'From the platform', fill: MUTED, fontSize: 0.026, align: 'start' }),
    ...train('lt2', 0.08, 0.58, [keys('x', [[0.1, 0.08], [0.9, 0.4]])]),
    el({ id: 'beam2', parent: 'lt2', type: 'rect', x: 0.18, y: 0.4, w: 0.02, h: 0.14, fill: LIGHT, tracks: [keys('w', [[0.15, 0.02], [0.75, 0.78]], 'easeOut')] }),
    el({ id: 'lcap', type: 'text', x: 0.06, y: 0.88, w: 0.88, h: 0.08, text: 'The beam does not go faster. Light’s speed stays the same.', fill: MUTED, fontSize: 0.03, align: 'start' }),
  ]);

  const clocks = scene('clocks', 16 * fps, 7 * fps, [
    el({ id: 'ch', type: 'text', x: 0.06, y: 0.04, w: 0.88, h: 0.08, text: 'A light clock in two frames', fill: INK, fontSize: 0.04, align: 'start' }),
    el({ id: 'c1', type: 'group', x: 0.06, y: 0.16, w: 0.4, h: 0.68 }),
    el({ id: 'c1l', parent: 'c1', type: 'text', x: 0, y: 0, w: 1, h: 0.12, text: 'Stationary', fill: INK, fontSize: 0.03 }),
    el({ id: 'c1a', parent: 'c1', type: 'rect', x: 0.3, y: 0.18, w: 0.4, h: 0.03, fill: MIRROR }),
    el({ id: 'c1b', parent: 'c1', type: 'rect', x: 0.3, y: 0.78, w: 0.4, h: 0.03, fill: MIRROR }),
    el({ id: 'c1p', parent: 'c1', type: 'path', x: 0.15, y: 0.2, w: 0.7, h: 0.58, path: 'M50 8 L50 92', stroke: '#38bdf8', strokeWidth: 0.004, fill: null, tracks: [keys('draw', [[0, 0], [0.45, 1], [1, 1]])] }),
    el({
      id: 'c1d',
      parent: 'c1',
      type: 'ellipse',
      x: 0.42,
      y: 0.2,
      w: 0.12,
      h: 0.08,
      fill: LIGHT,
      tracks: [keys('y', [[0, 0.2], [0.45, 0.74], [0.9, 0.2]])],
    }),
    el({ id: 'c2', type: 'group', x: 0.54, y: 0.16, w: 0.4, h: 0.68, tracks: [keys('x', [[0, 0.5], [1, 0.58]], 'linear')] }),
    el({ id: 'c2l', parent: 'c2', type: 'text', x: 0, y: 0, w: 1, h: 0.12, text: 'Moving', fill: INK, fontSize: 0.03 }),
    el({ id: 'c2a', parent: 'c2', type: 'rect', x: 0.3, y: 0.18, w: 0.4, h: 0.03, fill: MIRROR }),
    el({ id: 'c2b', parent: 'c2', type: 'rect', x: 0.3, y: 0.78, w: 0.4, h: 0.03, fill: MIRROR }),
    el({ id: 'c2p', parent: 'c2', type: 'path', x: 0.05, y: 0.18, w: 0.9, h: 0.62, path: 'M20 10 L80 90 L20 10', stroke: '#fbbf24', strokeWidth: 0.004, fill: null, tracks: [keys('draw', [[0, 0], [0.9, 1]])] }),
    el({
      id: 'c2d',
      parent: 'c2',
      type: 'ellipse',
      x: 0.2,
      y: 0.2,
      w: 0.12,
      h: 0.08,
      fill: LIGHT,
      tracks: [keys('x', [[0, 0.18], [0.45, 0.7], [0.9, 0.18]], 'linear'), keys('y', [[0, 0.2], [0.45, 0.74], [0.9, 0.2]], 'linear')],
    }),
    el({ id: 'ccap', type: 'text', x: 0.06, y: 0.88, w: 0.88, h: 0.08, text: 'The moving beam travels a longer diagonal between the same mirrors.', fill: MUTED, fontSize: 0.028, align: 'start' }),
  ]);

  const end = scene('end', 23 * fps, 5 * fps, [
    el({ id: 'e1', type: 'text', x: 0.1, y: 0.22, w: 0.8, h: 0.1, text: 'Same light speed. Longer path.', fill: INK, fontSize: 0.04, tracks: [keys('opacity', [[0, 0], [0.2, 1]])] }),
    el({ id: 'e2', type: 'text', x: 0.1, y: 0.36, w: 0.8, h: 0.1, text: 'So the moving clock ticks slower.', fill: MUTED, fontSize: 0.036, tracks: [keys('opacity', [[0.15, 0], [0.4, 1]])] }),
    el({ id: 'e3', type: 'text', x: 0.1, y: 0.5, w: 0.8, h: 0.14, text: 'Time dilation', fill: '#38bdf8', fontSize: 0.08, weight: 800, tracks: [keys('opacity', [[0.35, 0], [0.55, 1]], 'easeOut'), keys('scale', [[0.35, 0.92], [0.55, 1]], 'spring')] }),
    el({ id: 'e4', type: 'math', x: 0.16, y: 0.68, w: 0.68, h: 0.12, text: 'Δt = γ Δt_0', fill: INK, fontSize: 0.05, tracks: [keys('opacity', [[0.5, 0], [0.75, 1]])] }),
  ]);

  return base({
    title: 'Special relativity',
    durationInFrames: 28 * fps,
    videoSrc,
    graphics: [title, ball, light, clocks, end],
  });
}

/** An unrelated subject, to show the same primitives are not physics-specific. */
export function waterCycleTimeline(videoSrc: string): Timeline {
  const fps = 30;
  const graphic = scene('water', 0, 16 * fps, [
    el({ id: 'title', type: 'text', x: 0.06, y: 0.05, w: 0.5, h: 0.1, text: 'The water cycle', fill: INK, fontSize: 0.06, align: 'start', weight: 800 }),
    el({ id: 'sun', type: 'ellipse', x: 0.78, y: 0.08, w: 0.14, h: 0.2, fill: '#fbbf24', tracks: [keys('scale', [[0, 0.8], [0.2, 1]], 'spring')] }),
    el({ id: 'lake', type: 'ellipse', x: 0.08, y: 0.72, w: 0.36, h: 0.16, fill: '#0284c7' }),
    el({ id: 'vapor', type: 'particles', x: 0.12, y: 0.28, w: 0.28, h: 0.42, fill: '#bae6fd', values: [18, -1], seed: 7 }),
    el({ id: 'up', type: 'arrow', x: 0.42, y: 0.7, w: 0.02, h: -0.28, fill: '#7dd3fc', strokeWidth: 0.004, tracks: [keys('draw', [[0.05, 0], [0.4, 1]])] }),
    el({ id: 'evap', type: 'text', x: 0.46, y: 0.5, w: 0.22, h: 0.08, text: 'Evaporation', fill: MUTED, fontSize: 0.026, align: 'start' }),
    el({ id: 'cloud', type: 'ellipse', x: 0.48, y: 0.18, w: 0.22, h: 0.12, fill: '#e2e8f0' }),
    el({ id: 'cloud2', type: 'ellipse', x: 0.58, y: 0.2, w: 0.2, h: 0.12, fill: '#f8fafc' }),
    el({ id: 'rain', type: 'particles', x: 0.5, y: 0.34, w: 0.28, h: 0.36, fill: '#38bdf8', values: [22, 1], seed: 3 }),
    el({ id: 'down', type: 'text', x: 0.78, y: 0.48, w: 0.18, h: 0.08, text: 'Rain', fill: MUTED, fontSize: 0.028, align: 'start' }),
    el({ id: 'chartLabel', type: 'text', x: 0.62, y: 0.62, w: 0.32, h: 0.06, text: 'Where the water is', fill: MUTED, fontSize: 0.022, align: 'start' }),
    el({
      id: 'chart',
      type: 'chart',
      x: 0.62,
      y: 0.68,
      w: 0.32,
      h: 0.22,
      fill: '#38bdf8',
      values: [70, 5, 25],
      labels: ['Ocean', 'Air', 'Ice'],
    }),
  ]);
  return base({ title: 'The water cycle', durationInFrames: 16 * fps, videoSrc, graphics: [graphic] });
}

/** Hebrew and mixed-language captions over an otherwise untouched frame. */
export function hebrewCaptionTimeline(videoSrc: string): Timeline {
  const fps = 30;
  const page = (from: number, to: number, words: Array<[string, number, number]>) => ({
    fromFrame: from,
    toFrame: to,
    tokens: words.map(([text, a, b]) => ({ text, fromFrame: a, toFrame: b, highlight: false })),
  });
  return base({
    title: 'כתוביות',
    durationInFrames: 5 * fps,
    width: 1080,
    height: 1920,
    aspectRatio: '9:16',
    language: 'he',
    direction: 'rtl',
    sourceWidth: 1080,
    sourceHeight: 1920,
    videoSrc,
    graphics: [
      scene(
        'he',
        0,
        5 * fps,
        [
          el({ id: 'ht', type: 'text', x: 0.08, y: 0.18, w: 0.84, h: 0.18, text: 'שלום, זה סרטון\nבלי אדם במסך', fill: INK, fontSize: 0.064, dir: 'rtl', weight: 800 }),
          el({ id: 'hs', type: 'text', x: 0.1, y: 0.4, w: 0.8, h: 0.08, text: 'Mixed: Hello עולם 2026', fill: INK, fontSize: 0.034, dir: 'auto' }),
        ],
        '#111827',
        'dim',
      ),
    ],
    captions: {
      enabled: true,
      pages: [
        page(8, 70, [
          ['שלום', 8, 28],
          ['עולם', 28, 50],
          ['יפה', 50, 70],
        ]),
        page(75, 140, [
          ['Hello', 75, 95],
          ['עולם', 95, 115],
          ['2026', 115, 140],
        ]),
      ],
    },
  });
}
