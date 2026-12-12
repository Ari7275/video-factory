import { describe, expect, it } from 'vitest';
import { arrowHead, subpathReveal, truncatePolyline } from '../src/graphics';

describe('path reveal', () => {
  it('reveals subpaths in order so heads follow shafts', () => {
    expect(subpathReveal([{ length: 90 }, { length: 10 }], 0.5)).toEqual([50, 0]);
    expect(subpathReveal([{ length: 90 }, { length: 10 }], 0.95)).toEqual([90, 5]);
    expect(subpathReveal([{ length: 90 }, { length: 10 }], 1)).toEqual([90, 10]);
    expect(subpathReveal([{ length: 90 }, { length: 10 }], 0)).toEqual([0, 0]);
  });

  it('truncates a polyline at a length', () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
    expect(truncatePolyline(pts, 15)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }]);
    expect(truncatePolyline(pts, 0)).toEqual([]);
  });
});

describe('arrowhead', () => {
  it('grows with the drawn line and is never full size at the start', () => {
    const none = arrowHead(500, 0, 4, 1080);
    const early = arrowHead(500, 10, 4, 1080);
    const full = arrowHead(500, 500, 4, 1080);
    expect(none.length).toBe(0);
    expect(early.length).toBeGreaterThan(0);
    expect(early.length).toBeLessThan(full.length);
    expect(full.length).toBeCloseTo(1080 * 0.018);
  });

  it('stays proportional on short arrows', () => {
    expect(arrowHead(20, 20, 4, 1080).length).toBeLessThanOrEqual(9);
  });
});
