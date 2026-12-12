import { describe, expect, it } from 'vitest';
import { blankElement } from '@vf/contracts';
import { diagnoseGraphic } from '../src/planning/motion-diagnostics';

describe('paint diagnostics', () => {
  it('flags fills and strokes the renderer will not paint', () => {
    const bad = blankElement({ id: 'bad', type: 'rect', x: 0.1, y: 0.1, w: 0.3, h: 0.3, fill: 'url(http://example.com/a.svg)', stroke: 'linear(90,#000000)' });
    const good = blankElement({ id: 'good', type: 'ellipse', x: 0.5, y: 0.5, w: 0.3, h: 0.3, fill: 'radial(#38bdf8,#102849)', stroke: '#ffffff' });
    const issues = diagnoseGraphic({ id: 'g', start: 0, end: 1, background: 'solid', color: '#111111', elements: [bad, good] }, { width: 1080, height: 1920 });
    const paint = issues.filter((i) => i.code === 'PAINT_INVALID');
    expect(paint.map((i) => i.elementId)).toEqual(['bad']);
    expect(paint[0].actual).toContain('fill');
    expect(paint[0].actual).toContain('stroke');
  });
});
