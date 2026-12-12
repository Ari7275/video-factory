import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AiProviderError } from '@vf/ai-provider';
import { StudioPlanIngestError } from '@vf/video-engine';
import { CancelledError, StageError } from '../src/common/errors';
import { WorkspaceService } from '../src/common/workspace.service';
import { SourceMediaEntity, VideoVersionEntity, ProjectEntity, RenderJobEntity } from '../src/entities';
import { STAGE_DEFINITIONS } from '../src/pipeline/stages';
import { STUDIO_STAGE_VERSIONS, studioPlanFailure } from '../src/pipeline/studio-run';
import { StudioService } from '../src/studio/studio.service';

const root = mkdtempSync(path.join(tmpdir(), 'vf-wave2-api-'));
process.env.VF_WORKSPACE = root;
const ws = new WorkspaceService();
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('studio plan failures', () => {
  it('maps an ingest error to a StageError with its code, hint and retry advice', () => {
    const empty = studioPlanFailure(new StudioPlanIngestError('STUDIO_PLAN_EMPTY', 'No scenes.', 'Try again.', true));
    expect(empty).toBeInstanceOf(StageError);
    expect(empty).toMatchObject({ code: 'STUDIO_PLAN_EMPTY', hint: 'Try again.', retryable: true });
    const drawn = studioPlanFailure(new StudioPlanIngestError('STUDIO_PLAN_NOT_ILLUSTRATED', 'No pictures.', 'Simplify.', false));
    expect(drawn).toMatchObject({ code: 'STUDIO_PLAN_NOT_ILLUSTRATED', retryable: false });
  });

  it('keeps provider, cancellation and budget errors, and wraps anything else as retryable', () => {
    const provider = studioPlanFailure(new AiProviderError('AUTH_REQUIRED', 'Signed out', 'Sign in.'));
    expect(provider).toBeInstanceOf(StageError);
    expect((provider as StageError).code).toBe('AUTH_REQUIRED');
    const cancelled = new CancelledError();
    expect(studioPlanFailure(cancelled)).toBe(cancelled);
    const budget = new StageError('AI_BUDGET', 'Budget used.', null, false);
    expect(studioPlanFailure(budget)).toBe(budget);
    expect(studioPlanFailure(new Error('bad json'))).toMatchObject({ code: 'STUDIO_PLAN_INVALID', retryable: true });
  });
});

describe('stage versions (cached outputs are invalidated)', () => {
  it('bumps the studio stages for phase 7 wave 2', () => {
    expect(STUDIO_STAGE_VERSIONS).toMatchObject({ plan: 4, compose: 5, review: 4, render: 5 });
  });

  it('bumps the footage stages whose outputs changed', () => {
    const version = (name: string) => STAGE_DEFINITIONS.find((s) => s.name === name)!.version;
    expect(version('plan')).toBeGreaterThanOrEqual(7);
    expect(version('validate_plan')).toBeGreaterThanOrEqual(7);
    expect(version('timeline')).toBeGreaterThanOrEqual(5);
    expect(version('captions')).toBeGreaterThanOrEqual(5);
    expect(version('preview')).toBeGreaterThanOrEqual(8);
    expect(version('quality_review')).toBeGreaterThanOrEqual(6);
    expect(version('final_render')).toBeGreaterThanOrEqual(3);
  });
});

describe('storyboard edits and zero-AI re-renders are studio-only', () => {
  const STUDIO = '11111111-1111-4111-8111-111111111111';
  const FOOTAGE = '22222222-2222-4222-8222-222222222222';
  const versionOf = (projectId: string) => ({ id: projectId.replace(/^1|^2/, '3'), projectId, artifacts: {} });
  const fakeDb = {
    getRepository(entity: unknown) {
      if (entity === VideoVersionEntity) return { findOneBy: async ({ id }: { id: string }) => [versionOf(STUDIO), versionOf(FOOTAGE)].find((v) => v.id === id) ?? null };
      if (entity === ProjectEntity) return { findOneBy: async ({ id }: { id: string }) => ({ id, name: 'p', status: 'ready' }) };
      if (entity === SourceMediaEntity) return { findOneBy: async ({ projectId }: { projectId: string }) => (projectId === FOOTAGE ? { id: 'm', projectId } : null) };
      if (entity === RenderJobEntity) return { findOne: async () => ({ id: 'busy' }) };
      throw new Error('unexpected repository');
    },
  };
  const service = new StudioService(fakeDb as never, ws, {} as never, {} as never);
  for (const id of [STUDIO, FOOTAGE]) {
    mkdirSync(path.join(ws.projectDir(id), 'studio'), { recursive: true });
    writeFileSync(path.join(ws.projectDir(id), 'studio', 'brief.json'), '{}');
  }

  it('rejects a project that edits an uploaded video', async () => {
    await expect(service.rerender(versionOf(FOOTAGE).id, 'none')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.savePlan(versionOf(FOOTAGE).id, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a project with no creative brief', async () => {
    rmSync(path.join(ws.projectDir(STUDIO), 'studio', 'brief.json'));
    await expect(service.rerender(versionOf(STUDIO).id, 'none')).rejects.toBeInstanceOf(BadRequestException);
    writeFileSync(path.join(ws.projectDir(STUDIO), 'studio', 'brief.json'), '{}');
  });

  it('lets a studio project through to the next check (here: a job is already running)', async () => {
    await expect(service.rerender(versionOf(STUDIO).id, 'none')).rejects.toThrow('A job is already running');
    await expect(service.savePlan(versionOf(STUDIO).id, {})).rejects.toThrow('A job is already running');
  });
});
