import { describe, expect, it } from 'vitest';
import {
  anchorDistance,
  blankElement,
  ingestPlan,
  measurePath,
  parseSvgPath,
  planSchemaForBudget,
  pointOnPath,
  parseLink,
  resolveElements,
  travelU,
} from '@vf/contracts';
import { toStrictJsonSchema } from '@vf/ai-provider';
import { diagnoseGraphic } from '../src/planning/motion-diagnostics';
import { showcaseTimelines } from '../src/demos/showcase';

const ease = { t: 0, v: 0, ease: 'linear' as const };

describe('svg path geometry', () => {
  it('treats absolute, relative, smooth and repeated commands as the same line', () => {
    const a = pointOnPath('M0 0 L100 0', 0.5, { width: 200, height: 40 });
    const b = pointOnPath('m0 0 l100 0', 0.5, { width: 200, height: 40 });
    const c = pointOnPath('M0 0 H100', 0.5, { width: 200, height: 40 });
    expect(a).toEqual(b);
    expect(c?.x).toBeCloseTo(100, 0);
    expect(a?.y).toBeCloseTo(0, 0);
  });

  it('samples by length, so a long segment and a short segment share the halfway point', () => {
    const mid = pointOnPath('M0 0 L90 0 L100 0', 0.5, { width: 100, height: 100 });
    expect(mid?.x).toBeCloseTo(50, 0);
  });

  it('keeps a cubic midpoint on the curve and stretches it to the element box', () => {
    const mid = pointOnPath('M0 0 C0 0 100 0 100 0', 0.5, { width: 200, height: 50 });
    expect(mid?.x).toBeGreaterThan(90);
    expect(mid?.x).toBeLessThan(110);
    const wide = measurePath('M0 50 L100 50', { width: 400, height: 20 });
    expect(wide.ok && wide.measured.length).toBeCloseTo(400, 0);
  });

  it('supports quadratic, smooth and arc commands', () => {
    expect(parseSvgPath('M0 0 Q50 100 100 0').ok).toBe(true);
    expect(parseSvgPath('M0 0 C0 20 20 20 20 0 S40 -20 40 0').ok).toBe(true);
    const arc = measurePath('M0 0 A10 10 0 0 1 20 0', { width: 100, height: 100 });
    expect(arc.ok).toBe(true);
    if (arc.ok) expect(arc.measured.length).toBeGreaterThan(25);
    expect(parseSvgPath('M0 0 L10').ok).toBe(false);
  });

  it('reverses and ping-pongs travel without leaving the path', () => {
    const forward = pointOnPath('M0 0 L100 0', 0.25, { width: 100, height: 10, mode: 'forward' });
    const reverse = pointOnPath('M0 0 L100 0', 0.25, { width: 100, height: 10, mode: 'reverse' });
    expect(forward?.x).toBeCloseTo(25, 0);
    expect(reverse?.x).toBeCloseTo(75, 0);
    expect(travelU(1.5, 'pingpong')).toBeCloseTo(0.5);
  });
});

describe('spatial relationships', () => {
  it('keeps a marker on the path that draws the ray, including a wide frame', () => {
    const ray = blankElement({ id: 'ray', type: 'path', x: 0.1, y: 0.2, w: 0.6, h: 0.1, path: 'M0 50 L100 50' });
    const dot = blankElement({
      id: 'dot',
      type: 'ellipse',
      x: 0,
      y: 0,
      w: 0.02,
      h: 0.04,
      link: 'follow ray forward',
      tracks: [{ prop: 'along', keys: [{ ...ease, t: 0, v: 0 }, { ...ease, t: 1, v: 1 }] }],
    });
    const resolved = resolveElements([ray, dot], 0.5, 1000, 500);
    const rayBox = resolved.get('ray')!;
    const center = resolved.get('dot')!.anchors.center;
    expect(center.x).toBeCloseTo(rayBox.x + rayBox.w / 2, 0);
    expect(center.y).toBeCloseTo(rayBox.y + rayBox.h / 2, 0);
    const issues = diagnoseGraphic({ id: 'g', start: 0, end: 1, background: 'solid', color: '#111111', elements: [ray, dot] }, { width: 1000, height: 500 });
    expect(issues.some((issue) => issue.code === 'PATH_DEVIATION')).toBe(false);
  });

  it('keeps a connector on two objects that move independently', () => {
    const a = blankElement({
      id: 'a',
      type: 'rect',
      x: 0.1,
      y: 0.2,
      w: 0.12,
      h: 0.12,
      tracks: [{ prop: 'x', keys: [{ ...ease, t: 0, v: 0.1 }, { ...ease, t: 1, v: 0.4 }] }],
    });
    const b = blankElement({
      id: 'b',
      type: 'rect',
      x: 0.7,
      y: 0.2,
      w: 0.12,
      h: 0.12,
      tracks: [{ prop: 'y', keys: [{ ...ease, t: 0, v: 0.2 }, { ...ease, t: 1, v: 0.7 }] }],
    });
    const join = blankElement({ id: 'join', type: 'arrow', x: 0, y: 0, w: 0.2, h: 0.05, link: 'connect a e b w' });
    for (const t of [0, 0.35, 1]) {
      const resolved = resolveElements([a, b, join], t, 900, 900);
      expect(anchorDistance(resolved.get('join')!.anchors.start, resolved.get('a')!.anchors.e)).toBeLessThan(1.5);
      expect(anchorDistance(resolved.get('join')!.anchors.end, resolved.get('b')!.anchors.w)).toBeLessThan(1.5);
    }
  });

  it('keeps a label on a rotating object', () => {
    const box = blankElement({
      id: 'box',
      type: 'rect',
      x: 0.4,
      y: 0.4,
      w: 0.2,
      h: 0.2,
      tracks: [{ prop: 'rotation', keys: [{ ...ease, t: 0, v: 0 }, { ...ease, t: 1, v: 90 }] }],
    });
    const label = blankElement({ id: 'lab', type: 'text', text: 'A', x: 0, y: 0, w: 0.08, h: 0.04, link: 'label box n 0 0 s' });
    const before = resolveElements([box, label], 0, 1000, 1000);
    const after = resolveElements([box, label], 1, 1000, 1000);
    expect(anchorDistance(after.get('lab')!.anchors.s, after.get('box')!.anchors.n)).toBeLessThan(1.5);
    expect(Math.hypot(after.get('box')!.anchors.n.x - before.get('box')!.anchors.n.x, after.get('box')!.anchors.n.y - before.get('box')!.anchors.n.y)).toBeGreaterThan(50);
  });

  it('makes two worldlines share the same departure and reunion anchors', () => {
    const start = blankElement({ id: 's', type: 'ellipse', x: 0.15, y: 0.7, w: 0.06, h: 0.06 });
    const end = blankElement({ id: 'e', type: 'ellipse', x: 0.75, y: 0.2, w: 0.06, h: 0.06 });
    const one = blankElement({ id: 'w1', type: 'line', x: 0, y: 0, w: 0.1, h: 0.1, link: 'connect s center e center' });
    const two = blankElement({ id: 'w2', type: 'line', x: 0, y: 0, w: 0.1, h: 0.1, link: 'connect s center e center' });
    const resolved = resolveElements([start, end, one, two], 0, 1000, 1000);
    expect(anchorDistance(resolved.get('w1')!.anchors.start, resolved.get('w2')!.anchors.start)).toBeLessThan(0.5);
    expect(anchorDistance(resolved.get('w1')!.anchors.end, resolved.get('w2')!.anchors.end)).toBeLessThan(0.5);
  });

  it('scales a group without breaking the connector inside it', () => {
    const group = blankElement({
      id: 'g',
      type: 'group',
      x: 0.1,
      y: 0.2,
      w: 0.5,
      h: 0.4,
      tracks: [{ prop: 'scale', keys: [{ ...ease, t: 0, v: 1 }, { ...ease, t: 1, v: 1.4 }] }],
    });
    const left = blankElement({ id: 'l', parent: 'g', type: 'object', asset: 'car', x: 0.05, y: 0.3, w: 0.28, h: 0.35 });
    const right = blankElement({ id: 'r', parent: 'g', type: 'object', asset: 'train', x: 0.6, y: 0.25, w: 0.32, h: 0.4 });
    const join = blankElement({ id: 'j', parent: 'g', type: 'arrow', x: 0, y: 0, w: 0.1, h: 0.05, link: 'connect l e r w' });
    const small = resolveElements([group, left, right, join], 0, 1000, 800);
    const large = resolveElements([group, left, right, join], 1, 1000, 800);
    expect(anchorDistance(large.get('j')!.anchors.start, large.get('l')!.anchors.e)).toBeLessThan(1.5);
    expect(anchorDistance(large.get('j')!.anchors.end, large.get('r')!.anchors.w)).toBeLessThan(1.5);
    const gap = (set: ReturnType<typeof resolveElements>) => anchorDistance(set.get('l')!.anchors.e, set.get('r')!.anchors.w);
    expect(gap(large) / gap(small)).toBeCloseTo(1.4, 1);
  });

  it('accepts a label or connector that omits anchors', () => {
    expect(parseLink('label car')).toMatchObject({ ok: true, link: { kind: 'label', target: 'car', anchor: 'n', dy: -0.03 } });
    expect(parseLink('connect rail-start rail-end')).toMatchObject({ ok: true, link: { from: 'rail-start', fromAnchor: 'center', to: 'rail-end', toAnchor: 'center' } });
    expect(parseLink('connect a.e b.w')).toMatchObject({ ok: true, link: { from: 'a', fromAnchor: 'e', to: 'b', toAnchor: 'w' } });
    expect(parseLink('label box n 0 0 s')).toMatchObject({ ok: true, link: { target: 'box', anchor: 'n', dx: 0, dy: 0, selfAnchor: 's' } });
  });

  it('rejects circular and missing references instead of placing them at the origin', () => {
    const a = blankElement({ id: 'a', type: 'rect', x: 0.2, y: 0.2, w: 0.1, h: 0.1, link: 'attach b center 0 0' });
    const b = blankElement({ id: 'b', type: 'rect', x: 0.5, y: 0.2, w: 0.1, h: 0.1, link: 'attach a center 0 0' });
    const missing = blankElement({ id: 'm', type: 'ellipse', x: 0.2, y: 0.2, w: 0.05, h: 0.05, link: 'follow nope forward' });
    const resolved = resolveElements([a, b, missing], 0, 400, 400);
    expect(resolved.get('a')!.valid).toBe(false);
    expect(resolved.get('b')!.valid).toBe(false);
    expect(resolved.get('m')!.reason).toMatch(/Missing/);
    expect(resolved.get('m')!.frame.w).toBe(0);
  });
});

describe('showcase scenes', () => {
  it('resolves every demonstration without a broken link or a path deviation', () => {
    const failures: string[] = [];
    for (const timeline of showcaseTimelines()) {
      for (const graphic of timeline.graphics) {
        const issues = diagnoseGraphic(
          { id: graphic.id, start: 0, end: 3, background: graphic.background, color: graphic.color, elements: graphic.elements },
          { width: timeline.width, height: timeline.height },
        );
        for (const issue of issues) {
          if (issue.severity === 'error') failures.push(`${timeline.title} ${issue.code} ${issue.elementId ?? ''}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('compact graphics schema', () => {
  it('compiles a wire plan and stays free of oneOf', () => {
    const schema = toStrictJsonSchema(planSchemaForBudget(4));
    const text = JSON.stringify(schema);
    expect(text).not.toContain('oneOf');
    expect(text).toContain('nodes');
    expect(text).not.toContain('strokeWidth');
    const plan = ingestPlan({
      title: 'Demo',
      language: 'en',
      summary: '',
      operations: {
        captions: false, silenceRemoval: false, cuts: false, reframe: false, zooms: false, animations: true,
        illustrations: true, transitions: false, color: false, music: false, soundEffects: false, audioEnhance: false, speed: false, layouts: false,
      },
      segments: [{ start: 0, end: 4, purpose: 'content' }],
      layout: 'single',
      graphics: [{
        id: 'g', label: 'Plot', start: 0, end: 4, background: 'solid', color: '#ffffff', enabled: true, look: 'scientific', fidelity: 'quantitative',
        nodes: [
          { id: 'p', parent: null, kind: 'plot', x: 0.1, y: 0.15, w: 0.8, h: 0.7, fill: '#0369a1', text: null, style: null, data: 'mode=line;xs=0,1,2;ys=0,1,4;xlabel=t;ylabel=d', motion: null },
          { id: 'car', parent: null, kind: 'object', x: 0.1, y: 0.1, w: 0.3, h: 0.2, fill: '#b45309', text: null, style: null, data: 'name=car', motion: null },
        ],
      }],
      corrections: [],
      reframeFocus: { x: 0.5, y: 0.5 },
      overlays: [],
      zooms: [],
      transition: { style: 'none', fadeInOut: false },
      soundEffects: [],
      progressBar: false,
      highlightWords: [],
      musicMood: 'none',
      colorGrade: 'none',
      notes: '',
    });
    expect(plan.graphics[0].elements.some((el) => el.type === 'path')).toBe(true);
    expect(plan.graphics[0].elements.some((el) => el.type === 'object' && el.asset === 'car')).toBe(true);
    expect(plan.graphics[0].fidelity).toBe('quantitative');
  });
});
