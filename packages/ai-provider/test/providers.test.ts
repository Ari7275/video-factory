import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildCodexExecArgs, classifyCodexFailure, parseLoginStatus, sanitizedEnv } from '../src/codex-cli';
import { extractJson, toStrictJsonSchema } from '../src/json-schema';
import { ManualJsonProvider } from '../src/manual-json';
import { MockProvider } from '../src/mock';
import { AiProviderError } from '../src/types';

describe('Codex CLI integration', () => {
  it('builds a read-only, non-interactive exec invocation with the prompt on stdin', () => {
    const args = buildCodexExecArgs({ workDir: '/tmp/x', schemaPath: '/tmp/x/s.json', outputPath: '/tmp/x/o.json', reasoningEffort: 'low' });
    expect(args[0]).toBe('exec');
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', '--ephemeral', '--ignore-user-config', '--output-schema', '/tmp/x/s.json']));
    expect(args).toContain('approval_policy="never"');
    expect(args.at(-1)).toBe('-');
    expect(args.join(' ')).not.toMatch(/danger|full-auto|workspace-write|bypass/);
  });

  it('honours user config and model overrides only when asked', () => {
    const args = buildCodexExecArgs({ workDir: 'w', schemaPath: 's', outputPath: 'o', useUserConfig: true, model: 'gpt-x' });
    expect(args).not.toContain('--ignore-user-config');
    expect(args).toEqual(expect.arrayContaining(['--model', 'gpt-x']));
  });

  it('attaches images with the single-token form so the variadic flag cannot swallow the prompt', () => {
    const args = buildCodexExecArgs({ workDir: 'w', schemaPath: 's', outputPath: 'o', images: ['/tmp/a b.jpg', '/tmp/c.jpg'] });
    expect(args.slice(0, 3)).toEqual(['exec', '--image=/tmp/a b.jpg', '--image=/tmp/c.jpg']);
    expect(args).not.toContain('--image');
    expect(args.at(-1)).toBe('-');
  });

  it('strips API keys from the child environment so paid API usage cannot happen silently', () => {
    const env = sanitizedEnv({ PATH: '/bin', OPENAI_API_KEY: 'sk-x', CODEX_API_KEY: 'y', OPENAI_BASE_URL: 'z', HOME: '/h' });
    expect(env).toMatchObject({ PATH: '/bin', HOME: '/h' });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.CODEX_API_KEY).toBeUndefined();
    expect(env.OPENAI_BASE_URL).toBeUndefined();
  });

  it('parses login status output', () => {
    expect(parseLoginStatus('Logged in using ChatGPT')).toBe('chatgpt');
    expect(parseLoginStatus('Logged in using an API key - sk-***')).toBe('api-key');
    expect(parseLoginStatus('Not logged in')).toBe('none');
    expect(parseLoginStatus('???')).toBe('unknown');
  });

  it('classifies failures into actionable error codes', () => {
    expect(classifyCodexFailure('error: 401 Unauthorized').code).toBe('AUTH_REQUIRED');
    expect(classifyCodexFailure("You've hit your usage limit").code).toBe('RATE_LIMITED');
    expect(classifyCodexFailure('segfault').code).toBe('PROVIDER_ERROR');
  });
});

describe('structured output helpers', () => {
  it('produces a strict JSON schema: every object closed and every property required', () => {
    const PlanLike = z.object({
      title: z.string().min(1).max(80),
      subtitle: z.string().nullable(),
      tags: z.array(z.string()).default([]),
      parts: z.array(z.object({ start: z.number().int(), kind: z.enum(['a', 'b']), note: z.string().optional() })),
      url: z.string().url().nullable(),
    });
    const schema = toStrictJsonSchema(PlanLike) as Record<string, any>;
    const visit = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'object' && node.properties) {
        expect(node.additionalProperties).toBe(false);
        expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
      }
      for (const v of Object.values(node)) visit(v);
    };
    visit(schema);
    expect(JSON.stringify(schema)).not.toMatch(/"\$schema"|"default"|"format"/);
  });

  it('extracts JSON from fenced or chatty model output', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a":[1,2]} done')).toEqual({ a: [1, 2] });
  });
});

describe('providers', () => {
  const schema = z.object({ title: z.string() });

  it('manual provider asks for input and validates imported JSON', async () => {
    const p = new ManualJsonProvider();
    await expect(p.generateStructured({ prompt: 'x', schema, schemaName: 't' })).rejects.toMatchObject({ code: 'MANUAL_INPUT_REQUIRED' });
    expect(ManualJsonProvider.parse('{"title":"ok"}', schema)).toEqual({ title: 'ok' });
    expect(() => ManualJsonProvider.parse('{"title":3}', schema)).toThrow(AiProviderError);
    expect(() => ManualJsonProvider.parse('not json', schema)).toThrow(AiProviderError);
  });

  it('mock provider returns canned validated output under test', async () => {
    const p = new MockProvider(() => ({ title: 'mocked' }));
    const r = await p.generateStructured({ prompt: 'x', schema, schemaName: 't' });
    expect(r.data).toEqual({ title: 'mocked' });
  });
});
