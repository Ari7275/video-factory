import { assertWithinInputBudget } from './guard';
import {
  AiProviderError,
  type AiProvider,
  type ProviderHealth,
  type StructuredRequest,
  type StructuredResult,
} from './types';

/**
 * Test-only provider. Construction fails outside of test environments so it can never be
 * used silently in production.
 */
export class MockProvider implements AiProvider {
  readonly id = 'mock';
  readonly label = 'Mock (tests only)';
  readonly calls: string[] = [];

  constructor(private readonly respond: (prompt: string, schemaName: string) => unknown) {
    const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true' || !!process.env.VITEST;
    if (!isTest) throw new Error('MockProvider is only available in tests');
  }

  async health(): Promise<ProviderHealth> {
    return { id: this.id, available: true, authenticated: true, authMode: 'none', version: 'test', detail: 'Mock provider' };
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    assertWithinInputBudget(req);
    await req.beforeAttempt?.(1);
    this.calls.push(req.prompt);
    const parsed = req.schema.safeParse(this.respond(req.prompt, req.schemaName));
    const now = new Date().toISOString();
    await req.onAttempt?.({ attempt: 1, startedAt: now, completedAt: now, durationMs: 0, status: parsed.success ? 'success' : 'failure', errorCategory: parsed.success ? null : 'INVALID_OUTPUT', usage: null, providerSessionId: null });
    if (!parsed.success) throw new AiProviderError('INVALID_OUTPUT', parsed.error.message);
    return { data: parsed.data, raw: JSON.stringify(parsed.data), provider: this.id, model: null, durationMs: 0, attempts: 1 };
  }
}
