import { it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
const mocks = vi.hoisted(() => ({ dns: vi.fn(), request: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup: mocks.dns }));
vi.mock('node:https', () => ({ request: mocks.request }));
import { safeFetch } from '@/lib/net/safe-fetch';
beforeEach(() => { vi.clearAllMocks(); mocks.dns.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]); });
it.each(['https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/', 'http://public.example/', 'https://key@public.example/'])('rejects unsafe endpoint %s before making requests', async url => {
  await expect(safeFetch(url, { maxBytes: 100 })).rejects.toMatchObject({ code: 'UNSAFE_ENDPOINT' }); expect(mocks.request).not.toHaveBeenCalled();
});
it('rejects mixed public/private DNS answers rather than choosing a public address', async () => {
  mocks.dns.mockResolvedValue([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }]);
  await expect(safeFetch('https://public.example/', { maxBytes: 100 })).rejects.toMatchObject({ code: 'UNSAFE_ENDPOINT' }); expect(mocks.request).not.toHaveBeenCalled();
});
function respond(status: number, body: string, headers: Record<string, string> = {}) {
  mocks.request.mockImplementation((_url, options, callback) => {
    const request = new EventEmitter() as EventEmitter & { end: () => void; write: () => void };
    request.write = () => {}; request.end = () => queueMicrotask(() => {
      const response = Object.assign(new EventEmitter(), { headers, statusCode: status, destroy: vi.fn() }); callback(response);
      response.emit('data', Buffer.from(body)); response.emit('end');
    }); return request;
  });
}
it('pins the validated DNS address at connection time', async () => {
  respond(200, '{}'); await safeFetch('https://public.example/', { maxBytes: 100 });
  const options = mocks.request.mock.calls[0][1], callback = vi.fn(); options.lookup('public.example', { all: true }, callback);
  expect(callback).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }]); expect(mocks.dns).toHaveBeenCalledTimes(1);
});
it('bounds actual upstream bytes and rejects unexpected redirects', async () => {
  respond(200, 'x'.repeat(200)); await expect(safeFetch('https://public.example/', { maxBytes: 100 })).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });
  respond(302, '', { location: 'https://other.example/' }); await expect(safeFetch('https://public.example/', { maxBytes: 100 })).rejects.toMatchObject({ code: 'REDIRECT_REJECTED' });
});
