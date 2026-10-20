import { beforeEach, it, expect, vi } from 'vitest';
import { structuredRequest, generateStructured, parseStructuredJson } from '@/lib/ai/providers/transport';
import type { AIConnection } from '@/lib/ai/types';
import { AIError } from '@/lib/ai/errors';
import { boundedJson } from '@/lib/ai/http';
import { BoundedSlots } from '@/lib/research/concurrency';
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), auth: vi.fn(), limit: vi.fn(), generate: vi.fn() }));
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: mocks.fetch }));
vi.mock('@/lib/api-auth', () => ({ requireUser: mocks.auth }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.limit }));
vi.mock('@/lib/ai/server-policy', async original => {
  const actual = await original<typeof import('@/lib/ai/server-policy')>();
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import('@/lib/ai/policy');
  return { ...actual, getServerAiPolicy: async () => effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({})) };
});
vi.mock('@/lib/ai/server-usage', () => ({ reserveAiUsage: async () => 'test-reservation', settleAiUsage: async () => {} }));
const connection = (provider: AIConnection['provider']): AIConnection => ({ provider, baseUrl: '', model: 'test-model', apiKey: 'test-only-key', maxTokens: 512 });
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue({ ok: true, user: { id: 'test' } }); mocks.limit.mockReturnValue(true); });
it('accepts one complete fenced JSON document but rejects prose, truncation and multiple blocks', () => {
  expect(parseStructuredJson('```json\n{"ok":true}\n```')).toEqual({ok:true});
  for (const text of ['Here it is: {"ok":true}', '```json\n{"ok":true', '```json\n{}\n```\n```json\n{}\n```']) expect(() => parseStructuredJson(text)).toThrow();
});
it.each(['anthropic', 'openai', 'gemini', 'deepseek'] as const)('uses the native %s wire format and extracts bounded usage', async provider => {
  const request = structuredRequest(connection(provider), 'fixed policy', 'untrusted source', { type: 'object' });
  expect(request.endpoint).toMatch(/^https:/); expect(request.body.model).toBe('test-model');
  const fixtures = {
    anthropic: { content: [{ type: 'text', text: '{"ok":true}' }], usage: { input_tokens: 7, output_tokens: 3 } },
    openai: { output: [{ content: [{ type: 'output_text', text: '{"ok":true}' }] }], usage: { input_tokens: 7, output_tokens: 3 } },
    gemini: { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"ok":true}' }] }], usage: { total_input_tokens: 7, total_output_tokens: 3 } },
    deepseek: { choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } },
  };
  mocks.fetch.mockResolvedValue(Response.json(fixtures[provider]));
  const result = await generateStructured(connection(provider), 'fixed policy', 'source', {});
  expect(result.data).toEqual({ ok: true }); expect(result.usage).toEqual({ inputTokens: 7, outputTokens: 3, costUsd: null });
  if (provider === 'openai') expect(request.body.store).toBe(false);
  if (provider === 'gemini') expect(request.endpoint).toContain('/interactions');
});
it.each([[401, 'PROVIDER_AUTH_FAILED'], [429, 'RATE_LIMITED'], [400, 'CAPABILITY_UNSUPPORTED']] as const)('normalizes HTTP %s without exposing upstream secrets', async (status, code) => {
  mocks.fetch.mockResolvedValue(new Response('test-only-key', { status }));
  await expect(generateStructured(connection('openai'), '', '', {})).rejects.toMatchObject({ code });
});
it('rejects truncated native output and malformed JSON', async () => {
  mocks.fetch.mockResolvedValue(Response.json({ status: 'incomplete' }));
  await expect(generateStructured(connection('openai'), '', '', {})).rejects.toMatchObject({ code: 'OUTPUT_TRUNCATED' });
  mocks.fetch.mockResolvedValue(Response.json({ choices: [{ message: { content: '{' } }] }));
  await expect(generateStructured(connection('deepseek'), '', '', {})).rejects.toMatchObject({ code: 'SCHEMA_INVALID' });
});
it('caps streamed request bytes even without Content-Length', async () => {
  const request = new Request('https://example.invalid', { method: 'POST', body: JSON.stringify({ value: 'x'.repeat(100) }) });
  await expect(boundedJson(request, 20)).rejects.toMatchObject({ code: 'REQUEST_TOO_LARGE' });
});
it('bounds concurrent upstream calls and cancels queued work without leaking slots', async () => {
  const slots = new BoundedSlots(2), release: (() => void)[] = [], started: number[] = [];
  const work = (id: number) => slots.run(async () => { started.push(id); await new Promise<void>(resolve => release.push(resolve)); });
  const first = work(1), second = work(2), abort = new AbortController();
  const cancelled = slots.run(async () => { started.push(3); }, abort.signal).catch(error => error);
  const fourth = work(4); await Promise.resolve(); abort.abort(new AIError('CANCELLED', 'Cancelled'));
  expect(started).toEqual([1, 2]); release.shift()!(); await first; await Promise.resolve(); expect(started).toEqual([1, 2, 4]);
  release.forEach(resolve => resolve()); await Promise.all([second, fourth]); expect(await cancelled).toMatchObject({ code: 'CANCELLED' });
  await slots.run(async () => { started.push(5); }); expect(started.at(-1)).toBe(5);
});
it('authenticates Research endpoints before parsing or making provider requests', async () => {
  const { POST } = await import('@/app/api/studio/research/task/route');
  const { NextRequest } = await import('next/server');
  mocks.auth.mockResolvedValue({ ok: false, response: new Response('', { status: 401 }) });
  const response = await POST(new NextRequest('http://localhost/api/studio/research/task', { method: 'POST', body: '{}' }));
  expect(response.status).toBe(401); expect(mocks.fetch).not.toHaveBeenCalled();
});
it('repairs evidence once, then fails closed if the repair still invents a quote', async () => {
  const { POST } = await import('@/app/api/studio/research/task/route');
  const { NextRequest } = await import('next/server');
  const chunk = { documentId: 'paper', documentHash: '1'.repeat(64), page: 1, blockId: 'block', start: 0, text: 'Learning rate 0.001', method: 'text' };
  const data = { title: '', authors: [], experiments: [], facts: [{ experimentId: 'experiment', path: 'learningRate', valueJson: '0.001', unit: '', evidence: [{ ...chunk, text: undefined, start: 0, end: 8, quote: 'Invented' }] }], figures: [], diagnostics: [] };
  delete (data.facts[0].evidence[0] as { text?: unknown }).text;
  mocks.fetch.mockImplementation(async () => Response.json({ output: [{ content: [{ type: 'output_text', text: JSON.stringify(data) }] }] }));
  const response = await POST(new NextRequest('http://localhost/api/studio/research/task', { method: 'POST', body: JSON.stringify({ requestId: 'test', stage: 'training', schemaVersion: 1, connection: connection('openai'), chunks: [chunk], experiments: [] }) }));
  expect(response.status).toBe(400); expect(mocks.fetch).toHaveBeenCalledTimes(2);
  expect((await response.json()).code).toBe('EVIDENCE_INVALID');
});
