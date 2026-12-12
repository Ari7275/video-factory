import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  GenerationSettingsSchema,
  StudioProviderPlanSchema,
  type GenerationSettings,
  type StudioPlan,
  type StudioProviderPlan,
} from '@vf/contracts';
import { ingestStudioProviderPlan } from '../studio/provider-plan';

/**
 * A benchmark fixture: a deterministic provider-shaped plan (the same wire format a live model returns)
 * plus the settings and narration source to render it with. Rendering goes through the production
 * ingest, compiler and renderer. Nothing here calls a model.
 */
export interface BenchmarkFixture {
  name: string;
  description: string;
  /** Partial generation settings; the rest are the production defaults. */
  settings: GenerationSettings;
  audience: string;
  narration: {
    /** `system` speaks each scene with the local macOS voice; `reuse` takes a saved project's narration; `none` is silent. */
    mode: 'system' | 'reuse' | 'none';
    voice: string | null;
    rate: number;
    /** For `reuse`: the version whose `studio_narrate` output (beats.json + voice) is reused, read-only. */
    projectId: string | null;
    versionId: string | null;
  };
  /** Extra timestamps (seconds) to extract frames at, besides one per scene. */
  frames: number[];
  plan: StudioProviderPlan;
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Fixtures are JSON files kept next to this module's source (tsc does not copy them into dist). */
export function benchmarkFixturesDir(): string {
  const candidates = [
    path.resolve(__dirname, 'fixtures'),
    path.resolve(__dirname, '..', '..', 'src', 'benchmark', 'fixtures'),
  ];
  return candidates.find((dir) => existsSync(dir)) ?? candidates[1]!;
}

export function listBenchmarkFixtures(): string[] {
  const dir = benchmarkFixturesDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -5))
    .filter((name) => NAME.test(name))
    .sort();
}

export function loadBenchmarkFixture(name: string): BenchmarkFixture {
  if (!NAME.test(name)) throw new Error(`Invalid fixture name "${name}".`);
  const file = path.join(benchmarkFixturesDir(), `${name}.json`);
  if (!existsSync(file)) throw new Error(`No fixture "${name}". Available: ${listBenchmarkFixtures().join(', ') || 'none'}.`);
  return parseBenchmarkFixture(name, JSON.parse(readFileSync(file, 'utf8')) as unknown);
}

export function parseBenchmarkFixture(name: string, raw: unknown): BenchmarkFixture {
  if (!raw || typeof raw !== 'object') throw new Error(`Fixture "${name}" is not an object.`);
  const input = raw as Record<string, unknown>;
  const plan = StudioProviderPlanSchema.parse(input.plan);
  const settings = GenerationSettingsSchema.parse({ language: plan.language, aspectRatio: '16:9', ...(input.settings as object | undefined) });
  const narrationIn = (input.narration ?? {}) as Record<string, unknown>;
  const mode = narrationIn.mode === 'reuse' || narrationIn.mode === 'none' ? narrationIn.mode : 'system';
  const projectId = typeof narrationIn.projectId === 'string' ? narrationIn.projectId : null;
  const versionId = typeof narrationIn.versionId === 'string' ? narrationIn.versionId : null;
  if (mode === 'reuse' && (!projectId || !UUID.test(projectId) || !versionId || !UUID.test(versionId))) {
    throw new Error(`Fixture "${name}" reuses narration but has no valid projectId/versionId.`);
  }
  const rate = typeof narrationIn.rate === 'number' && narrationIn.rate >= 90 && narrationIn.rate <= 300 ? narrationIn.rate : 165;
  const voice = typeof narrationIn.voice === 'string' && /^[A-Za-z0-9 ._()-]{1,60}$/.test(narrationIn.voice) ? narrationIn.voice : null;
  const frames = Array.isArray(input.frames) ? input.frames.filter((t): t is number => typeof t === 'number' && t >= 0 && t < 3600) : [];
  return {
    name,
    description: typeof input.description === 'string' ? input.description.slice(0, 500) : '',
    settings,
    audience: typeof input.audience === 'string' ? input.audience.slice(0, 200) : '',
    narration: { mode, voice, rate, projectId, versionId },
    frames,
    plan,
  };
}

/** The production ingest, with the same options the studio pipeline passes. */
export function ingestBenchmarkFixture(fixture: BenchmarkFixture): StudioPlan {
  return ingestStudioProviderPlan(fixture.plan, {
    music: fixture.plan.music,
    narration: fixture.narration.mode === 'none' ? 'none' : 'system',
    captions: fixture.settings.operations.captions !== 'off',
  });
}

/** Production's music mood for a style (see studio_compose). */
export function bedMoodFor(style: GenerationSettings['style']): 'energetic' | 'focused' | 'calm' {
  return style === 'energetic' ? 'energetic' : style === 'educational' ? 'focused' : 'calm';
}

/**
 * Differences between a fixture's spoken text and the narration it reuses. Reused audio only stays in sync
 * when scene ids and words match, so the harness reports every mismatch instead of guessing.
 */
export function narrationMismatches(plan: StudioPlan, reused: { sceneDurations: { id: string }[] }, spoken: Record<string, string> | null): string[] {
  const issues: string[] = [];
  const ids = new Set(reused.sceneDurations.map((scene) => scene.id));
  for (const scene of plan.scenes) {
    if (!ids.has(scene.id)) issues.push(`scene ${scene.id} has no reused narration timing`);
    const original = spoken?.[scene.id];
    if (original !== undefined && normalize(original) !== normalize(scene.spokenText)) issues.push(`scene ${scene.id} spoken text differs from the reused narration`);
  }
  return issues;
}

function normalize(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
