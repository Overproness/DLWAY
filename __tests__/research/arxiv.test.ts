import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { normalizeArxiv } from '@/lib/research/ingestion/arxivId';
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), auth: vi.fn(), limit: vi.fn() }));
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: mocks.fetch }));
vi.mock('@/lib/api-auth', () => ({ requireUser: mocks.auth }));
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.limit }));
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); mocks.auth.mockResolvedValue({ ok: true, user: { id: 'test' } }); mocks.limit.mockReturnValue(true); });
afterEach(() => vi.restoreAllMocks());
const request = (id: string, action = 'metadata') => new NextRequest('http://localhost/api/studio/research/arxiv', { method: 'POST', body: JSON.stringify({ id, action }) });
const xml = (id = '2609.12345v2') => '<feed><entry><id>http://arxiv.org/abs/' + id + '</id><title>A test paper</title><author><name>Test Author</name></author><summary>Original mocked metadata</summary></entry></feed>';
it('normalizes modern and legacy exact identifiers and rejects URLs outside arXiv', () => {
  expect(normalizeArxiv('https://arxiv.org/pdf/2609.12345v2.pdf')).toBe('2609.12345v2'); expect(normalizeArxiv('arXiv: hep-th/9901001v3')).toBe('hep-th/9901001v3');
  for (const input of ['https://private.example/abs/2609.12345', 'https://arxiv.org@private.example/abs/2609.12345', '2613.12345', '../2609.12345']) expect(() => normalizeArxiv(input)).toThrow();
});
it('resolves and caches an exact version, then downloads only that PDF with attribution', async () => {
  let now = 100000; vi.spyOn(Date, 'now').mockImplementation(() => now);
  const { POST } = await import('@/app/api/studio/research/arxiv/route');
  mocks.fetch.mockImplementation(async (url: string) => url.includes('/api/query') ? new Response(xml()) : new Response('%PDF-1.4 original fixture', { headers: { 'content-type': 'application/pdf' } }));
  const metadata = await POST(request('2609.12345')); expect(await metadata.json()).toMatchObject({ id: '2609.12345v2', title: 'A test paper', authors: ['Test Author'] });
  now += 3000; const pdf = await POST(request('2609.12345', 'pdf')); expect(pdf.headers.get('x-arxiv-id')).toBe('2609.12345v2');
  expect(JSON.parse(Buffer.from(pdf.headers.get('x-arxiv-attribution')!, 'base64').toString('utf8')).authors).toEqual(['Test Author']);
  expect(mocks.fetch.mock.calls.map(call => call[0])).toEqual(['https://export.arxiv.org/api/query?id_list=2609.12345&max_results=1', 'https://arxiv.org/pdf/2609.12345v2']);
});
it('rejects mismatched versions, entity-bearing XML and unauthorized requests', async () => {
  const { POST } = await import('@/app/api/studio/research/arxiv/route');
  mocks.fetch.mockResolvedValue(new Response(xml('2609.12345v3'))); expect((await POST(request('2609.12345v2'))).status).toBe(400);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 4000); mocks.fetch.mockResolvedValue(new Response('<!DOCTYPE feed><feed/>')); expect((await POST(request('2609.11111'))).status).toBe(400);
  mocks.auth.mockResolvedValue({ ok: false, response: new Response('', { status: 401 }) }); expect((await POST(request('2609.12345'))).status).toBe(401);
});
