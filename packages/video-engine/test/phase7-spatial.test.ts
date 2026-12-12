import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GraphicSchema, StudioPlanSchema, TimelineSchema, blankElement, fitAspect, intrinsicAspect, parseLink, resolveElements, type GraphicElement } from '@vf/contracts';
import { resolveElements as legacyResolve } from '../../contracts/test/fixtures/spatial-legacy';
import { showcaseTimelines } from '../src/demos/showcase';
import { hebrewCaptionTimeline, relativityTimeline, waterCycleTimeline } from '../src/demos/stories';
import { libraryCatalogFixture } from '../src/studio/fixtures/library-catalog';
import { ingestStudioProviderPlan } from '../src/studio/provider-plan';

const ROOT = path.resolve(__dirname, '../../..');
const PROJECTS = path.join(ROOT, 'workspace', 'projects');

/** Saved artifacts on this machine (read-only). Missing folders simply give no cases. */
function savedFiles(stage: string, file: string): string[] {
  if (!existsSync(PROJECTS)) return [];
  const out: string[] = [];
  for (const project of readdirSync(PROJECTS)) {
    const dir = path.join(PROJECTS, project, 'stages', stage);
    if (!existsSync(dir)) continue;
    for (const hash of readdirSync(dir)) {
      const candidate = path.join(dir, hash, file);
      if (existsSync(candidate)) out.push(candidate);
    }
  }
  return out;
}

function legacyGraphicSets(): { name: string; width: number; height: number; elements: GraphicElement[] }[] {
  const sets: { name: string; width: number; height: number; elements: GraphicElement[] }[] = [];
  for (const file of savedFiles('studio_compose', 'timeline.json')) {
    const timeline = TimelineSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    for (const g of timeline.graphics) sets.push({ name: `${file}#${g.id}`, width: timeline.width, height: timeline.height, elements: g.elements });
  }
  const demos = [...showcaseTimelines(), relativityTimeline(''), waterCycleTimeline(''), hebrewCaptionTimeline('')];
  for (const timeline of demos) {
    for (const g of timeline.graphics) sets.push({ name: `demo:${timeline.title}#${g.id}`, width: timeline.width, height: timeline.height, elements: g.elements });
  }
  return sets;
}

/**
 * Intentional change (wave 2): elements whose drawing keeps an intrinsic aspect are now fitted by the
 * resolver too, so anchors and frame bounds sit on the drawn shape. That covers circles authored with
 * near-equal fractions (ellipse, ring) and known procedural objects without an explicit aspect (their
 * SVG already drew fitted). Those elements, and anything positioned from them (children, attach and
 * label links, connectors), are expected to move. Every other element must resolve exactly as before.
 */
function newlyFitted(elements: GraphicElement[]): { fitted: Set<string>; moved: Set<string> } {
  const fitted = new Set(elements.filter((e) => (e.aspect == null || !(e.aspect > 0)) && intrinsicAspect(e) !== null).map((e) => e.id));
  const moved = new Set(fitted);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of elements) {
      if (moved.has(e.id)) continue;
      const link = parseLink(e.link);
      const deps = [e.parent, ...(link.ok && link.link ? (link.link.kind === 'connect' ? [link.link.from, link.link.to] : [link.link.target]) : [])];
      if (deps.some((d) => d && moved.has(d))) {
        moved.add(e.id);
        grew = true;
      }
    }
  }
  return { fitted, moved };
}

describe('phase 7 backward compatibility', () => {
  it('every saved studio plan and studio timeline still parses', () => {
    for (const file of savedFiles('studio_plan', 'studio-plan.json')) {
      const result = StudioPlanSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      expect(result.success, file).toBe(true);
    }
    for (const file of [...savedFiles('studio_compose', 'timeline.json'), ...savedFiles('studio_render', 'timeline.json')]) {
      const result = TimelineSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      expect(result.success, file).toBe(true);
    }
  });

  it('old graphics resolve exactly as before (frame bounds, boxes, opacity) at many times', () => {
    const sets = legacyGraphicSets();
    expect(sets.length).toBeGreaterThan(5);
    let compared = 0;
    let refitted = 0;
    for (const set of sets) {
      const { fitted, moved } = newlyFitted(set.elements);
      for (const t of [0, 0.05, 0.13, 0.3, 0.5, 0.77, 0.95, 1]) {
        const before = legacyResolve(set.elements, t, set.width, set.height);
        for (const after of [resolveElements(set.elements, t, set.width, set.height), resolveElements(set.elements, t, set.width, set.height, { sceneSec: 11 })]) {
          for (const [id, old] of before) {
            const now = after.get(id)!;
            expect(now.valid, `${set.name} ${id}`).toBe(old.valid);
            if (moved.has(id)) {
              // A fitted shape keeps its box's center and stays inside it (when nothing it hangs from moved).
              const el = set.elements.find((e) => e.id === id)!;
              const parentMoved = !!el.parent && moved.has(el.parent);
              const linked = !!el.link;
              if (fitted.has(id) && !parentMoved && !linked && old.valid && old.w > 0 && old.h > 0) {
                const box = fitAspect(old.x, old.y, old.w, old.h, intrinsicAspect(el)!);
                expect([now.x, now.y, now.w, now.h].map((n) => Math.round(n * 1e6))).toEqual([box.x, box.y, box.w, box.h].map((n) => Math.round(n * 1e6)));
                refitted += 1;
              }
              continue;
            }
            expect(now.frame, `${set.name} ${id} @${t}`).toEqual(old.frame);
            expect([now.x, now.y, now.w, now.h, now.rotation, now.scale, now.opacity, now.draw]).toEqual([old.x, old.y, old.w, old.h, old.rotation, old.scale, old.opacity, old.draw]);
            expect(now.anchors).toEqual(old.anchors);
            compared += 1;
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
    // Saved and demo graphics do contain round shapes and objects, so the change is exercised.
    expect(refitted).toBeGreaterThan(0);
  });

  it('an identity camera leaves old frames unchanged', () => {
    for (const set of legacyGraphicSets().slice(0, 12)) {
      const before = legacyResolve(set.elements, 0.6, set.width, set.height);
      const after = resolveElements(set.elements, 0.6, set.width, set.height, { camera: { x: 0.5, y: 0.5, zoom: 1, rot: 0 } });
      const { moved } = newlyFitted(set.elements);
      for (const [id, old] of before) {
        if (moved.has(id)) continue;
        const now = after.get(id)!.frame;
        for (const key of ['x', 'y', 'w', 'h'] as const) expect(now[key]).toBeCloseTo(old.frame[key], 6);
      }
    }
  });
});

describe('phase 7 resolver features', () => {
  const W = 1000;
  const H = 1000;

  it('fits an intrinsic aspect inside the box, centered, and anchors follow the fitted box', () => {
    const el = blankElement({ id: 'car', type: 'object', asset: 'car', x: 0.1, y: 0.1, w: 0.6, h: 0.6, aspect: 2 });
    const r = resolveElements([el], 0, W, H).get('car')!;
    expect(r.frame).toEqual({ x: 100, y: 250, w: 600, h: 300 });
    expect(r.anchors.n).toEqual({ x: 400, y: 250 });
    const tall = resolveElements([{ ...el, aspect: 0.5 }], 0, W, H).get('car')!;
    expect(tall.frame).toEqual({ x: 250, y: 100, w: 300, h: 600 });
    // Null and non-positive aspect keep the box for shapes without an intrinsic drawing aspect.
    const box = blankElement({ id: 'box', type: 'rect', x: 0.1, y: 0.1, w: 0.6, h: 0.6 });
    expect(resolveElements([{ ...box, aspect: null }], 0, W, H).get('box')!.frame).toEqual({ x: 100, y: 100, w: 600, h: 600 });
    expect(resolveElements([{ ...box, aspect: -1 }], 0, W, H).get('box')!.frame).toEqual({ x: 100, y: 100, w: 600, h: 600 });
    // A known object with no explicit aspect keeps its drawing's aspect (car: 100/70), like the SVG does.
    const legacyCar = resolveElements([{ ...el, aspect: null }], 0, W, H).get('car')!.frame;
    expect(legacyCar.w).toBeCloseTo(600, 6);
    expect(legacyCar.h).toBeCloseTo(420, 6);
    expect(legacyCar.y).toBeCloseTo(190, 6);
  });

  it('applies choreography with real scene seconds', () => {
    const el = blankElement({ id: 'a', type: 'rect', x: 0.4, y: 0.4, w: 0.2, h: 0.2, choreo: { enter: { preset: 'rise', at: 0.5, dur: 1 } } });
    // 10 s scene: enter starts at 5 s.
    const before = resolveElements([el], 0.45, W, H, { sceneSec: 10 }).get('a')!;
    expect(before.opacity).toBe(0);
    const start = resolveElements([el], 0.5, W, H, { sceneSec: 10 }).get('a')!;
    expect(start.frame.y).toBeCloseTo(400 + 0.35 * 200, 6);
    const done = resolveElements([el], 0.7, W, H, { sceneSec: 10 }).get('a')!;
    expect(done.frame).toEqual({ x: 400, y: 400, w: 200, h: 200 });
    expect(done.opacity).toBe(1);
    expect(done.reveal).toBe(1);
    // Without opts the scene is assumed to be 8 s long.
    const assumed = resolveElements([el], 0.55, W, H).get('a')!.frame.y;
    expect(assumed).toBeCloseTo(resolveElements([el], 0.55, W, H, { sceneSec: 8 }).get('a')!.frame.y, 9);
    expect(assumed).not.toBeCloseTo(resolveElements([el], 0.55, W, H, { sceneSec: 10 }).get('a')!.frame.y, 3);
  });

  it('children follow a popping parent; a wipe clips the frame; staggered children enter in turn', () => {
    const group = blankElement({ id: 'g', type: 'group', x: 0, y: 0, w: 1, h: 1, choreo: { enter: { preset: 'fade', at: 0, stagger: 0.5 } } });
    const kids = [0, 1].map((i) => blankElement({ id: `k${i}`, type: 'rect', parent: 'g', x: 0.1 + i * 0.4, y: 0.1, w: 0.2, h: 0.2 }));
    const wipe = blankElement({ id: 'w', type: 'rect', x: 0, y: 0.5, w: 0.5, h: 0.1, choreo: { enter: { preset: 'wipe', at: 0, dur: 1 } } });
    const map = resolveElements([group, ...kids, wipe], 0.3 / 8, W, H);
    expect(map.get('g')!.opacity).toBe(1);
    expect(map.get('k0')!.opacity).toBeGreaterThan(0);
    expect(map.get('k1')!.opacity).toBe(0);
    const w = map.get('w')!;
    expect(w.frame.x).toBe(0);
    expect(w.frame.w).toBeGreaterThan(0);
    expect(w.frame.w).toBeLessThan(500);
    expect(w.revealMode).toBe('r');
  });

  it('camera frames are screen positions with parallax by depth', () => {
    const near = blankElement({ id: 'near', type: 'rect', x: 0.45, y: 0.45, w: 0.1, h: 0.1, depth: 1 });
    const far = blankElement({ id: 'far', type: 'rect', x: 0.45, y: 0.45, w: 0.1, h: 0.1, depth: -1 });
    const child = blankElement({ id: 'kid', type: 'rect', parent: 'far', x: 0, y: 0, w: 1, h: 1 });
    const camera = { x: 0.3, y: 0.5, zoom: 1.5, rot: 0 };
    const map = resolveElements([near, far, child], 0, W, H, { camera });
    const n = map.get('near')!;
    const f = map.get('far')!;
    expect(n.frame.w).toBeCloseTo(100 * (1 + 0.5 * 1.35), 6);
    expect(f.frame.w).toBeCloseTo(100 * (1 + 0.5 * 0.65), 6);
    // Near layers move farther from the center than far layers.
    expect(n.frame.x).toBeGreaterThan(f.frame.x);
    // Depth is inherited, and world anchors stay pre-camera for links.
    expect(map.get('kid')!.depth).toBe(-1);
    expect(map.get('kid')!.frame).toEqual(f.frame);
    expect(n.anchors.center).toEqual({ x: 500, y: 500 });
  });
});

describe('phase 7 provider ingest still accepts the library fixture', () => {
  it('compiles and validates every graphic', () => {
    const plan = ingestStudioProviderPlan(libraryCatalogFixture(), { music: true });
    expect(plan.graphics.length).toBeGreaterThanOrEqual(2);
    for (const g of plan.graphics) expect(GraphicSchema.safeParse(g).success).toBe(true);
  });
});
