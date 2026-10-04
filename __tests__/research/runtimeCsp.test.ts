import { it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
it('permits selected loopback Jupyter HTTP/WebSockets without granting all insecure connections', () => {
  const csp=proxy(new NextRequest('http://localhost:3000/')).headers.get('Content-Security-Policy')!;
  const directive=csp.split(';').find(part=>part.trim().startsWith('connect-src'))!.trim().split(/\s+/);
  expect(directive).toEqual(expect.arrayContaining(['http://localhost:*','http://127.0.0.1:*','ws://localhost:*','ws://127.0.0.1:*']));
  expect(directive).not.toContain('http:');expect(directive).not.toContain('ws:');
  expect(csp).toContain("object-src 'none'");
});
