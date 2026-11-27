import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { prisma } from '@ai-marketing-os/db';
import { submitForApproval } from '@/features/approvals/server/service';
import { requestPasswordReset, confirmPasswordReset } from '@/server/auth/password-reset';

const database = process.env.TEAM_READY_TEST_DATABASE_URL;
test('disposable database: cross-tenant approval and password-reset races', { skip: !database }, async t => {
  const url = new URL(database!);
  if (url.hostname !== '127.0.0.1' || url.port !== '55439' || url.pathname !== '/team_ready_baseline') throw new Error('Only disposable test database permitted');
  process.env.DATABASE_URL = database;
  delete process.env.RESEND_API_KEY;
  delete process.env.SMTP_HOST;
  const suffix = `${Date.now()}-${Math.random()}`;
  const user = await prisma.user.create({ data: { email: `reset-${suffix}@example.invalid` } });
  const orgs = await Promise.all(['a','b'].map(async name => {
    const org = await prisma.organization.create({ data: { name, slug: `${name}-${suffix}` } });
    const brain = await prisma.businessBrain.create({ data: { organizationId: org.id, businessName: name, industry: 'Test', country: 'Test', city: 'Test' } });
    return { org, brain };
  }));
  try {
    await t.test('approval wrappers cannot mutate another tenant entity', async () => {
      const { org, brain } = orgs[1];
      const asset = await prisma.contentAsset.create({ data: { organizationId: org.id, businessBrainId: brain.id, type: 'LINKEDIN_POST', tone: 'PROFESSIONAL', hook: 'Private', body: 'Private content', why: 'Test', pillar: 'Test' } });
      await assert.rejects(submitForApproval({ organizationId: orgs[0].org.id, entityType: 'content_asset', entityId: asset.id, title: 'Forged pointer' }), /workspace/);
      assert.equal((await prisma.contentAsset.findUniqueOrThrow({ where: { id: asset.id } })).status, 'DRAFT');
    });
    await t.test('parallel requests retain throttle history and issue at most five codes', async () => {
      await Promise.all(Array.from({ length: 7 }, () => requestPasswordReset(user.email!)));
      assert.equal(await prisma.passwordResetToken.count({ where: { email: user.email! } }), 5);
      assert.equal(await prisma.passwordResetToken.count({ where: { email: user.email!, usedAt: null } }), 1);
    });
    await t.test('parallel confirmations consume the valid code once', async () => {
      await prisma.passwordResetToken.updateMany({ where: { email: user.email! }, data: { usedAt: new Date() } });
      await prisma.passwordResetToken.create({ data: { email: user.email!, codeHash: createHash('sha256').update('123456').digest('hex'), expiresAt: new Date(Date.now()+60_000) } });
      const results = await Promise.all(Array.from({ length: 4 }, () => confirmPasswordReset(user.email!, '123456', 'Secure-test-password-2026!')));
      assert.equal(results.filter(result => result === null).length, 1);
      assert.equal(results.filter(result => result === 'invalid_or_expired').length, 3);
    });
  } finally {
    await prisma.passwordResetToken.deleteMany({ where: { email: user.email! } });
    for (const { org } of orgs) await prisma.organization.delete({ where: { id: org.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
