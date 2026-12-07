import { blankElement, type GraphicElement, type Timeline, type TimelineGraphic } from '@vf/contracts';

/**
 * Deterministic scenes for visual inspection. Nothing here is special-cased by the renderer.
 * These timelines are not used by the production editor.
 */

const linear = (prop: GraphicElement['tracks'][number]['prop'], a: number, b: number): GraphicElement['tracks'] => [
  { prop, keys: [{ t: 0, v: a, ease: 'linear' }, { t: 1, v: b, ease: 'easeInOut' }] },
];

function scene(
  id: string,
  elements: GraphicElement[],
  look: TimelineGraphic['look'],
  background: TimelineGraphic['background'] = 'solid',
  color: string | null = null,
): TimelineGraphic {
  return { id, fromFrame: 0, durationInFrames: 90, background, color, look, elements, label: id };
}

function base(title: string, graphics: TimelineGraphic[], patch: Partial<Timeline> = {}): Timeline {
  return {
    version: 2,
    fps: 30,
    width: 1080,
    height: 1920,
    durationInFrames: 90,
    aspectRatio: '9:16',
    language: 'en',
    direction: 'ltr',
    style: 'educational',
    intensity: 'balanced',
    colorGrade: 'none',
    styleLook: false,
    title,
    videoSrc: '',
    sourceWidth: 1080,
    sourceHeight: 1920,
    fit: 'contain',
    focusX: 0.5,
    focusY: 0.5,
    cuts: [{ srcStart: 0, srcEnd: 3, outStart: 0 }],
    zooms: [],
    drift: false,
    overlays: [],
    layout: 'single',
    transition: { style: 'none', fadeInOut: false },
    soundEffects: [],
    captions: { enabled: false, pages: [] },
    showProgressBar: false,
    graphics,
    ...patch,
  };
}

export function showcaseTimelines(): Timeline[] {
  const car = blankElement({ id: 'car', type: 'object', asset: 'car', x: 0.12, y: 0.42, w: 0.34, h: 0.16, fill: '#b45309', tracks: linear('x', 0.12, 0.52) });
  const label = blankElement({ id: 'lab', type: 'text', text: 'Same speed', x: 0, y: 0, w: 0.28, h: 0.06, fontSize: 0.032, fill: '#1c1917', link: 'label car roof 0 -0.02 s' });
  const ray = blankElement({ id: 'ray', type: 'path', x: 0.12, y: 0.28, w: 0.76, h: 0.2, path: 'M0 80 C30 80 40 20 100 20', stroke: '#0369a1', strokeWidth: 0.008, fill: null });
  const photon = blankElement({
    id: 'photon',
    type: 'ellipse',
    x: 0,
    y: 0,
    w: 0.035,
    h: 0.02,
    fill: '#f59e0b',
    link: 'follow ray forward',
    tracks: linear('along', 0, 1),
  });
  const left = blankElement({ id: 'left', type: 'object', asset: 'car', x: 0.08, y: 0.38, w: 0.36, h: 0.16, fill: '#0369a1' });
  const right = blankElement({ id: 'right', type: 'object', asset: 'car', x: 0.56, y: 0.38, w: 0.36, h: 0.16, fill: '#b45309' });
  const eq = blankElement({ id: 'eq', type: 'text', text: 'v = d / t', x: 0.2, y: 0.62, w: 0.6, h: 0.08, fontSize: 0.04, fill: '#0f172a' });
  const a = blankElement({ id: 'a', type: 'rect', x: 0.1, y: 0.34, w: 0.22, h: 0.12, fill: '#0f766e', radius: 0.02 });
  const b = blankElement({ id: 'b', type: 'rect', x: 0.4, y: 0.34, w: 0.22, h: 0.12, fill: '#ea580c', radius: 0.02 });
  const c = blankElement({ id: 'c', type: 'rect', x: 0.68, y: 0.34, w: 0.22, h: 0.12, fill: '#1d4ed8', radius: 0.02 });
  const ab = blankElement({ id: 'ab', type: 'arrow', x: 0, y: 0, w: 0.1, h: 0.04, fill: '#1c1917', link: 'connect a e b w' });
  const bc = blankElement({ id: 'bc', type: 'arrow', x: 0, y: 0, w: 0.1, h: 0.04, fill: '#1c1917', link: 'connect b e c w' });
  const formula = blankElement({ id: 'math', type: 'math', text: 'E = mc^2', x: 0.15, y: 0.4, w: 0.7, h: 0.16, fontSize: 0.07, fill: '#f5f0e8' });
  const chart = blankElement({
    id: 'chart',
    type: 'path',
    x: 0.14,
    y: 0.28,
    w: 0.72,
    h: 0.4,
    path: 'M0 100 L25 70 L50 40 L75 45 L100 10',
    stroke: '#4f46e5',
    strokeWidth: 0.008,
    fill: null,
  });
  const axis = blankElement({ id: 'axis', type: 'path', x: 0.14, y: 0.28, w: 0.72, h: 0.4, path: 'M0 100 L0 0 M0 100 L100 100', stroke: '#111827', strokeWidth: 0.004, fill: null });
  const train = blankElement({ id: 'train', type: 'object', asset: 'train', x: 0.1, y: 0.4, w: 0.8, h: 0.22, fill: '#1d4ed8' });
  const title = blankElement({ id: 'title', type: 'text', text: 'A clearer clock', x: 0.1, y: 0.18, w: 0.8, h: 0.1, fontSize: 0.055, fill: '#1c1917' });
  const group = blankElement({ id: 'g', type: 'group', x: 0.15, y: 0.3, w: 0.7, h: 0.4, tracks: linear('scale', 0.9, 1.05) });
  const planet = blankElement({ id: 'planet', parent: 'g', type: 'object', asset: 'planet', x: 0.08, y: 0.15, w: 0.4, h: 0.55, fill: '#0369a1' });
  const moon = blankElement({ id: 'moon', parent: 'g', type: 'ellipse', x: 0.62, y: 0.28, w: 0.16, h: 0.22, fill: '#e7c27a', link: 'attach planet limb 0.04 0' });
  const he = blankElement({ id: 'he', type: 'text', text: 'זמן הוא יחסי', dir: 'rtl', x: 0.1, y: 0.4, w: 0.8, h: 0.12, fontSize: 0.06, fill: '#111111', align: 'center' });
  const note = blankElement({ id: 'note', type: 'text', text: 'On the footage', x: 0.12, y: 0.16, w: 0.5, h: 0.08, fontSize: 0.036, fill: '#111827' });
  return [
    base('Vehicle label', [scene('vehicle', [car, label], 'editorial', 'solid', '#f3efe6')]),
    base('Path follower', [scene('photon', [ray, photon], 'scientific', 'solid', '#f8fafc')]),
    base('Comparison', [scene('compare', [left, right, eq], 'scientific', 'solid', '#f8fafc')]),
    base('Flow', [scene('flow', [a, b, c, ab, bc], 'infographic', 'solid', '#fff7ed')]),
    base('Math', [scene('math', [formula], 'cinematic', 'solid', '#14110e')], { language: 'en' }),
    base('Chart', [scene('chart', [axis, chart], 'product', 'solid', '#f3f4f6')]),
    base('Train', [scene('train', [train, title], 'minimal', 'solid', '#ffffff')]),
    base('Nested', [scene('nested', [group, planet, moon], 'cinematic', 'solid', '#14110e')]),
    base('Hebrew', [scene('hebrew', [he], 'minimal', 'solid', '#ffffff')], { language: 'he', direction: 'rtl' }),
    base('Overlay', [scene('overlay', [note], 'product', 'transparent', null)], { videoSrc: 'background-tall.mp4' }),
  ];
}
