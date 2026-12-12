import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GENERATION_SETTINGS,
  TimelineSchema,
  blankElement,
  resolveElements,
  type CaptionPage,
  type Graphic,
  type GraphicElement,
  type StudioSection,
  type Timeline,
} from '@vf/contracts';
import { describe, expect, it } from 'vitest';
import { detectCollisions, layoutFrame, sampleFrames } from '../src/layout/collisions';
import { applyLayoutOps, correctLayout } from '../src/layout/corrections';
import { studioPreflight } from '../src/layout/preflight';
import { compileStudioTimeline } from '../src/studio/compile';
import { planStudioLocal } from '../src/studio/local-plan';

const W = 1080;
const H = 1920;
const FPS = 30;

function page(from: number, to: number, words = 'the quick brown fox jumps'): CaptionPage {
  const parts = words.split(' ');
  const step = (to - from) / parts.length;
  return {
    fromFrame: from,
    toFrame: to,
    tokens: parts.map((text, i) => ({ text, fromFrame: Math.round(from + i * step), toFrame: Math.round(from + (i + 1) * step), highlight: false })),
  };
}

function el(partial: Partial<GraphicElement> & Pick<GraphicElement, 'id' | 'type'>): GraphicElement {
  return blankElement({ fill: '#38bdf8', ...partial });
}

function timeline(elements: GraphicElement[], opts: { frames?: number; pages?: CaptionPage[]; captions?: boolean } = {}): Timeline {
  const frames = opts.frames ?? 240;
  return TimelineSchema.parse({
    version: 2,
    fps: FPS,
    width: W,
    height: H,
    durationInFrames: frames,
    aspectRatio: '9:16',
    language: 'en',
    direction: 'ltr',
    style: 'educational',
    intensity: 'balanced',
    colorGrade: 'none',
    styleLook: false,
    title: 'Test',
    videoSrc: '',
    sourceWidth: W,
    sourceHeight: H,
    fit: 'contain',
    focusX: 0.5,
    focusY: 0.5,
    cuts: [{ srcStart: 0, srcEnd: frames / FPS, outStart: 0 }],
    zooms: [],
    drift: false,
    overlays: [],
    graphics: [{ id: 'g1', background: 'solid', color: '#0b1220', elements, fromFrame: 0, durationInFrames: frames }],
    layout: 'single',
    transition: { style: 'none', fadeInOut: false },
    soundEffects: [],
    captions: { enabled: opts.captions !== false, pages: opts.pages ?? [page(0, frames)] },
    showProgressBar: false,
  });
}

const text = (id: string, y: number, extra: Partial<GraphicElement> = {}) =>
  el({ id, type: 'text', text: id.toUpperCase(), x: 0.25, y, w: 0.5, h: 0.05, fontSize: 0.035, fill: '#ffffff', ...extra });

describe('collision detection', () => {
  it('finds a moving element that crosses the caption between keyframes the old fit pass sampled', () => {
    // Keys at 0.45 / 0.5 / 0.55: the old [0, .35, .7, 1] samples all see y = 0.2.
    const dip = text('dip', 0.2, {
      tracks: [{ prop: 'y', keys: [{ t: 0.45, v: 0.2, ease: 'linear' }, { t: 0.5, v: 0.72, ease: 'easeInOut' }, { t: 0.55, v: 0.2, ease: 'easeInOut' }] }],
    });
    const tl = timeline([dip]);
    const hits = detectCollisions(tl).filter((c) => c.kind === 'caption' && c.elementId === 'dip');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.importance).toBe('critical');
    // Frames around the middle of the 240-frame scene (t 0.5 = frame 119.5).
    expect(hits[0]!.fromFrame).toBeGreaterThan(100);
    expect(hits[0]!.toFrame).toBeLessThan(135);
    // The sampler includes every keyframe, so the deepest point is always checked.
    expect(sampleFrames(tl.graphics[0]!, layoutFrame(tl))).toContain(Math.round(0.5 * 239));
  });

  it('ignores a caption-free moment and invisible elements', () => {
    const tl = timeline([text('low', 0.72, { opacity: 0.05 })], { pages: [page(0, 100)] });
    expect(detectCollisions(tl).filter((c) => c.kind === 'caption')).toHaveLength(0);
    const visible = timeline([text('low', 0.72)], { pages: [page(0, 100)] });
    const hits = detectCollisions(visible).filter((c) => c.kind === 'caption');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.toFrame).toBeLessThan(100);
  });
});

describe('correction ladder', () => {
  it('moves a caption page to the top when the bottom collides and the top is free', () => {
    // Content in the bottom band and in the raised position, nothing near the top.
    const tl = timeline([text('low', 0.72), el({ id: 'mid', type: 'rect', x: 0.1, y: 0.5, w: 0.8, h: 0.17 })]);
    const result = correctLayout(tl, { geometry: false });
    expect(result.anchors).toEqual(['top']);
    expect(result.timeline.captions.pages[0]!.layout?.anchor).toBe('top');
    expect(result.before.some((c) => c.kind === 'caption')).toBe(true);
    expect(result.after.filter((c) => c.kind === 'caption')).toHaveLength(0);
    expect(result.ops).toHaveLength(0);
  });

  it('prefers bottom and does not flip for short pages', () => {
    // Two pages: a 0.5 s page while the text is low, then a long page after it has moved up.
    const low = text('low', 0.72, { tracks: [{ prop: 'y', keys: [{ t: 0, v: 0.72, ease: 'linear' }, { t: 0.055, v: 0.72, ease: 'linear' }, { t: 0.058, v: 0.3, ease: 'linear' }] }] });
    const tl = timeline([low], { pages: [page(0, 15, 'short'), page(15, 240)] });
    const result = correctLayout(tl, { geometry: false });
    // The short first page collides, so it moves (a collision wins over smoothness). The next page
    // starts within 2 s of that flip, so it stays where it is instead of jumping straight back.
    expect(result.anchors).toEqual(['raised', 'raised']);
    // Far enough apart, a page returns to the preferred bottom position.
    const later = correctLayout(timeline([low], { pages: [page(0, 15, 'short'), page(80, 240)] }), { geometry: false });
    expect(later.anchors).toEqual(['raised', 'bottom']);
    const clean = correctLayout(timeline([text('high', 0.3)], { pages: [page(0, 15, 'short'), page(15, 240)] }), { geometry: false });
    expect(clean.anchors).toEqual(['bottom', 'bottom']);
  });

  it('moves a coherent cluster: the label stays on its target and the connector stays attached', () => {
    const els = [
      el({ id: 'src', type: 'rect', x: 0.1, y: 0.4, w: 0.2, h: 0.08 }),
      el({ id: 'box', type: 'rect', x: 0.55, y: 0.63, w: 0.3, h: 0.08 }),
      el({ id: 'lab', type: 'text', text: 'Target', link: 'label box s 0 0.01 n', w: 0.3, h: 0.04, fontSize: 0.03, fill: '#ffffff' }),
      el({ id: 'arr', type: 'arrow', link: 'connect src e box w', x: 0, y: 0, w: 1, h: 1, strokeWidth: 0.004 }),
    ];
    const tl = timeline(els);
    const result = correctLayout(tl, { anchors: false });
    expect(result.ops.length).toBeGreaterThan(0);
    expect(result.ops.every((op) => op.kind === 'translate')).toBe(true);
    expect(result.after.filter((c) => c.kind === 'caption')).toHaveLength(0);
    const before = resolveElements(tl.graphics[0]!.elements, 1, W, H);
    const after = resolveElements(result.timeline.graphics[0]!.elements, 1, W, H);
    // Everything moved together, by the same amount.
    const dy = after.get('box')!.frame.y - before.get('box')!.frame.y;
    expect(dy).toBeLessThan(-5);
    expect(after.get('src')!.frame.y - before.get('src')!.frame.y).toBeCloseTo(dy, 3);
    expect(after.get('lab')!.frame.y - before.get('lab')!.frame.y).toBeCloseTo(dy, 3);
    // The connector still runs from src.e to box.w.
    expect(after.get('arr')!.anchors.start!.x).toBeCloseTo(after.get('src')!.anchors.e!.x, 3);
    expect(after.get('arr')!.anchors.start!.y).toBeCloseTo(after.get('src')!.anchors.e!.y, 3);
    expect(after.get('arr')!.anchors.end!.y).toBeCloseTo(after.get('box')!.anchors.w!.y, 3);
  });

  it('never moves a lone label away from the shape it sits next to', () => {
    // The label is beside the circle; moving it alone upward would detach it.
    const els = [el({ id: 'cell', type: 'ellipse', x: 0.4, y: 0.66, w: 0.1, h: 0.08 }), text('cell-label', 0.7, { x: 0.52, w: 0.25, fontSize: 0.028 })];
    const tl = timeline(els);
    const result = correctLayout(tl, { anchors: false });
    const moved = result.ops.filter((op) => op.kind === 'translate');
    expect(moved.length).toBeGreaterThan(0);
    for (const op of moved) {
      if (op.kind === 'translate') expect(op.ids.includes('cell-label') ? op.ids.includes('cell') : true).toBe(true);
    }
    const before = resolveElements(tl.graphics[0]!.elements, 1, W, H);
    const after = resolveElements(result.timeline.graphics[0]!.elements, 1, W, H);
    const offset = (m: typeof before) => m.get('cell-label')!.frame.y - m.get('cell')!.frame.y;
    expect(offset(after)).toBeCloseTo(offset(before), 3);
  });

  it('scales the whole graphic into the content rect and keeps relationships', () => {
    const els = [
      el({ id: 'top', type: 'rect', x: 0.2, y: 0.09, w: 0.6, h: 0.25 }),
      el({ id: 'bot', type: 'rect', x: 0.3, y: 0.5, w: 0.4, h: 0.26 }),
      el({ id: 'arr', type: 'arrow', link: 'connect top s bot n', x: 0, y: 0, w: 1, h: 1, strokeWidth: 0.004 }),
      el({ id: 'lab', type: 'text', text: 'Below', link: 'label bot s 0 0.005 n', w: 0.3, h: 0.04, fontSize: 0.03, fill: '#ffffff' }),
    ];
    const tl = timeline(els);
    const result = correctLayout(tl, { anchors: false });
    const scale = result.ops.find((op) => op.kind === 'scale');
    expect(scale).toBeTruthy();
    expect(result.after.filter((c) => c.kind === 'caption')).toHaveLength(0);
    const before = resolveElements(tl.graphics[0]!.elements, 1, W, H);
    const after = resolveElements(result.timeline.graphics[0]!.elements, 1, W, H);
    const s = scale!.kind === 'scale' ? scale!.s : 1;
    expect(s).toBeLessThan(1);
    // Proportions are kept: every box scales by s, and the gap between the two boxes too.
    for (const id of ['top', 'bot']) {
      expect(after.get(id)!.frame.w / before.get(id)!.frame.w).toBeCloseTo(s, 3);
      expect(after.get(id)!.frame.h / before.get(id)!.frame.h).toBeCloseTo(s, 3);
    }
    const gap = (m: typeof before) => m.get('bot')!.frame.y - (m.get('top')!.frame.y + m.get('top')!.frame.h);
    expect(gap(after) / gap(before)).toBeCloseTo(s, 3);
    // The connector still joins top.s to bot.n, and the label sits under bot.
    expect(after.get('arr')!.anchors.start!.y).toBeCloseTo(after.get('top')!.anchors.s!.y, 3);
    expect(after.get('arr')!.anchors.end!.y).toBeCloseTo(after.get('bot')!.anchors.n!.y, 3);
    const lab = after.get('lab')!;
    expect(lab.frame.y).toBeGreaterThan(after.get('bot')!.frame.y + after.get('bot')!.frame.h - 1);
    expect(result.timeline.graphics[0]!.elements.find((e) => e.id === 'lab')!.fontSize).toBeCloseTo(0.03 * s, 4);
  });

  it('is a no-op on a clean graphic', () => {
    const tl = timeline([text('title', 0.15), el({ id: 'body', type: 'rect', x: 0.2, y: 0.3, w: 0.6, h: 0.25 })]);
    const result = correctLayout(tl);
    expect(result.ops).toHaveLength(0);
    expect(result.anchors).toEqual(['bottom']);
    expect(result.after.filter((c) => c.kind === 'caption')).toHaveLength(0);
    expect(result.timeline.graphics).toEqual(tl.graphics);
  });

  it('applies the same ops to plan graphics', () => {
    const els = [el({ id: 'box', type: 'rect', x: 0.3, y: 0.64, w: 0.4, h: 0.08 })];
    const result = correctLayout(timeline(els), { anchors: false });
    const plan: Graphic = { id: 'g1', start: 0, end: 8, background: 'solid', color: null, elements: els };
    const moved = applyLayoutOps(plan, result.ops);
    expect(moved.elements[0]!.y).toBeCloseTo(result.timeline.graphics[0]!.elements[0]!.y, 6);
    expect(moved.start).toBe(0);
  });
});

describe('studioPreflight', () => {
  it('reports what it cannot fix with exact frames, and checks contrast and blank scenes', () => {
    // Text on a same-colour card, and a graphic that goes blank after its first second.
    const els = [
      el({ id: 'card', type: 'rect', x: 0.1, y: 0.2, w: 0.8, h: 0.2, fill: '#ffffff' }),
      text('pale', 0.27, { fill: '#f5f5f5' }),
      text('gone', 0.5, { tracks: [{ prop: 'opacity', keys: [{ t: 0, v: 1, ease: 'linear' }, { t: 0.1, v: 0, ease: 'linear' }] }] }),
    ];
    const tl = timeline(els, { captions: false });
    const out = studioPreflight(null, tl);
    const codes = out.issues.map((i) => i.code);
    expect(codes).toContain('LOW_CONTRAST');
    expect(codes).toContain('ELEMENT_BRIEF');
    expect(out.report.pages).toBe(0);
  });

  it('flags a scene where nothing is visible for more than a second', () => {
    const els = [text('flash', 0.3, { tracks: [{ prop: 'opacity', keys: [{ t: 0, v: 1, ease: 'linear' }, { t: 0.05, v: 0, ease: 'linear' }] }] })];
    const out = studioPreflight(null, timeline(els, { captions: false }));
    expect(out.issues.find((i) => i.code === 'GRAPHIC_BLANK')?.severity).toBe('error');
  });
});

describe('compose', () => {
  const section = (id: string, text: string): StudioSection => ({ id, assetId: null, page: null, heading: null, text, startSec: null, endSec: null });

  function planWithGraphics() {
    const { plan } = planStudioLocal({
      title: 'Orbit',
      sections: [section('s1', 'The Moon is falling toward the Earth all the time.'), section('s2', 'Its sideways speed keeps it from ever landing.')],
      language: 'en',
      targetDurationSec: 16,
      narration: 'system',
      mode: 'document',
      music: false,
    });
    const graphic = (id: string, extra: Partial<Graphic> = {}): Graphic => ({
      id,
      start: 0,
      end: 8,
      background: 'solid',
      color: '#050816',
      enabled: true,
      elements: [
        el({ id: 'earth', type: 'ellipse', x: 0.3, y: 0.3, w: 0.4, h: 0.22, choreo: { enter: { preset: 'grow', at: 0.5, cue: 'c2' } } }),
        el({ id: 'low', type: 'text', text: 'Falling', x: 0.25, y: 0.71, w: 0.5, h: 0.05, fontSize: 0.04, fill: '#ffffff' }),
      ],
      cues: [{ id: 'c1', phrase: 'the Moon', t: null }, { id: 'c2', phrase: 'toward the Earth', t: null }],
      ...extra,
    });
    return {
      ...plan,
      cast: [{ id: 'ava', body: 'human' as const, name: 'Ava', palette: {}, features: {} }],
      graphics: [graphic(plan.scenes[0]!.id), graphic(plan.scenes[1]!.id, { transition: { kind: 'fade', dur: 2 } })],
    };
  }

  it('resolves cues from words, sets cast and transition lead-in, and stores the corrected timeline', () => {
    const plan = planWithGraphics();
    const compiled = compileStudioTimeline({ plan, settings: { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '9:16', style: 'educational' } });
    const [g1, g2] = compiled.timeline.graphics;
    expect(compiled.timeline.cast?.[0]?.id).toBe('ava');
    // "toward the Earth" is the 5th of 10 words in scene 1, so its time is near the middle.
    const c2 = g1!.cues!.find((c) => c.id === 'c2')!.t!;
    expect(c2).toBeGreaterThan(0.3);
    expect(c2).toBeLessThan(0.7);
    expect(g1!.elements.find((e) => e.id === 'earth')!.choreo!.enter!.at).toBeCloseTo(c2, 6);
    expect(g1!.cues!.find((c) => c.id === 'c1')!.t!).toBeLessThan(c2);
    // A fade of 2 s is capped at 0.8 s and at 25% of either scene.
    expect(g1!.leadInFrames ?? 0).toBe(0);
    const cap = Math.round(Math.min(0.8, 0.25 * (g1!.durationInFrames / 30), 0.25 * (g2!.durationInFrames / 30)) * 30);
    expect(g2!.leadInFrames).toBe(cap);
    // The low text was in the caption band; the stored timeline is the corrected one.
    expect(compiled.preflight).not.toBeNull();
    expect(compiled.preflight!.report.before.captionCritical).toBeGreaterThan(0);
    expect(compiled.preflight!.report.after.captionCritical).toBe(0);
    expect(detectCollisions(compiled.timeline).filter((c) => c.kind === 'caption' && c.importance === 'critical')).toHaveLength(0);
    // Elements with their own entrance do not get the old scene fade.
    expect(g1!.elements.find((e) => e.id === 'earth')!.tracks.some((t) => t.prop === 'opacity')).toBe(false);
    const raw = compileStudioTimeline({ plan, settings: { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '9:16', style: 'educational' }, preflight: false });
    expect(raw.preflight).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Saved studio projects (read-only)

const ROOT = path.resolve(__dirname, '../../..');
const PROJECTS = path.join(ROOT, 'workspace', 'projects');
const SAVED: Record<string, string> = { gravity: '90e648d5-a889-4a11-80d6-30a9ed94178a', physiology: '183d2d3f-d4d9-4a84-baaf-3f963f2cee27' };

function savedTimeline(id: string): Timeline | null {
  const dir = path.join(PROJECTS, id, 'stages', 'studio_compose');
  if (!existsSync(dir)) return null;
  // The original production compose is the oldest one; later re-renders store already-corrected timelines.
  const files = readdirSync(dir)
    .map((sub) => path.join(dir, sub, 'timeline.json'))
    .filter((file) => existsSync(file) && !existsSync(path.join(path.dirname(file), 'preflight.json')))
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
  return files[0] ? TimelineSchema.parse(JSON.parse(readFileSync(files[0], 'utf8'))) : null;
}

describe('saved studio timelines', () => {
  for (const [name, id] of Object.entries(SAVED)) {
    const tl = savedTimeline(id);
    it.skipIf(!tl)(`${name}: no critical caption collision is left unreported`, () => {
      const out = studioPreflight(null, tl!);
      const left = detectCollisions(out.timeline, out.timeline.captions.pages.map((p) => p.layout?.anchor ?? 'bottom')).filter(
        (c) => c.kind === 'caption' && c.importance === 'critical',
      );
      for (const c of left) {
        expect(out.issues.some((i) => i.code === 'LAYOUT_CAPTION' && i.graphicId === c.graphicId && i.elementId === c.elementId && i.severity === 'error')).toBe(true);
      }
      expect(out.report.after.captionCritical).toBe(left.length);
      expect(out.report.after.captionCritical).toBeLessThan(out.report.before.captionCritical);
      console.log(
        `[preflight ${name}] caption collisions critical ${out.report.before.captionCritical} -> ${out.report.after.captionCritical}, important ${out.report.before.captionImportant} -> ${out.report.after.captionImportant}; all ${out.report.before.total} -> ${out.report.after.total}; anchors ${JSON.stringify(out.report.anchors)}; ops ${out.report.ops.length}; issues ${out.issues.length}`,
      );
      // Deterministic: the same input gives the same output.
      expect(studioPreflight(null, tl!).timeline).toEqual(out.timeline);
    });
  }
});
