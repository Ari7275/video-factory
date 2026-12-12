import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { blankElement, type Graphic, type GraphicElement, type StudioProviderPlan } from '@vf/contracts';
import { diagnoseGraphic } from '../src/planning/motion-diagnostics';
import { elementFrameBox } from '../src/planning/layout';
import { validateAndRepairPlan } from '../src/planning/validate';
import { bundleTreeHash } from '../src/render/remotion';
import { planStudioLocal } from '../src/studio/local-plan';
import { ingestStudioProviderPlan } from '../src/studio/provider-plan';
import { makeTranscript, media, plan, settings, words } from './fixtures';

const tmp = mkdtempSync(path.join(tmpdir(), 'vf-wave2-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const graphic = (elements: GraphicElement[], patch: Partial<Graphic> = {}): Graphic => ({
  id: 'g',
  start: 1,
  end: 5,
  background: 'solid',
  color: '#0a1220',
  elements,
  ...patch,
});

const text = (id: string, value: string, patch: Partial<GraphicElement> = {}) =>
  blankElement({ id, type: 'text', text: value, x: 0.1, y: 0.3, w: 0.8, h: 0.1, fontSize: 0.05, weight: 700, ...patch });

describe('motion diagnostics: measured text', () => {
  const frame = { width: 1080, height: 1920, style: 'educational' as const };
  const overflow = (el: GraphicElement) => diagnoseGraphic(graphic([el]), frame).filter((i) => i.code === 'TEXT_OVERFLOW');

  it('does not flag text that wraps and fits its box', () => {
    // 52 characters: the old 0.42 em/char estimate flagged this (52 * 54 * 0.42 > 864 * 1.25).
    expect(overflow(text('t', 'Gravity pulls every mass toward every other mass here', { h: 0.12 }))).toEqual([]);
  });

  it('flags a single word wider than its box, and wrapped text far taller than its box', () => {
    const wide = overflow(text('w', 'Electroencephalography', { w: 0.25 }));
    // One issue per sampled time, each naming the word.
    expect(wide.length).toBeGreaterThan(0);
    expect(wide.every((i) => i.actual.includes('word'))).toBe(true);
    const tall = overflow(text('h', 'Gravity pulls every mass toward every other mass in the universe, all the time', { w: 0.3, h: 0.03 }));
    expect(tall.length).toBeGreaterThan(0);
    expect(tall[0]!.actual).toContain('lines');
  });

  it('resolves choreography with the scene length', () => {
    // Fades in from 49.5% of the scene over 1 s: at mid-scene a 1 s scene is still blank, a 20 s scene is not.
    const el = blankElement({ id: 'a', type: 'rect', x: 0.3, y: 0.3, w: 0.3, h: 0.3, fill: '#ffffff', choreo: { enter: { preset: 'fade', at: 0.495, dur: 1 } } });
    const blankAtHalf = (g: Graphic, sceneSec?: number) =>
      diagnoseGraphic(g, { width: 1000, height: 1000, sceneSec }).some((i) => i.code === 'BLANK_GRAPHIC' && i.t === 0.5);
    expect(blankAtHalf(graphic([el], { background: 'transparent', start: 0, end: 1 }))).toBe(true);
    expect(blankAtHalf(graphic([el], { background: 'transparent', start: 0, end: 20 }))).toBe(false);
    // An explicit scene length wins over the graphic's own window.
    expect(blankAtHalf(graphic([el], { background: 'transparent', start: 0, end: 20 }), 1)).toBe(true);
  });
});

describe('layout plumbing', () => {
  it('measures frame boxes in the real frame, so round shapes fit as the renderer draws them', () => {
    const circle = blankElement({ id: 'c', type: 'ellipse', x: 0.2, y: 0.2, w: 0.4, h: 0.4 });
    const unit = elementFrameBox(circle, [circle], 0.5);
    for (const [k, v] of Object.entries({ x: 0.2, y: 0.2, w: 0.4, h: 0.4 })) expect(unit[k as keyof typeof unit]).toBeCloseTo(v, 9);
    const portrait = elementFrameBox(circle, [circle], 0.5, { width: 1080, height: 1920 });
    expect(portrait.w).toBeCloseTo(0.4, 9);
    expect(portrait.h).toBeCloseTo((0.4 * 1080) / 1920, 9);
  });
});

describe('footage validation (phase 7 fields, output frame)', () => {
  const transcript = makeTranscript(words(40));

  it('keeps the new element fields and gates characters by the illustrations operation', () => {
    const elements: GraphicElement[] = [
      blankElement({ id: 'bg', type: 'rect', x: 0, y: 0, w: 1, h: 1, depth: -0.6, role: 'decor' }),
      blankElement({
        id: 'hero',
        type: 'character',
        x: 0.4,
        y: 0.3,
        w: 0.2,
        h: 0.4,
        asset: 'unit7',
        poses: [{ t: 0.6, pose: 'reach', ease: 'easeInOut' }, { t: 0, pose: 'stand', ease: 'linear' }],
        expressions: [{ t: 0, face: 'neutral' }],
      }),
      blankElement({ id: 'hat', type: 'rect', parent: 'hero', x: 0, y: 0, w: 1, h: 0.2 }),
      blankElement({
        id: 'ball',
        type: 'ellipse',
        x: 0.1,
        y: 0.1,
        w: 0.1,
        h: 0.1,
        aspect: 1,
        variant: 'moon',
        state: 'on',
        lead: true,
        colors: [{ t: 0, fill: '#22d3ee' }, { t: 1, fill: '#f43f5e' }],
        choreo: { enter: { preset: 'pop', at: 0.1 }, idle: 'bob' },
      }),
    ];
    const g = graphic(elements);
    const run = (illustrations: boolean) =>
      validateAndRepairPlan(plan({ operations: { animations: true, illustrations }, graphics: [g] }), media(transcript, { width: 1080, height: 1920 }), settings());
    const off = run(false);
    const ids = off.plan.graphics[0]!.elements.map((e) => e.id);
    expect(ids).toEqual(['bg', 'ball']);
    expect(off.report.issues.map((i) => i.code)).toContain('CHARACTER_DISABLED');
    const ball = off.plan.graphics[0]!.elements.find((e) => e.id === 'ball')!;
    expect(ball).toMatchObject({ aspect: 1, variant: 'moon', state: 'on', lead: true, choreo: { enter: { preset: 'pop', at: 0.1 }, idle: 'bob' } });
    expect(ball.colors).toHaveLength(2);
    expect(off.plan.graphics[0]!.elements[0]).toMatchObject({ depth: -0.6, role: 'decor' });

    const on = run(true);
    const hero = on.plan.graphics[0]!.elements.find((e) => e.id === 'hero')!;
    expect(hero.type).toBe('character');
    expect(hero.poses!.map((p) => p.pose)).toEqual(['stand', 'reach']);
    expect(on.plan.graphics[0]!.elements.some((e) => e.id === 'hat')).toBe(true);
  });

  it('keeps up to 80 elements and 10 tracks of 12 keys (the schema caps)', () => {
    const many = Array.from({ length: 85 }, (_, i) => blankElement({ id: `e${i}`, type: 'rect', x: 0.01 * (i % 50), y: 0.1, w: 0.05, h: 0.05 }));
    const keys = Array.from({ length: 14 }, (_, k) => ({ t: k / 13, v: 0.1 + k * 0.01, ease: 'linear' as const }));
    many[0] = { ...many[0]!, tracks: (['x', 'y', 'w', 'h', 'rotation', 'scale', 'opacity', 'draw', 'along', 'x'] as const).map((prop) => ({ prop, keys })) };
    const r = validateAndRepairPlan(plan({ operations: { animations: true }, graphics: [graphic(many)] }), media(transcript, { width: 1080, height: 1920 }), settings());
    const out = r.plan.graphics[0]!.elements;
    expect(out).toHaveLength(80);
    expect(out[0]!.tracks).toHaveLength(10);
    expect(out[0]!.tracks[0]!.keys).toHaveLength(12);
  });

  it('fits graphic text against the caption band of the OUTPUT frame, not the source', () => {
    const label = text('label', 'Mass', { y: 0.68, h: 0.06 });
    const run = (aspectRatio: '9:16' | 'source') =>
      validateAndRepairPlan(
        plan({ operations: { animations: true, captions: true }, graphics: [graphic([label])] }),
        media(transcript, { width: 1920, height: 1080 }),
        settings({ aspectRatio }),
      );
    // A landscape source made into a portrait video: the label sits in the portrait caption band.
    const portrait = run('9:16');
    expect(portrait.report.issues.map((i) => i.code)).toContain('LAYOUT_CAPTION_SAFE');
    expect(portrait.plan.graphics[0]!.elements[0]!.y).toBeLessThan(0.68);
    // Kept landscape, the same label is above the band.
    const landscape = run('source');
    expect(landscape.report.issues.map((i) => i.code)).not.toContain('LAYOUT_CAPTION_SAFE');
    expect(landscape.plan.graphics[0]!.elements[0]!.y).toBe(0.68);
  });
});

describe('studio planners honor the captions switch', () => {
  const node = (id: string, kind: 'rect' | 'ellipse', x: number) => ({ id, parent: null, kind, x, y: 0.3, w: 0.2, h: 0.2, fill: '#22d3ee', text: null, style: null, data: null, motion: null });
  const wireGraphic = (id: string) => ({
    id,
    label: '',
    start: 0,
    end: 0,
    background: 'solid' as const,
    color: '#0b1020',
    enabled: true,
    look: 'scientific' as const,
    fidelity: 'geometric' as const,
    nodes: [node('a', 'ellipse', 0.2), node('b', 'rect', 0.6)],
    stage: null,
    camera: null,
    finish: null,
    transition: null,
    focus: null,
    cues: [],
    intent: null,
  });
  const raw = {
    title: 'Orbits',
    language: 'en',
    interpretation: '',
    direction: '',
    scenes: ['s1', 's2'].map((id) => ({ id, title: id, spokenText: `The moon circles the earth in ${id}.`, purpose: 'explain', durationSec: 6, sourceRefs: [], graphic: wireGraphic(id) })),
    music: false,
    soundEffects: [],
  } as unknown as StudioProviderPlan;

  it('provider ingest leaves captions out when the switch is Off', () => {
    expect(ingestStudioProviderPlan(raw, { music: false }).operations).toContain('captions');
    expect(ingestStudioProviderPlan(raw, { music: false, captions: true }).operations).toContain('captions');
    expect(ingestStudioProviderPlan(raw, { music: false, captions: false }).operations).not.toContain('captions');
  });

  it('local planning leaves captions out when the switch is Off', () => {
    const input = {
      title: 'Coffee',
      sections: [{ id: 's1', assetId: null, page: null, heading: null, text: 'Beans are roasted. Water extracts the flavor.', startSec: null, endSec: null }],
      language: 'en' as const,
      targetDurationSec: 30,
      narration: 'none' as const,
      mode: 'prompt' as const,
      music: false,
    };
    expect(planStudioLocal(input).plan.operations).toContain('captions');
    expect(planStudioLocal({ ...input, captions: false }).plan.operations).not.toContain('captions');
  });
});

describe('bundle cache key', () => {
  it('changes when a compiled .js file changes (contracts logic), not only sources', async () => {
    const dir = path.join(tmp, 'tree');
    rmSync(dir, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(path.join(dir, 'dist'), { recursive: true });
    writeFileSync(path.join(dir, 'dist', 'spatial.js'), 'exports.k = 0.03;');
    writeFileSync(path.join(dir, 'dist', 'spatial.js.map'), '{}');
    const before = await bundleTreeHash(dir);
    writeFileSync(path.join(dir, 'dist', 'spatial.js.map'), '{"changed":true}');
    expect(await bundleTreeHash(dir)).toBe(before);
    writeFileSync(path.join(dir, 'dist', 'spatial.js'), 'exports.k = 0.15;');
    expect(await bundleTreeHash(dir)).not.toBe(before);
  });
});
