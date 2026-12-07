import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assertUuid, UnsafePathError, WorkspaceService } from '../src/common/workspace.service';
import { hashObject, stableStringify } from '../src/common/hash';
import { stagesForKind } from '../src/pipeline/jobs.service';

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
    expect(stagesForKind('transcribe')).toContain('analyze_visual');
  });
});
