import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_GENERATION_SETTINGS, studioCallCap, type StudioSection } from '@vf/contracts';
import type { AiProvider, StructuredRequest, StructuredResult } from '@vf/ai-provider';
import { describe, expect, it } from 'vitest';
import { alignScriptToSpeech } from '../src/studio/align';
import { compileStudioTimeline } from '../src/studio/compile';
import { LIBRARY_SOURCE, libraryCatalogFixture } from '../src/studio/fixtures/library-catalog';
import { buildStudioPlanPrompt, ingestStudioProviderPlan, planStudioWithProvider } from '../src/studio/provider-plan';

const template = readFileSync(path.join(process.cwd(), 'prompts/studio-plan.md'), 'utf8');

function sections(): StudioSection[] {
  return LIBRARY_SOURCE.split(/\n\s*\n/).map((text, index) => ({
    id: `s${index + 1}`,
    assetId: null,
    page: index + 1,
    heading: null,
    text: text.trim(),
    startSec: null,
    endSec: null,
  }));
}

function request(instructions: string) {
  return {
    title: 'How a catalog finds a book',
    sections: sections(),
    instructions,
    audience: 'a curious twelve year old',
    tone: 'calm',
    targetDurationSec: 45,
    narration: 'system' as const,
    music: true,
    intelligence: 'balanced' as const,
    settings: { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '16:9' as const, style: 'educational' as const },
    template,
  };
}

describe('studio provider planning', () => {
  it('keeps creative instructions out of the source block', () => {
    const prompt = buildStudioPlanPrompt(request('Use a chart, and speak to a curious twelve year old.'));
    const instructions = prompt.split('<<<INSTRUCTIONS')[1]?.split('INSTRUCTIONS>>>')[0] ?? '';
    const source = prompt.split('<<<SOURCE')[1]?.split('SOURCE>>>')[0] ?? '';
    expect(instructions).toContain('curious twelve year old');
    expect(source).toContain('call number');
    expect(source).not.toContain('curious twelve year old');
    expect(prompt).toContain('Balanced');
  });

  it('compiles a fixture through the production planner into illustrated scenes', async () => {
    let reserved = 0;
    const provider: AiProvider = {
      id: 'fixture',
      label: 'Fixture',
      async health() {
        return { id: 'fixture', available: true, authenticated: true, authMode: 'none', version: 'test', detail: 'fixture' };
      },
      async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
        await req.beforeAttempt?.(1);
        const parsed = req.schema.parse(libraryCatalogFixture());
        return { data: parsed, raw: JSON.stringify(parsed), provider: 'fixture', model: null, durationMs: 1, attempts: 1 };
      },
    };
    const { plan } = await planStudioWithProvider(provider, {
      ...request('Use a chart, and speak to a curious twelve year old.'),
      beforeAttempt: () => {
        reserved += 1;
      },
    });
    expect(reserved).toBe(1);
    expect(plan.graphics.length).toBeGreaterThanOrEqual(4);
    expect(plan.scenes.every((scene) => scene.subject === null)).toBe(true);
    expect(plan.interpretation).toContain('lending rules');
    const compiled = compileStudioTimeline({
      plan,
      settings: { ...DEFAULT_GENERATION_SETTINGS, aspectRatio: '16:9' },
      sceneDurations: plan.scenes.map((scene) => ({ id: scene.id, durationSec: scene.durationSec })),
    });
    expect(compiled.timeline.videoSrc).toBe('');
    expect(compiled.timeline.overlays).toHaveLength(0);
    expect(compiled.timeline.graphics.length).toBe(plan.graphics.length);
    const types = compiled.timeline.graphics.flatMap((graphic) => graphic.elements.map((element) => element.type));
    expect(types).toContain('path');
    expect(types).toContain('rect');
    expect(types.some((type) => type === 'arrow' || type === 'chart')).toBe(true);
    expect(compiled.timeline.graphics.flatMap((graphic) => graphic.elements.map((element) => element.asset))).not.toContain('heart');
    expect(compiled.timeline.captions.pages.length).toBeGreaterThan(0);
    expect(compiled.srt.toLowerCase()).toContain('catalog');
    expect(compiled.timings.durationSec).toBeGreaterThanOrEqual(30);
    expect(compiled.timings.durationSec).toBeLessThanOrEqual(60);
    expect(ingestStudioProviderPlan(libraryCatalogFixture(), { music: false }).operations).not.toContain('music');
  });

  it('stops a studio profile at four calls and economy at one', () => {
    expect(studioCallCap('balanced', 4)).toBe(4);
    expect(studioCallCap('quality', 8)).toBe(4);
    expect(studioCallCap('economy', 4)).toBe(1);
    expect(studioCallCap('balanced', 2)).toBe(2);
  });
});

describe('alignScriptToSpeech', () => {
  it('uses recognizer times when the word counts are close', () => {
    const result = alignScriptToSpeech('A catalog is a map', [
      { text: 'A', start: 0.1, end: 0.3 },
      { text: 'catalog', start: 0.3, end: 0.8 },
      { text: 'is', start: 0.8, end: 1 },
      { text: 'a', start: 1, end: 1.1 },
      { text: 'map', start: 1.1, end: 1.5 },
    ], { start: 0, end: 2 });
    expect(result.method).toBe('aligned');
    expect(result.words.map((word) => word.text).join(' ')).toBe('A catalog is a map');
    expect(result.words[1]?.start).toBeCloseTo(0.3);
  });

  it('falls back to the measured line when recognition does not match', () => {
    const result = alignScriptToSpeech('A catalog is a map of the shelves', [
      { text: 'hello', start: 0.2, end: 0.4 },
    ], { start: 0, end: 4 });
    expect(result.method).toBe('estimated');
    expect(result.words[0]?.start).toBeGreaterThanOrEqual(0);
    expect(result.words.at(-1)?.end).toBeLessThanOrEqual(4);
  });
});
