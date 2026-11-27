import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './client';
import { assertHumanPublishingApproval, recordHumanPublishingApproval } from './publishing-approval';
import { refundCreditReservation } from './credits';
import { publishApprovedTarget } from './publishing-approval';
import { mkdtemp, writeFile, readFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const database = process.env.TEAM_READY_TEST_DATABASE_URL;
test('disposable database: publishing approval and refund security', { skip: !database }, async t => {
  const url = new URL(database!);
  if (url.hostname !== '127.0.0.1' || url.port !== '55439' || url.pathname !== '/team_ready_baseline') throw new Error('Only the explicitly disposable test database is permitted');
  process.env.DATABASE_URL = database;
  process.env.PUBLISHING_APPROVAL_SECRET = 'disposable-test-approval-secret-32';
  const suffix = `${Date.now()}-${Math.random()}`;
  const user = await prisma.user.create({ data: { email: `approval-${suffix}@example.invalid` } });
  const org = await prisma.organization.create({ data: { name: 'Disposable approval test', slug: `test-${suffix}` } });
  const brain = await prisma.businessBrain.create({ data: { organizationId: org.id, businessName: 'Test', industry: 'Test', country: 'Test', city: 'Test' } });
  const membership = await prisma.userOrganization.create({ data: { organizationId: org.id, userId: user.id, role: 'OWNER' } });
  const content = await prisma.contentAsset.create({ data: { organizationId: org.id, businessBrainId: brain.id, type: 'LINKEDIN_POST', tone: 'PROFESSIONAL', hook: 'Reviewed hook', body: 'Reviewed content', why: 'Test', pillar: 'Test', status: 'APPROVED' } });
  const account = await prisma.socialAccount.create({ data: { organizationId: org.id, businessBrainId: brain.id, platform: 'LINKEDIN', accountId: 'fake-provider-account', username: `test-${suffix}` } });
  const target = await prisma.publishTarget.create({ data: { organizationId: org.id, businessBrainId: brain.id, contentAssetId: content.id, socialAccountId: account.id, status: 'SCHEDULED' } });
  try {
    await t.test('status APPROVED alone does not authorize an adapter', async () => {
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /HUMAN_APPROVAL_REQUIRED/);
      let calls = 0;
      await assert.rejects(publishApprovedTarget(org.id, target.id, async () => { calls++; }));
      assert.equal(calls, 0);
    });
    await t.test('a recorded human approves the exact target and content', async () => {
      await recordHumanPublishingApproval(prisma, org.id, target.id, user.id);
      await assertHumanPublishingApproval(org.id, target.id);
    });
    await t.test('cross-tenant approval is refused', async () => {
      await assert.rejects(recordHumanPublishingApproval(prisma, 'another-tenant', target.id, user.id));
    });
    await t.test('caption/destination/content mutations invalidate approval', async () => {
      await prisma.publishTarget.update({ where: { id: target.id }, data: { caption: 'Unreviewed caption' } });
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /HUMAN_APPROVAL_REQUIRED/);
      await recordHumanPublishingApproval(prisma, org.id, target.id, user.id);
      await prisma.socialAccount.update({ where: { id: account.id }, data: { accountId: 'different-destination' } });
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /HUMAN_APPROVAL_REQUIRED/);
      await recordHumanPublishingApproval(prisma, org.id, target.id, user.id);
      await prisma.contentAsset.update({ where: { id: content.id }, data: { body: 'Unreviewed body' } });
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /HUMAN_APPROVAL_REQUIRED/);
    });
    await t.test('fake adapter receives immutable reviewed bytes, not a subsequently edited file', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'approval-fixture-'));
      const file = join(directory, 'input.jpg');
      try {
        await writeFile(file, 'reviewed image bytes');
        const media = await prisma.mediaAsset.create({ data: { organizationId: org.id, businessBrainId: brain.id, kind: 'IMAGE', type: 'TEST', prompt: 'Test', filePath: file, status: 'COMPLETED' } });
        await prisma.publishTarget.update({ where: { id: target.id }, data: { mediaAssetId: media.id } });
        await recordHumanPublishingApproval(prisma, org.id, target.id, user.id);
        await publishApprovedTarget(org.id, target.id, async approved => {
          await writeFile(file, 'unreviewed replacement');
          assert.equal((await readFile(approved.mediaAsset!.filePath!)).toString(), 'reviewed image bytes');
        });
        await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /HUMAN_APPROVAL_REQUIRED/);
        await prisma.publishTarget.update({ where: { id: target.id }, data: { mediaAssetId: null } });
      } finally { await unlink(file); await rmdir(directory); }
    });
    await t.test('rejection and removal of reviewer authority invalidate approval', async () => {
      await recordHumanPublishingApproval(prisma, org.id, target.id, user.id);
      await prisma.contentAsset.update({ where: { id: content.id }, data: { status: 'SUPERSEDED' } });
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /Human content review/);
      await prisma.contentAsset.update({ where: { id: content.id }, data: { status: 'APPROVED' } });
      await prisma.approvalRequest.updateMany({ where: { organizationId: org.id }, data: { stage: 'REJECTED' } });
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /HUMAN_APPROVAL_REQUIRED/);
      await recordHumanPublishingApproval(prisma, org.id, target.id, user.id);
      await prisma.userOrganization.delete({ where: { id: membership.id } });
      await assert.rejects(assertHumanPublishingApproval(org.id, target.id), /reviewer/);
    });
    await t.test('concurrent retries refund a reservation once', async () => {
      await prisma.aiCreditWallet.create({ data: { organizationId: org.id, balance: 90 } });
      const spend = await prisma.aiCreditLedger.create({ data: { organizationId: org.id, amount: -10, reason: 'usage' } });
      const refunds = await Promise.all(Array.from({ length: 6 }, () => refundCreditReservation(org.id, spend.id)));
      assert.equal(refunds.reduce((a,b) => a+b, 0), 10);
      assert.equal((await prisma.aiCreditWallet.findUniqueOrThrow({ where: { organizationId: org.id } })).balance, 100);
    });
  } finally {
    // Only fixtures created in the isolated, name-checked disposable database.
    await prisma.organization.delete({ where: { id: org.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
