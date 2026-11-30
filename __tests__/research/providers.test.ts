import { beforeEach, it, expect, vi } from 'vitest';
import { structuredRequest, generateStructured, parseStructuredJson, imageRequest } from '@/lib/ai/providers/transport';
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
it('shows the model the lines once, and gives a { blockId, quote } answer its full address', async () => {
  const { POST } = await import('@/app/api/studio/research/task/route');
  const { NextRequest } = await import('next/server');
  const chunk = { documentId: 'paper', documentHash: '1'.repeat(64), page: 1, blockId: 'p1-b0', start: 0, text: 'Learning rate 0.001', method: 'text' };
  const data = { title: '', authors: [], experiments: [], facts: [{ experimentId: 'experiment', path: 'learningRate', valueJson: '0.001', unit: '', evidence: [{ blockId: 'p1-b0', quote: 'rate 0.001' }] }], figures: [], diagnostics: [] };
  mocks.fetch.mockImplementation(async () => Response.json({ output: [{ content: [{ type: 'output_text', text: JSON.stringify(data) }] }] }));
  const response = await POST(new NextRequest('http://localhost/api/studio/research/task', { method: 'POST', body: JSON.stringify({ requestId: 'test', stage: 'training', schemaVersion: 1, connection: connection('openai'), chunks: [chunk], experiments: [] }) }));
  expect(response.status).toBe(200); expect(mocks.fetch).toHaveBeenCalledTimes(1);
  expect((await response.json()).data.facts[0].evidence).toEqual([{ documentId: 'paper', documentHash: '1'.repeat(64), page: 1, blockId: 'p1-b0', method: 'text', start: 9, end: 19, quote: 'rate 0.001' }]);
  const sent = JSON.parse((mocks.fetch.mock.calls[0][1] as { body: string }).body);
  expect(JSON.parse(sent.input).untrustedSourcePages).toEqual([{ page: 1, method: 'text', lines: [['p1-b0', 'Learning rate 0.001']] }]);
  expect(JSON.stringify(sent)).not.toContain('1'.repeat(64));
});
it('asks a model on this machine in its own way: a strict schema, no randomness, numbered lines, and keeps only what they say', async () => {
  const { POST } = await import('@/app/api/studio/research/task/route');
  const { NextRequest } = await import('next/server');
  const chunk = { documentId: 'paper', documentHash: '1'.repeat(64), page: 1, blockId: 'p1-b0', start: 0, text: 'Training uses Adam with learning rate 0.001.', method: 'text', at: [10, 10] };
  const answer = { experiments: [{ id: 'exp1', optimizer: { value: 'adam', line: 1 }, learningRate: { value: 0.5, line: 1 } }] };
  mocks.fetch.mockImplementation(async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] }));
  const response = await POST(new NextRequest('http://localhost/api/studio/research/task', { method: 'POST', body: JSON.stringify({ requestId: 'test', stage: 'training', schemaVersion: 1, connection: { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', model: 'small', apiKey: 'x', maxTokens: 8192 }, chunks: [chunk], experiments: [{ id: 'exp1', title: 'MLP' }] }) }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.data.facts.map((f: { path: string; valueJson: string }) => [f.path, f.valueJson])).toEqual([['optimizer', '"adam"']]);
  expect(body.data.diagnostics[0]).toMatch(/learningRate = 0\.5/);
  const sent = JSON.parse((mocks.fetch.mock.calls[0][1] as { body: string }).body);
  expect([sent.temperature, sent.response_format.type, sent.max_tokens]).toEqual([0, 'json_schema', 4096]);
  expect(sent.messages[1].content).toContain('1| Training uses Adam with learning rate 0.001.');
  // The step is said again after the lines: a model that only had it before them can lose it.
  expect(sent.messages[1].content.indexOf('Now do this step:')).toBeGreaterThan(sent.messages[1].content.indexOf('1| Training'));
  // A schema constraint is not shown to the model, so it is said as well.
  expect(sent.messages[1].content).toContain(`Answer in JSON matching this schema: ${JSON.stringify(sent.response_format.json_schema.schema)}`);
});
it('asks only a server on this machine or network to answer without thinking first', () => {
  const at = (baseUrl: string): AIConnection => ({ ...connection('openai-compatible'), baseUrl });
  const image = { mime: 'image/png' as const, base64: 'aGk=' };
  for (const baseUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:1234/v1', 'http://192.168.1.20:8080/v1']) {
    for (const request of [structuredRequest(at(baseUrl), '', '', {}), structuredRequest(at(baseUrl), '', '', {}, { strictSchema: true }), imageRequest(at(baseUrl), '', '', image)]) expect(request.body.reasoning_effort).toBe('none');
    // a transcription is asked for exactly, with nothing against repeating itself
    expect(imageRequest(at(baseUrl), '', '', image).body).toMatchObject({ temperature: 0, presence_penalty: 0, frequency_penalty: 0 });
  }
  for (const request of [structuredRequest(at('https://models.example.com/v1'), '', '', {}), structuredRequest(connection('openai'), '', '', {}), structuredRequest(connection('deepseek'), '', '', {}), imageRequest(at(''), '', '', image)]) expect(request.body).not.toHaveProperty('reasoning_effort');
});
it('asks again without the field when a local server refuses it, keeping the strict schema if that is taken', async () => {
  const local: AIConnection = { ...connection('openai-compatible'), baseUrl: 'http://127.0.0.1:8000/v1' };
  const sent = () => mocks.fetch.mock.calls.map(call => { const body = JSON.parse((call[1] as { body: string }).body); return `${body.response_format.type}${'reasoning_effort' in body ? '+effort' : ''}`; });
  const answered = () => Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] });
  const refused = () => new Response('', { status: 400 });
  mocks.fetch.mockResolvedValueOnce(refused()).mockResolvedValueOnce(answered());
  expect((await generateStructured(local, '', '', {}, undefined, undefined, { strictSchema: true })).data).toEqual({ ok: true });
  expect(sent()).toEqual(['json_schema+effort', 'json_schema']);
  mocks.fetch.mockReset();
  mocks.fetch.mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused()).mockResolvedValueOnce(answered());
  expect((await generateStructured(local, '', '', {}, undefined, undefined, { strictSchema: true })).data).toEqual({ ok: true });
  expect(sent()).toEqual(['json_schema+effort', 'json_schema', 'json_object+effort', 'json_object']);
});
it('does not also say the schema in words when a model is picking reported results', async () => {
  const { POST } = await import('@/app/api/studio/research/task/route');
  const { NextRequest } = await import('next/server');
  const chunk = { documentId: 'paper', documentHash: '1'.repeat(64), page: 1, blockId: 'p1-b0', start: 0, text: 'We obtain a test error of 8.75%.', method: 'text', at: [10, 10] };
  mocks.fetch.mockImplementation(async () => Response.json({ choices: [{ message: { content: JSON.stringify({ results: [{ experiment: 'exp1', tag: 1, metric: 'error' }] }) }, finish_reason: 'stop' }] }));
  const response = await POST(new NextRequest('http://localhost/api/studio/research/task', { method: 'POST', body: JSON.stringify({ requestId: 'test', stage: 'results', schemaVersion: 1, connection: { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', model: 'small', apiKey: 'x', maxTokens: 8192 }, chunks: [chunk], experiments: [{ id: 'exp1', title: 'MLP' }] }) }));
  expect(response.status).toBe(200);
  expect((await response.json()).data.results.map((r: { value: number }) => r.value)).toEqual([8.75]);
  const sent = JSON.parse((mocks.fetch.mock.calls[0][1] as { body: string }).body);
  expect(sent.response_format.type).toBe('json_schema');
  expect(sent.messages[1].content).not.toContain('Answer in JSON matching this schema');
  expect(sent.messages[1].content).toMatch(/Now do this step:[\s\S]*Ask about these tags only: 1\.$/);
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
