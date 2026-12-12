import { describe, expect, it } from 'vitest';
import { GraphicSchema, type Graphic } from '../src/graphics';
import {
  AiStudioGraphicWireSchema,
  compileIncomingGraphic,
  parseCameraWire,
  parseCastWire,
  parseCuesWire,
  parseFinishWire,
  parseFocusWire,
  parseStageWire,
  parseTransitionWire,
  type AiGraphicNode,
} from '../src/semantic';
import { StudioProviderPlanSchema } from '../src/studio';

const node = (partial: Partial<AiGraphicNode> & Pick<AiGraphicNode, 'id' | 'kind'>): AiGraphicNode => ({
  parent: null,
  x: 0.1,
  y: 0.1,
  w: 0.3,
  h: 0.3,
  fill: '#22d3ee',
  text: null,
  style: null,
  data: null,
  motion: null,
  ...partial,
});

const wire = (nodes: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'g',
  label: 'Test',
  start: 0,
  end: 8,
  background: 'solid',
  color: '#0b1020',
  enabled: true,
  look: 'scientific',
  fidelity: 'conceptual',
  nodes,
  ...extra,
});

const compile = (nodes: unknown[], extra: Record<string, unknown> = {}): Graphic => GraphicSchema.parse(compileIncomingGraphic(wire(nodes, extra)));

describe('studio wire: graphic-level fields', () => {
  it('parses stage, camera, finish, transition, focus, cues and intent', () => {
    const g = compile([node({ id: 'earth', kind: 'object', data: 'planet' }), node({ id: 'moon', kind: 'ellipse' })], {
      stage: 'kit=space;time=night;seed=3;horizon=0.72;palette=#F59E0B',
      camera: 'zoom:0@1,c2@1.3:easeInOut;x:0@0.5,1@0.62|shake=0.2',
      finish: 'vignette=0.3;grain=0.1;haze=2;light=-90',
      transition: 'kind=zoom;dur=0.6',
      focus: 'earth@c1-c2|ghost@0.2-0.4|moon@0.5',
      cues: ['the Earth', 'pulls the Moon@0.7'],
      intent: { understand: 'Gravity pulls', change: 'Moon orbit bends', takeaway: 'Orbits are falling' },
    });
    expect(g.stage).toEqual({ kit: 'space', time: 'night', seed: 3, horizon: 0.72, palette: '#f59e0b' });
    expect(g.cues).toEqual([
      { id: 'c1', phrase: 'the Earth', t: null },
      { id: 'c2', phrase: 'pulls the Moon', t: 0.7 },
    ]);
    const zoom = g.camera!.tracks.find((tr) => tr.prop === 'zoom')!;
    expect(zoom.keys[1]).toMatchObject({ t: 0.7, v: 1.3, ease: 'easeInOut', cue: 'c2' });
    expect(g.camera!.shake).toBe(0.2);
    expect(g.finish).toEqual({ vignette: 0.3, grain: 0.1, haze: 1, light: 270 });
    expect(g.transition).toEqual({ kind: 'zoom', dur: 0.6 });
    // Unknown targets are dropped; cue refs keep their ids for compose to retime.
    expect(g.focus).toEqual([
      { target: 'earth', from: 1 / 3, to: 0.7, cue: 'c1', cueEnd: 'c2' },
      { target: 'moon', from: 0.5, to: 1 },
    ]);
    expect(g.intent?.takeaway).toBe('Orbits are falling');
  });

  it('falls back safely on unknown values', () => {
    expect(parseStageWire('kit=volcano')).toEqual({ kit: 'abstract' });
    expect(parseStageWire('night city')?.kit).toBe('night-city');
    expect(parseStageWire('kit=none')).toBeNull();
    expect(parseStageWire('kit=lab;palette=url(http://x)')).toEqual({ kit: 'lab' });
    expect(parseTransitionWire('kind=explode')).toEqual({ kind: 'cut' });
    expect(parseTransitionWire('fade')).toEqual({ kind: 'fade' });
    expect(parseCameraWire('zoom:0@99;pan:0@1')).toEqual({ tracks: [{ prop: 'zoom', keys: [{ t: 0, v: 6, ease: 'easeInOut' }] }] });
    expect(parseCameraWire('zoom:c9@2')).toBeNull();
    expect(parseFinishWire('glow=abc')).toBeNull();
    expect(parseFocusWire('bad id@0-1|ok@c4-1')).toEqual([{ target: 'ok', from: 0, to: 1 }]);
    expect(parseCuesWire(['', ' second ', ...Array.from({ length: 10 }, () => 'x')]).map((c) => c.id)).toEqual(['c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  });

  it('a wire graphic without the new fields compiles exactly as before (no new keys)', () => {
    const out = compileIncomingGraphic(wire([node({ id: 'a', kind: 'rect' })])) as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(['background', 'color', 'elements', 'enabled', 'end', 'fidelity', 'id', 'label', 'look', 'start']);
    const el = (out.elements as Record<string, unknown>[])[0]!;
    for (const key of ['choreo', 'depth', 'aspect', 'role', 'poses', 'colors', 'expressions', 'variant', 'state', 'lead']) expect(el[key]).toBeUndefined();
  });

  it('accepts older provider outputs without the new fields', () => {
    const scene = { id: 's1', title: 'T', spokenText: '', purpose: '', durationSec: 5, sourceRefs: [], graphic: wire([node({ id: 'a', kind: 'rect' })]) };
    const plan = { title: 'x', language: 'en', interpretation: '', direction: '', scenes: [scene], music: false, soundEffects: [] };
    expect(StudioProviderPlanSchema.safeParse(plan).success).toBe(true);
    expect(AiStudioGraphicWireSchema.safeParse(wire([])).success).toBe(true);
  });
});

describe('studio wire: node motion and style', () => {
  it('parses choreography segments with cue refs, durations and stagger', () => {
    const g = compile(
      [
        node({ id: 'grp', kind: 'group', motion: 'stagger=0.08;enter=rise@c1' }),
        node({
          id: 'a',
          kind: 'rect',
          parent: 'grp',
          motion: 'opacity:0@0:easeOut,1@0.2:easeOut;enter=pop@c2/0.8;exit=fade@0.95;emph=pulse@c3,shake@0.8,glow@0.9,flash@0.95;idle=bob',
        }),
        node({ id: 'b', kind: 'rect', motion: 'enter=explode@0.3;idle=dance;emph=pulse@c7' }),
      ],
      { cues: ['one', 'two', 'three'] },
    );
    const [grp, a, b] = g.elements;
    expect(grp!.choreo!.enter).toEqual({ preset: 'rise', at: 0.25, cue: 'c1', stagger: 0.08 });
    expect(a!.tracks).toHaveLength(1);
    expect(a!.choreo!.enter).toEqual({ preset: 'pop', at: 0.5, cue: 'c2', dur: 0.8 });
    expect(a!.choreo!.exit).toEqual({ preset: 'fade', at: 0.95 });
    expect(a!.choreo!.emph!.map((c) => c.preset)).toEqual(['pulse', 'shake', 'glow']);
    expect(a!.choreo!.emph![0]!.cue).toBe('c3');
    expect(a!.choreo!.idle).toBe('bob');
    // Unknown preset -> safe default; unknown idle dropped; unknown cue -> default time without a cue id.
    expect(b!.choreo).toEqual({ enter: { preset: 'fade', at: 0.3 }, emph: [{ preset: 'pulse', at: 0.5 }] });
  });

  it('parses pose, face and color keys for characters', () => {
    const g = compile(
      [
        node({
          id: 'hero',
          kind: 'character',
          data: 'cast=ava',
          style: 'variant=casual;depth=0.4;role=subject;aspect=0.5',
          motion: 'pose=stand@0,reach@c1:backOut,bad pose@0.5;face=neutral@0,surprised@c1;color=#22D3EE@0,#f43f5e@c1,url(x)@0.9',
        }),
      ],
      { cues: ['look'] },
    );
    const hero = g.elements[0]!;
    expect(hero.type).toBe('character');
    expect(hero.asset).toBe('ava');
    expect(hero).toMatchObject({ variant: 'casual', depth: 0.4, role: 'subject', aspect: 0.5 });
    expect(hero.poses).toEqual([
      { t: 0, pose: 'stand', ease: 'easeInOut' },
      { t: 0.5, pose: 'reach', ease: 'backOut', cue: 'c1' },
    ]);
    expect(hero.expressions).toEqual([
      { t: 0, face: 'neutral' },
      { t: 0.5, face: 'surprised', cue: 'c1' },
    ]);
    expect(hero.colors).toEqual([
      { t: 0, fill: '#22d3ee' },
      { t: 0.5, fill: '#f43f5e', cue: 'c1' },
    ]);
  });

  it('clamps style keys and gives known objects their intrinsic aspect', () => {
    const g = compile([
      node({ id: 'car', kind: 'object', data: 'car', style: 'depth=-3;role=hero;state=on;lead=1' }),
      node({ id: 'free', kind: 'object', data: 'planet', style: 'aspect=0' }),
    ]);
    expect(g.elements[0]).toMatchObject({ depth: -1, state: 'on', lead: true, aspect: 100 / 70 });
    expect(g.elements[0]!.role).toBeUndefined();
    expect(g.elements[1]!.aspect).toBeNull();
  });
});

describe('robustness: one bad node never drops the picture', () => {
  it('caps tracks, keys and values, and truncates labels', () => {
    const motion = ['x', 'y', 'w', 'h', 'rotation', 'scale', 'opacity', 'draw', 'along', 'x'].map((p) => `${p}:0@1`).join(';');
    const keyed = `opacity:${Array.from({ length: 14 }, (_, i) => `${i / 20}@${i % 2}`).join(',')}`;
    const g = compile([
      node({ id: 'busy', kind: 'rect', motion }),
      node({ id: 'keyed', kind: 'rect', motion: keyed }),
      node({ id: 'chart', kind: 'chart', data: '1,2,3,4,5,6,7,8,9,10,11,12' }),
      node({ id: 'bars', kind: 'plot', data: 'mode=bar;values=1,2;labels=a very long label that exceeds the limit|b' }),
      node({ id: 'dots', kind: 'particles', data: '1,2,3,4,5,6,7,8,9,10' }),
    ]);
    expect(g.elements.map((e) => e.id)).toEqual(['busy', 'keyed', 'chart', 'bars', 'bars-axis', 'bars-b0', 'bars-l0', 'bars-b1', 'bars-l1', 'dots']);
    expect(g.elements[0]!.tracks).toHaveLength(9);
    expect(g.elements[1]!.tracks[0]!.keys).toHaveLength(12);
    expect(g.elements[2]!.values).toHaveLength(8);
    expect(g.elements.find((e) => e.id === 'bars-l0')!.text!.length).toBeLessThanOrEqual(24);
    expect(g.elements.find((e) => e.id === 'dots')!.values).toHaveLength(8);
  });

  it('sanitizes paint: no url(), long fills become null', () => {
    const g = compile([
      node({ id: 'a', kind: 'rect', fill: 'url(http://evil.example/x.png)', style: 'stroke=url(http://evil.example)' }),
      node({ id: 'b', kind: 'rect', fill: `linear(90,#000000,#ffffff)${' '.repeat(40)}x` }),
      node({ id: 'c', kind: 'flow', fill: 'url(x)', data: 'nodes=A|B;edges=0-1' }),
    ]);
    const json = JSON.stringify(g);
    expect(json).not.toContain('url(');
    expect(g.elements.find((e) => e.id === 'a')).toMatchObject({ fill: null, stroke: null });
    expect(g.elements.find((e) => e.id === 'b')!.fill).toBeNull();
  });

  it('drops only the invalid node and its children', () => {
    const g = compile([
      node({ id: 'ok', kind: 'rect' }),
      node({ id: 'bad', kind: 'text', text: 'x', style: 'anchors=' + 'a=0,0;'.repeat(100) }),
      { ...node({ id: 'weird', kind: 'rect' }), kind: 'hologram' },
      node({ id: 'group', kind: 'group' }),
      node({ id: 'kid', kind: 'rect', parent: 'group' }),
      node({ id: 'x'.repeat(40), kind: 'rect' }),
      node({ id: 'ok', kind: 'ellipse' }),
    ]);
    // Over-long strings are truncated, unknown kinds skipped, duplicate ids keep the first.
    expect(g.elements.map((e) => e.id)).toEqual(['ok', 'bad', 'group', 'kid', 'x'.repeat(32)]);
    expect(g.elements[0]!.type).toBe('rect');
  });

  it('allows up to 80 compiled elements', () => {
    const nodes = Array.from({ length: 32 }, (_, i) => node({ id: `f${i}`, kind: 'flow', data: 'nodes=A|B|C' }));
    const g = compile(nodes);
    expect(g.elements.length).toBe(80);
  });
});

describe('cast', () => {
  it('sanitizes ids, colors and features, and caps the cast at 4', () => {
    const cast = parseCastWire([
      { id: 'ava', body: 'human', name: 'Ava', palette: 'skin=#C68642;hair=url(x);outfit=#2563eb', features: 'hair=short;glasses=1;bad key=x' },
      { id: 'ava', body: 'robot', name: 'dup', palette: '', features: '' },
      { id: 'unit 7', body: 'alien', name: '', palette: '', features: '' },
      { id: '<script>', body: 'robot', name: 'x', palette: '', features: '' },
      { id: 'c', body: 'creature', name: 'c', palette: '', features: '' },
      { id: 'd', body: 'robot', name: 'd', palette: '', features: '' },
      { id: 'e', body: 'robot', name: 'e', palette: '', features: '' },
    ]);
    expect(cast.map((m) => m.id)).toEqual(['ava', 'unit-7', 'c', 'd']);
    expect(cast[0]).toEqual({ id: 'ava', body: 'human', name: 'Ava', palette: { skin: '#c68642', outfit: '#2563eb' }, features: { hair: 'short', glasses: '1' } });
    expect(cast[1]).toMatchObject({ body: 'human', name: 'unit-7' });
  });
});

describe('review fixes', () => {
  it('drops children of a wire node that could not be parsed', async () => {
    const { compileIncomingGraphic } = await import('../src/semantic');
    const node = (id: string, kind: string, parent: string | null = null) => ({ id, parent, kind, x: 0.1, y: 0.1, w: 0.2, h: 0.2, fill: null, text: null, style: null, data: null, motion: null });
    const g = compileIncomingGraphic({ id: 'g', label: 'g', start: 0, end: 4, background: 'transparent', color: null, enabled: true, nodes: [node('ok', 'rect'), node('bad', 'not-a-kind'), node('kid', 'rect', 'bad')] }) as { elements: { id: string }[] };
    expect(g.elements.map((e) => e.id)).toEqual(['ok']);
  });

  it('keeps a nested staggering group marked as a stagger group whatever the authoring order', async () => {
    const { choreoContext } = await import('../src/choreography');
    const { blankElement } = await import('../src/graphics');
    const enter = { preset: 'rise', at: 0, stagger: 0.1 };
    const els = [
      { ...blankElement({ id: 'leaf', type: 'rect', parent: 'inner' }) },
      { ...blankElement({ id: 'inner', type: 'group', parent: 'outer' }), choreo: { enter } },
      { ...blankElement({ id: 'outer', type: 'group' }), choreo: { enter } },
    ];
    expect(choreoContext(els).get('inner')?.staggerGroup).toBe(true);
  });
});
