import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { GET as file } from '@/app/api/media/file/[id]/route';
import { GET as preview } from '@/app/api/media/video/edit/preview/route';
import { POST as comments } from '@/app/api/comments/route';
import { PATCH as approval } from '@/app/api/approvals/[id]/route';
import { POST as trigger } from '@/app/api/automations/trigger/route';
import { checkRateLimit, bucketKey } from './rate-limit';

test('anonymous media requests never fall back to global ID or substring lookup', async () => {
  delete process.env.NEXTAUTH_SECRET;
  assert.equal((await file(new NextRequest('http://localhost/api/media/file/a'), { params: Promise.resolve({ id: 'a' }) })).status, 401);
  assert.equal((await preview(new NextRequest('http://localhost/api/media/video/edit/preview?sourceVideoId=foreign'))).status, 401);
});
test('forged comment/reviewer identities cannot substitute for a session', async () => {
  delete process.env.NEXTAUTH_SECRET;
  const req = () => new NextRequest('http://localhost/api/comments', { method: 'POST', body: JSON.stringify({ authorId: 'victim', userId: 'victim', actor: 'SYSTEM', approved: true }) });
  assert.equal((await comments(req())).status, 401);
  assert.equal((await approval(req(), { params: Promise.resolve({ id: 'foreign' }) })).status, 401);
});
test('worker trigger refuses missing configuration and forged credentials', async () => {
  delete process.env.WORKER_SECRET;
  assert.equal((await trigger(new NextRequest('http://localhost/api/automations/trigger', { method: 'POST' }))).status, 401);
  process.env.WORKER_SECRET = 'expected-test-machine-secret-32-chars';
  assert.equal((await trigger(new NextRequest('http://localhost/api/automations/trigger', { method: 'POST', headers: { 'x-worker-secret': 'forged' } }))).status, 401);
});
test('authentication rate limits fail closed and ignore untrusted forwarded IPs', async () => {
  delete process.env.REDIS_URL;
  delete process.env.TRUST_PROXY;
  const request = new NextRequest('http://localhost', { headers: { 'x-forwarded-for': 'attacker-controlled' } });
  assert.equal((await checkRateLimit('AUTH', request)).allowed, false);
  assert.ok(bucketKey('AUTH', request).endsWith(':unknown'));
});
