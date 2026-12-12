import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { baseColor, cssPaint, linearVector, parsePaint, shade, svgId } from '../src/paint';
import { svgPaint } from '../src/paint-svg';
import { ProceduralObject } from '../src/objects';

describe('paint parsing', () => {
  it('accepts colors and the gradient forms', () => {
    expect(parsePaint('#38bdf8')).toEqual({ kind: 'solid', color: '#38bdf8' });
    expect(parsePaint('radial(#38bdf8,#102849)')).toEqual({ kind: 'radial', stops: ['#38bdf8', '#102849'] });
    expect(parsePaint('linear(135, #AA0000, #00aa00, #0000aa)')).toEqual({ kind: 'linear', angle: 135, stops: ['#aa0000', '#00aa00', '#0000aa'] });
    expect(parsePaint('rgba(0,0,0,0.5)')?.kind).toBe('solid');
  });

  it('rejects anything that could fetch or inject', () => {
    expect(parsePaint('url(http://x/y.svg)')).toBeNull();
    expect(parsePaint('red;background:url(x)')).toBeNull();
    expect(cssPaint('url(http://x)', '#123456')).toBe('#123456');
  });

  it('builds CSS gradients and base tones', () => {
    expect(cssPaint('radial(#38bdf8,#102849)', '#000')).toBe('radial-gradient(circle, #38bdf8, #102849)');
    expect(cssPaint(null, '#abcdef')).toBe('#abcdef');
    expect(baseColor('linear(90,#112233,#445566)', '#000')).toBe('#112233');
    expect(shade('#102030', 16)).toBe('#203040');
    expect(shade('#fff', -15)).toBe('#f0f0f0');
  });

  it('maps CSS angles to SVG gradient vectors', () => {
    expect(linearVector(90)).toEqual({ x1: 0, y1: 0.5, x2: 1, y2: 0.5 });
    expect(linearVector(180)).toEqual({ x1: 0.5, y1: 0, x2: 0.5, y2: 1 });
    const d = linearVector(45);
    expect(d.x1).toBeCloseTo(0);
    expect(d.y2).toBeCloseTo(0);
  });

  it('makes safe ids', () => {
    expect(svgId('a b', '«r1»')).toBe('vf-ab-r1');
  });
});

describe('SVG paint', () => {
  it('references a gradient definition instead of a CSS string', () => {
    const p = svgPaint('radial(#38bdf8,#102849)', '#fff', 'g1');
    expect(p.ref).toBe('url(#g1)');
    const html = renderToStaticMarkup(h('svg', null, p.def));
    expect(html).toContain('<radialGradient id="g1"');
    expect(html).toContain('stop-color="#102849"');
  });

  it('uses user space when asked (straight strokes have empty bounding boxes)', () => {
    const p = svgPaint('linear(90,#000000,#ffffff)', '#fff', 'g2', { x: 0, y: 0, w: 200, h: 10 });
    const html = renderToStaticMarkup(h('svg', null, p.def));
    expect(html).toContain('gradientUnits="userSpaceOnUse"');
    expect(html).toContain('x2="200"');
  });

  it('draws gradient objects through defs (no black planet)', () => {
    const html = renderToStaticMarkup(h(ProceduralObject, { name: 'planet', paint: 'radial(#38bdf8,#102849)', fallback: '#fff', detail: 2 }));
    expect(html).not.toMatch(/fill="(?:radial|linear)/);
    expect(html).not.toContain('gradient(');
    expect(html).toMatch(/<circle[^>]+fill="url\(#vf-obj-[A-Za-z0-9_-]+\)"/);
    // Night-side and highlight tones derive from the first stop. The default planet has no ring.
    expect(html).toContain(`fill="${shade('#38bdf8', -40)}"`);
    expect(html).toContain(`stroke="${shade('#38bdf8', 48)}"`);
  });
});
