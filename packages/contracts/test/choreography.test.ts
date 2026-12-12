import { describe, expect, it } from 'vitest';
import {
  EASINGS,
  IDENTITY_CHOREO,
  MOTION_PRESETS,
  applyCameraToPoint,
  applyCueTimes,
  cameraAt,
  cameraMatrix,
  choreoContext,
  colorAt,
  cubicBezier,
  evaluateChoreo,
  expressionAt,
  normalizePreset,
  parallaxFactor,
  poseAt,
  resolveCueTimes,
} from '../src/choreography';
import { GraphicSchema, blankElement, type GraphicElement } from '../src/graphics';

const el = (choreo: GraphicElement['choreo'], extra: Partial<GraphicElement> = {}) => blankElement({ id: 'a', type: 'rect', choreo, ...extra });

describe('easing', () => {
  it('cubic-bezier evaluators hit the endpoints and are monotone for standard curves', () => {
    for (const ease of [EASINGS.standard, EASINGS.decelerate, EASINGS.accelerate, EASINGS.expoOut]) {
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      let prev = 0;
      for (let u = 0.05; u <= 1; u += 0.05) {
        const v = ease(u);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = v;
      }
    }
    // Decelerate is ahead of linear early, accelerate behind.
    expect(EASINGS.decelerate(0.3)).toBeGreaterThan(0.3);
    expect(EASINGS.accelerate(0.3)).toBeLessThan(0.3);
    // Linear bezier is the identity.
    expect(cubicBezier(0, 0, 1, 1)(0.37)).toBeCloseTo(0.37, 5);
  });

  it('backOut overshoots and settles', () => {
    const peak = Math.max(...Array.from({ length: 50 }, (_, i) => EASINGS.backOut(i / 49)));
    expect(peak).toBeGreaterThan(1.05);
    expect(EASINGS.backOut(1)).toBe(1);
  });
});

describe('evaluateChoreo', () => {
  it('is exactly the identity without choreography', () => {
    expect(evaluateChoreo(blankElement({ id: 'x', type: 'rect' }), 3, 8)).toEqual(IDENTITY_CHOREO);
  });

  it('hides before the enter and after the exit', () => {
    const e = el({ enter: { preset: 'fade', at: 0.25 }, exit: { preset: 'fade', at: 0.75 } });
    expect(evaluateChoreo(e, 1.9, 8).opacity).toBe(0);
    expect(evaluateChoreo(e, 3, 8).opacity).toBe(1);
    expect(evaluateChoreo(e, 6.2, 8).opacity).toBeGreaterThan(0);
    expect(evaluateChoreo(e, 6.2, 8).opacity).toBeLessThan(1);
    expect(evaluateChoreo(e, 7, 8).opacity).toBe(0);
  });

  it('pop dips, overshoots to ~1.08 and settles at 1', () => {
    const e = el({ enter: { preset: 'pop', at: 0 } });
    const samples = Array.from({ length: 56 }, (_, i) => evaluateChoreo(e, i * 0.01, 8).scale);
    expect(samples[0]).toBeCloseTo(0.6, 5);
    expect(Math.min(...samples.slice(0, 10))).toBeLessThan(0.6);
    expect(Math.max(...samples)).toBeGreaterThan(1.06);
    expect(Math.max(...samples)).toBeLessThanOrEqual(1.0801);
    expect(evaluateChoreo(e, 0.6, 8).scale).toBe(1);
  });

  it('rise starts 35% of the box low and decelerates into place', () => {
    const e = el({ enter: { preset: 'rise', at: 0, dur: 1 } });
    expect(evaluateChoreo(e, 0, 8).dy).toBeCloseTo(0.35, 5);
    const half = evaluateChoreo(e, 0.5, 8).dy;
    expect(half).toBeLessThan(0.35 * 0.25);
    expect(evaluateChoreo(e, 1.2, 8).dy).toBe(0);
  });

  it('draw, wipe and typewrite expose reveal values', () => {
    expect(evaluateChoreo(el({ enter: { preset: 'draw', at: 0 } }), 0.45, 8).draw).toBeGreaterThan(0.3);
    const wipe = evaluateChoreo(el({ enter: { preset: 'wipe', at: 0 } }), 0.35, 8);
    expect(wipe.revealMode).toBe('r');
    expect(wipe.reveal).toBeGreaterThan(0);
    expect(wipe.reveal).toBeLessThan(1);
    const type = evaluateChoreo(el({ enter: { preset: 'typewrite', at: 0 } }, { text: 'Hello world, this is typed' }), 0.3, 8);
    expect(type.revealMode).toBe('text');
    expect(type.reveal).toBeGreaterThan(0);
  });

  it('applies the cue lead only to cue-anchored motion', () => {
    const plain = el({ enter: { preset: 'fade', at: 0.5 } });
    const cued = el({ enter: { preset: 'fade', at: 0.5, cue: 'c1' } });
    expect(evaluateChoreo(plain, 3.95, 8).opacity).toBe(0);
    expect(evaluateChoreo(cued, 3.95, 8).opacity).toBeGreaterThan(0);
  });

  it('emphasis returns to identity after its window', () => {
    for (const preset of MOTION_PRESETS.emph) {
      const e = el({ emph: [{ preset, at: 0.5 }] });
      const mid = evaluateChoreo(e, 4.3, 8);
      const changed = mid.scale !== 1 || mid.dx !== 0 || mid.dy !== 0 || mid.rot !== 0 || mid.glow !== 0;
      expect(changed, preset).toBe(true);
      expect(evaluateChoreo(e, 5.5, 8)).toEqual(IDENTITY_CHOREO);
    }
  });

  it('idle bob is small, continuous and phase-shifted by id', () => {
    const a = el({ idle: 'bob' });
    const b = { ...a, id: 'other' };
    const values = Array.from({ length: 100 }, (_, i) => evaluateChoreo(a, 1 + i * 0.05, 8).dy);
    expect(Math.max(...values.map(Math.abs))).toBeLessThanOrEqual(0.0201);
    expect(Math.max(...values)).toBeGreaterThan(0.015);
    expect(evaluateChoreo(a, 2, 8).dy).not.toBeCloseTo(evaluateChoreo(b, 2, 8).dy, 6);
    // Deterministic.
    expect(evaluateChoreo(a, 2.37, 8)).toEqual(evaluateChoreo(a, 2.37, 8));
  });

  it('every preset produces finite state at every time', () => {
    const all = [
      ...MOTION_PRESETS.enter.map((p) => el({ enter: { preset: p, at: 0.1 } })),
      ...MOTION_PRESETS.exit.map((p) => el({ exit: { preset: p, at: 0.5 } })),
      ...MOTION_PRESETS.idle.map((p) => el({ idle: p })),
    ];
    for (const e of all) {
      for (let t = 0; t <= 8; t += 0.07) {
        const s = evaluateChoreo(e, t, 8);
        for (const v of [s.dx, s.dy, s.scale, s.sx, s.sy, s.rot, s.opacity, s.draw, s.glow, s.reveal]) expect(Number.isFinite(v)).toBe(true);
        expect(s.opacity).toBeGreaterThanOrEqual(0);
        expect(s.opacity).toBeLessThanOrEqual(1);
      }
    }
  });

  it('unknown presets fall back to safe defaults', () => {
    expect(normalizePreset('enter', 'explode')).toBe('fade');
    expect(normalizePreset('emph', 'wiggle')).toBe('pulse');
    expect(normalizePreset('idle', 'dance')).toBeNull();
    expect(normalizePreset('enter', 'POP')).toBe('pop');
  });

  it('staggered groups delay each child', () => {
    const group = blankElement({ id: 'g', type: 'group', choreo: { enter: { preset: 'rise', at: 0, stagger: 0.2 } } });
    const kids = [0, 1, 2].map((i) => blankElement({ id: `k${i}`, type: 'rect', parent: 'g' }));
    const ctx = choreoContext([group, ...kids]);
    expect(ctx.get('g')?.staggerGroup).toBe(true);
    expect(ctx.get('k2')?.delay).toBeCloseTo(0.4, 6);
    expect(evaluateChoreo(group, 0, 8, ctx.get('g')).opacity).toBe(1);
    expect(evaluateChoreo(kids[2]!, 0.3, 8, ctx.get('k2')).opacity).toBe(0);
    expect(evaluateChoreo(kids[0]!, 0.3, 8, ctx.get('k0')).opacity).toBeGreaterThan(0);
  });
});

describe('keyed attributes', () => {
  it('interpolates colors in RGB and snaps expressions', () => {
    const e = el(null, { colors: [{ t: 0, fill: '#000000' }, { t: 1, fill: '#ffffff' }], expressions: [{ t: 0, face: 'neutral' }, { t: 0.5, face: 'surprised' }] });
    expect(colorAt(e, 0)).toBe('#000000');
    expect(colorAt(e, 1)).toBe('#ffffff');
    const mid = colorAt(e, 0.5)!;
    expect(mid.slice(1, 3)).toBe(mid.slice(3, 5));
    expect(mid).not.toBe('#000000');
    expect(mid).not.toBe('#ffffff');
    expect(expressionAt(e, 0.4)).toBe('neutral');
    expect(expressionAt(e, 0.6)).toBe('surprised');
  });

  it('blends poses shortly before each key', () => {
    const e = el(null, { poses: [{ t: 0, pose: 'stand', ease: 'easeInOut' }, { t: 0.5, pose: 'reach', ease: 'easeInOut' }] });
    expect(poseAt(e, 0.2)).toEqual({ from: 'stand', to: 'reach', mix: 0 });
    expect(poseAt(e, 0.475)!.mix).toBeGreaterThan(0.3);
    expect(poseAt(e, 0.9)).toEqual({ from: 'reach', to: 'reach', mix: 0 });
  });
});

describe('camera', () => {
  it('defaults to the identity and the identity matrix', () => {
    expect(cameraAt({ id: 'g', camera: null }, 0.5)).toEqual({ x: 0.5, y: 0.5, zoom: 1, rot: 0 });
    const m = cameraMatrix({ x: 0.5, y: 0.5, zoom: 1, rot: 0 }, 1920, 1080, 0.7);
    expect(m.a).toBeCloseTo(1);
    expect(m.e).toBeCloseTo(0);
    expect(m.f).toBeCloseTo(0);
  });

  it('samples keys, clamps zoom and shakes deterministically', () => {
    const graphic = { id: 'g', camera: { tracks: [{ prop: 'zoom' as const, keys: [{ t: 0, v: 1, ease: 'linear' as const }, { t: 1, v: 9, ease: 'linear' as const }] }], shake: 0.5 } };
    const a = cameraAt(graphic, 0.5, 8);
    expect(a.zoom).toBe(5);
    expect(cameraAt(graphic, 1, 8).zoom).toBe(6);
    expect(a).toEqual(cameraAt(graphic, 0.5, 8));
    expect(a.x).not.toBe(0.5);
  });

  it('puts the focus point at the frame center, with parallax by depth', () => {
    const cam = { x: 0.25, y: 0.5, zoom: 2, rot: 0 };
    const p = applyCameraToPoint({ x: 480, y: 540 }, cam, 1920, 1080, 0);
    expect(p.x).toBeCloseTo(960);
    expect(p.y).toBeCloseTo(540);
    // Far layers move less, near layers more.
    const far = applyCameraToPoint({ x: 960, y: 540 }, cam, 1920, 1080, -1);
    const near = applyCameraToPoint({ x: 960, y: 540 }, cam, 1920, 1080, 1);
    const mid = applyCameraToPoint({ x: 960, y: 540 }, cam, 1920, 1080, 0);
    expect(far.x - 960).toBeGreaterThan(0);
    expect(far.x - 960).toBeLessThan(mid.x - 960);
    expect(near.x - 960).toBeGreaterThan(mid.x - 960);
    expect(parallaxFactor(-1)).toBeCloseTo(0.65);
    expect(parallaxFactor(undefined)).toBe(1);
    expect(parallaxFactor(5)).toBeCloseTo(1.35);
  });
});

describe('cues', () => {
  const words = (text: string, start: number, step = 0.4) => text.split(' ').map((w, i) => ({ text: w, start: start + i * step, end: start + i * step + 0.3 }));

  it('finds phrases case-, punctuation- and order-aware inside the scene window', () => {
    const w = [...words('Before this scene.', 0), ...words('The Sun pulls the Earth, and the Moon follows the Earth.', 10)];
    const times = resolveCueTimes({ cues: [{ id: 'c1', phrase: 'the earth' }, { id: 'c2', phrase: 'moon follows' }, { id: 'c3', phrase: 'EARTH!' }] }, w, 10, 8);
    expect(times.c1).toBeCloseTo((10 + 3 * 0.4 - 10) / 8, 5);
    expect(times.c2).toBeCloseTo((10 + 7 * 0.4 - 10) / 8, 5);
    // Searched after the previous cue: the second "Earth".
    expect(times.c3).toBeCloseTo((10 + 10 * 0.4 - 10) / 8, 5);
  });

  it('is Hebrew-safe: ignores niqqud and common prefixes', () => {
    const w = words('כוח הכבידה מושך את הירח אל כדור הארץ', 0, 0.5);
    const times = resolveCueTimes({ cues: [{ id: 'c1', phrase: 'יָרֵחַ' }, { id: 'c2', phrase: 'כדור ארץ' }] }, w, 0, 5);
    expect(times.c1).toBeCloseTo(2 / 5, 5);
    expect(times.c2).toBeCloseTo(3 / 5, 5);
  });

  it('keeps hints or spreads unresolved cues', () => {
    const times = resolveCueTimes({ cues: [{ id: 'c1', phrase: 'missing words', t: 0.3 }, { id: 'c2', phrase: 'also missing' }] }, [], 0, 8);
    expect(times).toEqual({ c1: 0.3, c2: 2 / 3 });
  });

  it('applyCueTimes retimes only cue-anchored values and keeps the graphic valid', () => {
    const graphic = GraphicSchema.parse({
      id: 'g',
      start: 0,
      end: 8,
      background: 'solid',
      color: null,
      elements: [
        blankElement({ id: 'a', type: 'rect', choreo: { enter: { preset: 'pop', at: 0.2, cue: 'c1' }, exit: { preset: 'fade', at: 0.9 } }, colors: [{ t: 0.1, fill: '#ff0000', cue: 'c1' }] }),
        blankElement({ id: 'b', type: 'rect' }),
      ],
      cues: [{ id: 'c1', phrase: 'x', t: null }],
      focus: [{ target: 'a', from: 0.1, to: 0.5, cue: 'c1', cueEnd: null }],
      camera: { tracks: [{ prop: 'zoom', keys: [{ t: 0, v: 1, ease: 'linear' }, { t: 0.4, v: 1.3, ease: 'easeInOut', cue: 'c1' }] }] },
    });
    const next = applyCueTimes(graphic, { c1: 0.6 });
    expect(next.elements[0]!.choreo!.enter!.at).toBe(0.6);
    expect(next.elements[0]!.choreo!.exit!.at).toBe(0.9);
    expect(next.elements[0]!.colors![0]!.t).toBe(0.6);
    expect(next.elements[1]).toBe(graphic.elements[1]);
    expect(next.focus![0]).toMatchObject({ from: 0.6, to: 0.6 });
    expect(next.camera!.tracks[0]!.keys[1]!.t).toBe(0.6);
    expect(next.cues![0]!.t).toBe(0.6);
    expect(GraphicSchema.safeParse(next).success).toBe(true);
  });
});

describe('review fixes', () => {
  it('slows an idle spin down before the exit instead of unwinding it', async () => {
    const { evaluateChoreo } = await import('../src/choreography');
    const el = { id: 'wheel', text: null, choreo: { idle: 'spin', exit: { preset: 'fade', at: 0.9 } } };
    let prev = -Infinity;
    for (let t = 0; t <= 7.2; t += 0.05) {
      const rot = evaluateChoreo(el, t, 8).rot;
      expect(rot).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = rot;
    }
    expect(prev).toBeGreaterThan(180);
  });

  it('returns the per-axis choreography scale from resolveElements', async () => {
    const { resolveElements } = await import('../src/spatial');
    const { blankElement } = await import('../src/graphics');
    const el = { ...blankElement({ id: 'u', type: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2 }), choreo: { enter: { preset: 'unfold', at: 0 } } };
    const node = resolveElements([el], 0.02, 1000, 1000).get('u')!;
    expect(node.sy).toBeGreaterThan(0);
    expect(node.sy).toBeLessThan(1);
    expect(node.sx).toBe(1);
    const plain = resolveElements([blankElement({ id: 'p', type: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2 })], 0.5, 1000, 1000).get('p')!;
    expect('sx' in plain).toBe(false);
  });

  it('keeps pose transitions about 0.4 s long whatever the scene length', async () => {
    const { poseAt } = await import('../src/choreography');
    const el = { poses: [{ t: 0, pose: 'stand', ease: 'linear' as const }, { t: 0.5, pose: 'wave', ease: 'linear' as const }] };
    // 40 s scene: 0.4 s is 0.01 of the scene, so 0.2 s before the key the mix is halfway.
    expect(poseAt(el, 0.495, 40)!.mix).toBeCloseTo(0.5, 5);
    expect(poseAt(el, 0.475, 8)!.mix).toBeCloseTo(0.5, 5);
  });
});
