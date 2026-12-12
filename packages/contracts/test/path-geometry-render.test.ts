import { describe, expect, it } from 'vitest';
import { fitAspectBox, measurePath, shadowFilter, shapeAspect } from '../src/index';

function maxChordDeviation(points: { x: number; y: number }[], exact: (u: number) => { x: number; y: number }) {
  // Distance from points sampled on the true curve to the flattened polyline.
  let worst = 0;
  for (let i = 0; i <= 200; i++) {
    const p = exact(i / 200);
    let best = Infinity;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const b = points[k];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
      best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

describe('curve flattening', () => {
  it('keeps a symmetric S-curve (midpoint on the chord) smooth', () => {
    // The chord midpoint (50,50) lies on the curve: the old midpoint-only test drew one straight line.
    const m = measurePath('M 0 50 C 50 0 50 100 100 50', { width: 600, height: 600 });
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const pts = m.measured.subpaths[0].points;
    expect(pts.length).toBeGreaterThan(10);
    const cubic = (u: number) => {
      const v = 1 - u;
      const x = v ** 3 * 0 + 3 * v * v * u * 50 + 3 * v * u * u * 50 + u ** 3 * 100;
      const y = v ** 3 * 50 + 3 * v * v * u * 0 + 3 * v * u * u * 100 + u ** 3 * 50;
      return { x: x * 6, y: y * 6 };
    };
    expect(maxChordDeviation(pts, cubic)).toBeLessThan(1);
  });

  it('smooths the S shorthand used by planner nerves', () => {
    const m = measurePath('M 22 7 C 8 30 53 33 51 52 S 62 87 100 98', { width: 275, height: 230 });
    expect(m.ok && m.measured.subpaths[0].points.length).toBeGreaterThan(16);
  });

  it('flattens large arcs finely enough at render size', () => {
    const m = measurePath('M 0 50 A 50 50 0 1 1 100 50', { width: 1000, height: 1000 });
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const circle = (u: number) => ({ x: 500 - 500 * Math.cos(Math.PI * u), y: 500 - 500 * Math.sin(Math.PI * u) });
    expect(maxChordDeviation(m.measured.subpaths[0].points, circle)).toBeLessThan(1);
  });

  it('keeps straight segments exact and lengths stable', () => {
    const m = measurePath('M 0 0 L 100 0', { width: 200, height: 50 });
    expect(m.ok && m.measured.length).toBeCloseTo(200, 6);
  });
});

describe('shape fitting', () => {
  it('treats equal authored fractions of an ellipse or ring as a circle', () => {
    expect(shapeAspect('ellipse', 0.3, 0.3)).toBe(1);
    expect(shapeAspect('ring', 0.3, 0.305)).toBe(1);
    // Wave 2: near-equal fractions (within 15%) are authored circles, even in portrait (gravity baseline).
    expect(shapeAspect('ellipse', 0.36, 0.38)).toBe(1);
    expect(shapeAspect('ellipse', 0.29, 0.34)).toBe(1);
    expect(shapeAspect('ring', 0.46, 0.5)).toBe(1);
    // A clearly oval shape still fills its box.
    expect(shapeAspect('ellipse', 0.3, 0.4)).toBeNull();
    expect(shapeAspect('ellipse', 0.6, 0.2)).toBeNull();
    expect(shapeAspect('rect', 0.3, 0.3)).toBeNull();
  });

  it('prefers an explicit aspect', () => {
    expect(shapeAspect('object', 0.2, 0.5, 2)).toBe(2);
    expect(shapeAspect('ellipse', 0.3, 0.3, 0.5)).toBe(0.5);
    expect(shapeAspect('ellipse', 0.3, 0.3, null)).toBe(1);
  });

  it('fits the largest centered box of the aspect', () => {
    expect(fitAspectBox(324, 576, 1)).toEqual({ x: 0, y: 126, w: 324, h: 324 });
    expect(fitAspectBox(400, 100, 2)).toEqual({ x: 100, y: 0, w: 200, h: 100 });
    expect(fitAspectBox(400, 100, 0)).toEqual({ x: 0, y: 0, w: 400, h: 100 });
  });
});

describe('shadowFilter', () => {
  it('turns look shadows into drop-shadow filters', () => {
    expect(shadowFilter('0 18px 40px rgba(0,0,0,0.35)')).toBe('drop-shadow(0px 18px 40px rgba(0,0,0,0.35))');
    expect(shadowFilter('0 8px 0 rgba(63,29,46,0.12)', 0.5)).toBe('drop-shadow(0px 4px 0px rgba(63,29,46,0.12))');
    expect(shadowFilter('none')).toBeNull();
    expect(shadowFilter('url(x)')).toBeNull();
  });
});

describe('review fixes', () => {
  it('does not flatten a collinear overshooting curve into its chord', () => {
    const m = measurePath('M0 50 C 150 50 -50 50 100 50', { width: 100, height: 100 });
    expect(m.ok).toBe(true);
    if (m.ok) expect(m.measured.subpaths[0].length).toBeGreaterThan(130);
  });

  it('clamps an explicit aspect like the layout solver', () => {
    expect(shapeAspect('rect', 0.3, 0.3, 500)).toBe(20);
    expect(shapeAspect('rect', 0.3, 0.3, 0.001)).toBe(0.05);
  });
});
