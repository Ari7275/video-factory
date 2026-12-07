import { Injectable } from '@nestjs/common';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH_RE = /^[0-9a-f]{16,64}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;

export class UnsafePathError extends Error {}

export function assertUuid(id: string, what = 'id'): string {
  if (!UUID_RE.test(id)) throw new UnsafePathError(`Invalid ${what}`);
  return id;
}

export function resolveRepoRoot(): string {
  // apps/api/dist -> repo root
  return path.resolve(__dirname, '..', '..', '..', '..');
}

/**
 * Owns the on-disk layout. Every path handed out is resolved inside the workspace root,
 * and every caller-supplied segment is validated against a strict whitelist.
 */
@Injectable()
export class WorkspaceService {
  readonly root: string;
  readonly repoRoot: string;

  constructor() {
    this.repoRoot = resolveRepoRoot();
    this.root = path.resolve(process.env.VF_WORKSPACE ?? path.join(this.repoRoot, 'workspace'));
    for (const dir of ['db', 'models', 'cache', 'tmp', 'tmp/uploads', 'tmp/codex', 'projects', 'music']) {
      mkdirSync(path.join(this.root, dir), { recursive: true });
    }
  }

  /** Resolves segments under the workspace root, rejecting traversal. */
  inside(...segments: string[]): string {
    for (const s of segments) {
      if (s.includes('\0')) throw new UnsafePathError('Invalid path');
    }
    const resolved = path.resolve(this.root, ...segments);
    if (resolved !== this.root && !resolved.startsWith(this.root + path.sep)) {
      throw new UnsafePathError('Path escapes the workspace');
    }
    return resolved;
  }

  /** Converts a stored workspace-relative path to an absolute path, safely. */
  abs(relative: string): string {
    if (path.isAbsolute(relative)) throw new UnsafePathError('Stored paths must be relative');
    return this.inside(relative);
  }

  rel(absolute: string): string {
    const r = path.relative(this.root, absolute);
    if (r.startsWith('..') || path.isAbsolute(r)) throw new UnsafePathError('Path is outside the workspace');
    return r.split(path.sep).join('/');
  }

  projectDir(projectId: string): string {
    return this.inside('projects', assertUuid(projectId, 'project id'));
  }

  stageDir(projectId: string, stage: string, hash: string): string {
    if (!SAFE_SEGMENT.test(stage) || !HASH_RE.test(hash)) throw new UnsafePathError('Invalid stage path');
    return path.join(this.projectDir(projectId), 'stages', stage, hash);
  }

  versionDir(projectId: string, versionId: string): string {
    return path.join(this.projectDir(projectId), 'versions', assertUuid(versionId, 'version id'));
  }

  jobLog(projectId: string, jobId: string): string {
    return path.join(this.projectDir(projectId), 'jobs', `${assertUuid(jobId, 'job id')}.log`);
  }

  get dbPath() {
    return this.inside('db', 'video-factory.sqlite');
  }
  get modelsDir() {
    return this.inside('models');
  }
  get cacheDir() {
    return this.inside('cache');
  }
  get uploadsTmp() {
    return this.inside('tmp', 'uploads');
  }
  get codexScratch() {
    return this.inside('tmp', 'codex');
  }
  get musicDir() {
    return this.inside('music');
  }
  get promptsDir() {
    return path.join(this.repoRoot, 'prompts');
  }
}
