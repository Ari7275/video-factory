import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assertUuid, UnsafePathError, WorkspaceService } from '../src/common/workspace.service';
import { hashObject, stableStringify } from '../src/common/hash';
import { repairOutcomeFromLog, stagesForKind } from '../src/pipeline/jobs.service';
import { STAGE_DEFINITIONS } from '../src/pipeline/stages';
import { claimAiCall } from '../src/pipeline/ai-session';
import { AiProviderError } from '@vf/ai-provider';

const root = mkdtempSync(path.join(tmpdir(), 'vf-ws-'));
process.env.VF_WORKSPACE = root;
const ws = new WorkspaceService();
const PID = '0b6c2c7e-1f7a-4d2b-9a4e-3f1d2c3b4a5e';

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('WorkspaceService path safety', () => {
  it('resolves paths inside the workspace', () => {
    expect(ws.inside('projects', PID)).toBe(path.join(root, 'projects', PID));
    expect(ws.rel(ws.projectDir(PID))).toBe(`projects/${PID}`);
  });

  it('rejects traversal, absolute stored paths and NUL bytes', () => {
    expect(() => ws.inside('..', 'etc', 'passwd')).toThrow(UnsafePathError);
    expect(() => ws.inside('projects/../../x')).toThrow(UnsafePathError);
    expect(() => ws.abs('/etc/passwd')).toThrow(UnsafePathError);
    expect(() => ws.inside('a\0b')).toThrow(UnsafePathError);
    expect(() => ws.rel('/etc/passwd')).toThrow(UnsafePathError);
  });

  it('validates identifiers and stage segments', () => {
    expect(() => assertUuid('../../etc')).toThrow(UnsafePathError);
    expect(() => ws.projectDir('not-a-uuid')).toThrow(UnsafePathError);
    expect(() => ws.stageDir(PID, '../plan', 'abcdef0123456789')).toThrow(UnsafePathError);
    expect(() => ws.stageDir(PID, 'plan', 'xyz')).toThrow(UnsafePathError);
    expect(ws.stageDir(PID, 'plan', 'abcdef0123456789')).toBe(path.join(root, 'projects', PID, 'stages', 'plan', 'abcdef0123456789'));
  });
});

describe('stage cache hashing', () => {
  it('is independent of key order and sensitive to values', () => {
    expect(stableStringify({ b: 1, a: { d: [1, 2], c: null } })).toBe(stableStringify({ a: { c: null, d: [1, 2] }, b: 1 }));
    expect(hashObject({ a: 1, b: 2 })).toBe(hashObject({ b: 2, a: 1 }));
    expect(hashObject({ a: 1 })).not.toBe(hashObject({ a: 2 }));
    expect(hashObject({ a: 1 })).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('pipeline stage selection', () => {
  it('runs only the analysis prefix for transcribe jobs and everything for generate jobs', () => {
    expect(stagesForKind('transcribe')).toContain('transcribe');
    expect(stagesForKind('transcribe')).not.toContain('plan');
    expect(stagesForKind('generate')).toHaveLength(17);
    expect(stagesForKind('generate')).toContain('quality_review');
    expect(stagesForKind('generate')).not.toContain('studio_plan');
    expect(stagesForKind('studio')).toEqual(['studio_ingest', 'studio_plan', 'studio_narrate', 'studio_compose', 'studio_review', 'studio_render']);
    expect(stagesForKind('transcribe')).toContain('analyze_visual');
  });

  it('keeps source-analysis stages cacheable while later editorial stages move', () => {
    const versions = Object.fromEntries(STAGE_DEFINITIONS.map((s) => [s.name, s.version]));
    expect(versions.normalize).toBe(2);
    expect(versions.transcribe).toBe(2);
    expect(versions.extract_audio).toBe(2);
    expect(versions.plan).toBeGreaterThanOrEqual(5);
    expect(versions.validate_plan).toBeGreaterThanOrEqual(4);
    expect(versions.timeline).toBeGreaterThanOrEqual(4);
  });
});

describe('AI invocation budget', () => {
  it('stops at the shared job limit and does not consume the refused call', () => {
    const calls = { n: 0 };
    for (let i = 0; i < 4; i++) calls.n = claimAiCall(calls.n, 4);
    expect(calls.n).toBe(4);
    expect(() => claimAiCall(calls.n, 4)).toThrow(AiProviderError);
    expect(calls.n).toBe(4);
  });

  it('reads a rejected repair from an older job log', () => {
    const line = JSON.stringify({ message: 'Repair was not applied: Codex output failed schema validation:\n- graphics: Too big: expected array to have <=8 items' });
    expect(repairOutcomeFromLog(`${line}\n`)).toContain('<=8 items');
    expect(repairOutcomeFromLog('{"message":"Job completed successfully."}')).toBeNull();
  });
});
