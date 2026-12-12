import { describe, expect, it } from 'vitest';
import { StudioPlanSchema, type StudioProviderPlan } from '@vf/contracts';
import { StudioPlanIngestError, ingestStudioProviderPlan, studioPlanJsonSchema } from '../src/studio/provider-plan';

type Scene = StudioProviderPlan['scenes'][number];

const robot = (id: string) => ({
  id,
  label: '',
  start: 0,
  end: 0,
  background: 'solid' as const,
  color: '#0b1020',
  enabled: true,
  look: 'cinematic' as const,
  fidelity: 'illustrative' as const,
  nodes: [
    { id: 'room', parent: null, kind: 'rect' as const, x: 0, y: 0.6, w: 1, h: 0.4, fill: '#1f2937', text: null, style: null, data: null, motion: null },
    { id: 'bot', parent: null, kind: 'character' as const, x: 0.4, y: 0.3, w: 0.2, h: 0.5, fill: null, text: null, style: 'depth=0.2;role=subject', data: 'cast=unit7', motion: 'enter=rise@c1;pose=stand@0,reach@c2;face=neutral@0,surprised@c2;idle=breathe' },
    { id: 'photo', parent: null, kind: 'rect' as const, x: 0.7, y: 0.3, w: 0.15, h: 0.12, fill: '#e7c27a', text: null, style: null, data: null, motion: 'enter=pop@c2;emph=glow@0.8' },
  ],
  stage: 'kit=interior;time=night;seed=4',
  camera: 'zoom:0@1,1@1.12:easeInOut',
  finish: 'vignette=0.4;grain=0.15',
  transition: 'kind=fade;dur=0.5',
  focus: 'photo@c2-1',
  cues: ['the robot wakes', 'the photo'],
  intent: { understand: 'A robot finds a photo', change: 'It notices the photo', takeaway: 'Memory matters' },
});

const scene = (id: string, spokenText: string, graphic: Scene['graphic'] = robot(id), title = `Scene ${id}`): Scene => ({
  id,
  title,
  spokenText,
  purpose: 'Story beat',
  durationSec: 6,
  sourceRefs: [],
  graphic,
});

const plan = (scenes: Scene[], extra: Partial<StudioProviderPlan> = {}): StudioProviderPlan => ({
  title: 'MEMORY_001',
  language: 'en',
  interpretation: '',
  direction: '',
  scenes,
  music: false,
  soundEffects: [],
  ...extra,
});

describe('studio provider ingest (phase 7)', () => {
  it('keeps silent scenes when there is no narration (MEMORY_001)', () => {
    const out = ingestStudioProviderPlan(plan([scene('glitch', ''), scene('escape', '   '), scene('loop', '', null)]), { music: false, narration: 'none' });
    expect(out.scenes.map((s) => s.id)).toEqual(['glitch', 'escape', 'loop']);
    expect(out.scenes.every((s) => s.spokenText === '')).toBe(true);
    expect(out.graphics).toHaveLength(2);
    expect(out.language).toBe('en');
    expect(StudioPlanSchema.safeParse(out).success).toBe(true);
  });

  it('never drops a valid picture because its scene has no words', () => {
    const out = ingestStudioProviderPlan(plan([scene('a', 'Spoken words here.'), scene('b', '')]), { music: false, narration: 'system' });
    expect(out.scenes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(out.graphics.map((g) => g.id)).toEqual(['a', 'b']);
  });

  it('drops only scenes with nothing to show, and titles fall back to the picture label', () => {
    const labelled = { ...robot('c'), label: 'The facility' };
    const out = ingestStudioProviderPlan(plan([scene('a', 'Words.'), scene('b', '', null), scene('c', '', labelled, '')]), { music: false, narration: 'system' });
    expect(out.scenes.map((s) => s.id)).toEqual(['a', 'c']);
    expect(out.scenes[1]!.title).toBe('The facility');
    // Scene windows stay contiguous after a dropped scene.
    expect(out.graphics[1]!.start).toBe(6);
  });

  it('ingests cast and the new graphic fields', () => {
    const out = ingestStudioProviderPlan(
      plan([scene('a', 'The robot wakes. Then the photo.'), scene('b', '')], {
        cast: [{ id: 'unit7', body: 'robot', name: 'Unit 7', palette: 'outfit=#94a3b8;accent=#22d3ee', features: 'eyes=round;antenna=1' }],
      }),
      { music: false, narration: 'system' },
    );
    expect(out.cast).toEqual([{ id: 'unit7', body: 'robot', name: 'Unit 7', palette: { outfit: '#94a3b8', accent: '#22d3ee' }, features: { eyes: 'round', antenna: '1' } }]);
    const g = out.graphics[0]!;
    expect(g.stage).toEqual({ kit: 'interior', time: 'night', seed: 4 });
    expect(g.camera?.tracks[0]?.prop).toBe('zoom');
    expect(g.finish).toEqual({ vignette: 0.4, grain: 0.15 });
    expect(g.transition).toEqual({ kind: 'fade', dur: 0.5 });
    expect(g.focus).toEqual([{ target: 'photo', from: 2 / 3, to: 1, cue: 'c2' }]);
    expect(g.cues?.map((c) => c.phrase)).toEqual(['the robot wakes', 'the photo']);
    expect(g.intent?.takeaway).toBe('Memory matters');
    const bot = g.elements.find((e) => e.id === 'bot')!;
    expect(bot).toMatchObject({ type: 'character', asset: 'unit7', depth: 0.2, role: 'subject' });
    expect(bot.choreo).toEqual({ enter: { preset: 'rise', at: 1 / 3, cue: 'c1' }, idle: 'breathe' });
    expect(bot.poses?.[1]).toEqual({ t: 2 / 3, pose: 'reach', ease: 'easeInOut', cue: 'c2' });
  });

  it('a plan without cast keeps the stored shape of older plans', () => {
    const out = ingestStudioProviderPlan(plan([scene('a', 'One.'), scene('b', 'Two.')]), { music: false });
    expect('cast' in out).toBe(false);
  });

  it('classifies failures: empty answers are retryable, undrawable pictures are not', () => {
    const textOnly = { ...robot('x'), nodes: [{ id: 't', parent: null, kind: 'text' as const, x: 0, y: 0, w: 1, h: 1, fill: null, text: 'Title', style: null, data: null, motion: null }] };
    try {
      ingestStudioProviderPlan(plan([scene('a', 'One.', textOnly), scene('b', 'Two.', textOnly)]), { music: false });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(StudioPlanIngestError);
      expect((error as StudioPlanIngestError).code).toBe('STUDIO_PLAN_NOT_ILLUSTRATED');
      expect((error as StudioPlanIngestError).retryable).toBe(false);
    }
    try {
      ingestStudioProviderPlan(plan([scene('a', '', null, ' ')]), { music: false, narration: 'system' });
      expect.unreachable();
    } catch (error) {
      expect((error as StudioPlanIngestError).code).toBe('STUDIO_PLAN_EMPTY');
      expect((error as StudioPlanIngestError).retryable).toBe(true);
    }
  });

  it('the strict provider schema requires the new nullable fields', () => {
    const schema = JSON.stringify(studioPlanJsonSchema());
    for (const key of ['"stage"', '"camera"', '"finish"', '"transition"', '"focus"', '"cues"', '"intent"', '"cast"', '"character"']) expect(schema).toContain(key);
  });
});
