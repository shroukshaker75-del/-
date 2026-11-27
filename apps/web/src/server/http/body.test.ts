import test from 'node:test';
import assert from 'node:assert/strict';
import { readBody, readJson } from './body';

test('streamed payload limits apply without Content-Length', async () => {
  const request = new Request('http://localhost', { method: 'POST', body: '123456', duplex: 'half' } as RequestInit);
  await assert.rejects(readBody(request, 5), /PAYLOAD_TOO_LARGE/);
});
test('bounded JSON preserves valid payloads and rejects malformed input', async () => {
  assert.deepEqual(await readJson(new Request('http://localhost', { method: 'POST', body: '{"ok":true}' })), { ok: true });
  await assert.rejects(readJson(new Request('http://localhost', { method: 'POST', body: '{' })));
});
