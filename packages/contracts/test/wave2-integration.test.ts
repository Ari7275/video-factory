import { describe, expect, it } from 'vitest';
import { blankElement } from '../src/graphics';
import { PAINT_FORMS, paintValid, parsePaint } from '../src/paint';
import { CIRCLE_TOLERANCE } from '../src/path-geometry';
import { intrinsicAspect, resolveElements, restingFraction } from '../src/spatial';

describe('shared paint allowlist', () => {
  it('parses solid colors and the gradient forms, rejects everything else', () => {
    expect(parsePaint('#22d3ee')).toEqual({ kind: 'solid', color: '#22d3ee' });
    expect(parsePaint('linear(90,#000000,#FFFFFF)')).toEqual({ kind: 'linear', angle: 90, stops: ['#000000', '#ffffff'] });
    expect(parsePaint('radial(#111111,#222222,#333333)')).toEqual({ kind: 'radial', stops: ['#111111', '#222222', '#333333'] });
    expect(parsePaint('rgba(1,2,3,0.5)')?.kind).toBe('solid');
    for (const bad of ['url(http://x/a.svg)', 'linear(90,#000000)', 'expression(alert(1))', 'red;background:url(x)']) {
      expect(parsePaint(bad), bad).toBeNull();
      expect(paintValid(bad), bad).toBe(false);
    }
    expect(paintValid(null)).toBe(true);
    expect(paintValid('  ')).toBe(true);
    expect(PAINT_FORMS).toContain('linear(');
  });
});

describe('intrinsic aspect in the resolver', () => {
  const W = 1080;
  const H = 1920;

  it('authored circles in portrait resolve round, centered in their box (gravity cross-sections)', () => {
    expect(CIRCLE_TOLERANCE).toBeGreaterThanOrEqual(0.15);
    for (const [w, h] of [[0.36, 0.38], [0.29, 0.34], [0.46, 0.5]] as const) {
      const el = blankElement({ id: 'c', type: 'ellipse', x: 0.2, y: 0.2, w, h });
      const node = resolveElements([el], 0.5, W, H).get('c')!;
      expect(node.frame.w).toBeCloseTo(node.frame.h, 6);
      expect(node.frame.w).toBeCloseTo(Math.min(w * W, h * H), 6);
      expect(node.frame.x + node.frame.w / 2).toBeCloseTo((0.2 + w / 2) * W, 6);
      expect(node.frame.y + node.frame.h / 2).toBeCloseTo((0.2 + h / 2) * H, 6);
    }
  });

  it('connectors attach to the drawn circle, not the authored box', () => {
    const planet = blankElement({ id: 'p', type: 'ellipse', x: 0.3, y: 0.3, w: 0.4, h: 0.4 });
    const moon = blankElement({ id: 'm', type: 'ring', x: 0.4, y: 0.75, w: 0.2, h: 0.21 });
    const arrow = blankElement({ id: 'a', type: 'arrow', link: 'connect p.s m.n' });
    const map = resolveElements([planet, moon, arrow], 0.5, W, H);
    const p = map.get('p')!;
    const a = map.get('a')!;
    // The planet's south anchor is the bottom of the drawn circle (432 px tall, centered in the 768 px box).
    expect(p.anchors.s!.y).toBeCloseTo(0.3 * H + 0.4 * H / 2 + (0.4 * W) / 2, 6);
    expect(a.anchors.start).toEqual(p.anchors.s);
    expect(a.anchors.end).toEqual(map.get('m')!.anchors.n);
  });

  it('decides from the resting size, so a growing circle stays round for the whole animation', () => {
    const el = blankElement({
      id: 'g',
      type: 'ellipse',
      x: 0.3,
      y: 0.3,
      w: 0.36,
      h: 0.38,
      // Starts as a thin oval and settles at near-equal fractions.
      tracks: [{ prop: 'w', keys: [{ t: 0, v: 0.05, ease: 'linear' }, { t: 0.6, v: 0.36, ease: 'linear' }] }],
    });
    expect(restingFraction(el, 'w')).toBe(0.36);
    expect(intrinsicAspect(el)).toBe(1);
    for (const t of [0.1, 0.3, 0.6, 1]) {
      const f = resolveElements([el], t, W, H).get('g')!.frame;
      expect(f.w).toBeCloseTo(f.h, 6);
    }
    // An oval at rest stays an oval even if it passes through equal fractions.
    const oval = { ...el, h: 0.6 };
    expect(intrinsicAspect(oval)).toBeNull();
  });

  it('known objects keep their drawing aspect without an explicit one; explicit aspect still wins', () => {
    const car = blankElement({ id: 'car', type: 'object', asset: 'car', x: 0.1, y: 0.1, w: 0.6, h: 0.6 });
    expect(intrinsicAspect(car)).toBeCloseTo(100 / 70, 9);
    expect(intrinsicAspect({ ...car, aspect: 2 })).toBe(2);
    expect(intrinsicAspect({ ...car, asset: 'not-a-known-object' })).toBeNull();
    expect(intrinsicAspect(blankElement({ id: 'l', type: 'line', w: 0.3, h: 0.3 }))).toBeNull();
    expect(intrinsicAspect(blankElement({ id: 'r', type: 'rect', w: 0.3, h: 0.3 }))).toBeNull();
  });
});
