import test from 'node:test';
import assert from 'node:assert/strict';
import { publishingFingerprint, signPublishingProof, verifyPublishingProof } from './publishing-proof';
import { validWorkerSecret, isWorkerPath } from './worker-auth';
import { isPublicAddress, publicFetch } from './public-fetch';
import { redisOptions } from './redis-options';

test('machine authentication fails closed and cannot reach human approval routes', () => {
  assert.equal(validWorkerSecret(null, undefined), false);
  assert.equal(validWorkerSecret('short', 'short'), false);
  assert.equal(validWorkerSecret('b'.repeat(32), 'a'.repeat(32)), false);
  assert.equal(validWorkerSecret('a'.repeat(32), 'a'.repeat(32)), true);
  assert.equal(isWorkerPath('/api/content/id/approve'), false);
  assert.equal(isWorkerPath('/api/content/id/schedule'), false);
  assert.equal(isWorkerPath('/api/media/video/id/dispatch'), false);
  assert.equal(isWorkerPath('/api/content'), true);
});
test('human publishing proof binds content, destination, reviewer and tenant', () => {
  const previous = process.env.PUBLISHING_APPROVAL_SECRET;
  process.env.PUBLISHING_APPROVAL_SECRET = 'test-only-approval-key-32-characters';
  try {
    const claim = { reviewerId: 'human', organizationId: 'a', fingerprint: publishingFingerprint({ body: 'reviewed', destination: 'youtube' }) };
    const signature = signPublishingProof(claim);
    assert.equal(verifyPublishingProof(claim, signature), true);
    for (const modified of [{ ...claim, organizationId: 'b' }, { ...claim, reviewerId: 'machine' }, { ...claim, fingerprint: publishingFingerprint({ body: 'changed', destination: 'youtube' }) }, { ...claim, fingerprint: publishingFingerprint({ body: 'reviewed', destination: 'linkedin' }) }]) assert.equal(verifyPublishingProof(modified, signature), false);
    assert.equal(verifyPublishingProof(claim, 'forged'), false);
    assert.equal(publishingFingerprint({ a: 1, b: 2 }), publishingFingerprint({ b: 2, a: 1 }));
  } finally { if (previous === undefined) delete process.env.PUBLISHING_APPROVAL_SECRET; else process.env.PUBLISHING_APPROVAL_SECRET = previous; }
});
test('outbound policy rejects local, metadata, private, mapped IPv6 and non-HTTP URLs', async () => {
  for (const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','100.64.0.1','::1','::ffff:127.0.0.1','fe80::1','fc00::1']) assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress('8.8.8.8'), true);
  await assert.rejects(publicFetch('file:///etc/passwd'), /Public HTTP/);
  await assert.rejects(publicFetch('http://127.0.0.1'), /Private network/);
});
test('Redis URL parser preserves TLS, ACL username, escaped password and database', () => {
  const options = redisOptions('rediss://user:p%40ss@example.test:6380/3');
  assert.deepEqual(options, { host: 'example.test', port: 6380, username: 'user', password: 'p@ss', db: 3, tls: {} });
  assert.throws(() => redisOptions('https://example.test'), /protocol/);
  assert.throws(() => redisOptions('redis://example.test/not-a-db'), /database/);
});
