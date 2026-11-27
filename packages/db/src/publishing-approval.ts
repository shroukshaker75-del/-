import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname, resolve, dirname, basename } from 'node:path';
import { publishingFingerprint, signPublishingProof, verifyPublishingProof } from '@ai-marketing-os/domain/server';
import { prisma, Prisma } from './client';

type Client = Prisma.TransactionClient;
export const SUPPORTED_PUBLISHING_PLATFORMS = ['YOUTUBE', 'FACEBOOK', 'INSTAGRAM', 'LINKEDIN'];

async function mediaSnapshot(path: string | null, capture: boolean) {
  if (!path) return { digest: null, bytes: null };
  const hash = createHash('sha256');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > 100 * 1_048_576) throw new Error('Publishing media exceeds 100 MB');
    hash.update(chunk); if (capture) chunks.push(chunk);
  }
  return { digest: hash.digest('hex'), bytes: capture ? Buffer.concat(chunks) : null };
}
async function intent(client: Client, organizationId: string, targetId: string, capture = false) {
  const target = await client.publishTarget.findFirst({ where: { id: targetId, organizationId }, include: { contentAsset: true, socialAccount: true, mediaAsset: true } });
  if (!target || [target.contentAsset, target.socialAccount, ...(target.mediaAsset ? [target.mediaAsset] : [])].some(row => row.organizationId !== organizationId || row.businessBrainId !== target.businessBrainId)) throw new Error('Publishing entity ownership mismatch');
  if (!SUPPORTED_PUBLISHING_PLATFORMS.includes(target.socialAccount.platform)) throw new Error('Unsupported publishing platform');
  if (['DRAFT', 'IN_REVIEW', 'SUPERSEDED'].includes(target.contentAsset.status)) throw new Error('Human content review required');
  const { id, type, tone, hook, body, meta } = target.contentAsset;
  if (meta && typeof meta === 'object' && !Array.isArray(meta) && meta.mediaUrl && !target.mediaAsset?.filePath) throw new Error('Managed local media required for approval');
  const media = await mediaSnapshot(target.mediaAsset?.filePath ?? null, capture);
  return { target, bytes: media.bytes, fingerprint: publishingFingerprint({
    organizationId, targetId, content: { id, type, tone, hook, body, meta },
    destination: { id: target.socialAccountId, platform: target.socialAccount.platform, externalId: target.socialAccount.accountId, type: target.socialAccount.type, username: target.socialAccount.username },
    caption: target.caption, hashtags: target.hashtags, cta: target.cta,
    media: target.mediaAsset ? { id: target.mediaAsset.id, kind: target.mediaAsset.kind, url: target.mediaAsset.url, meta: target.mediaAsset.meta, bytes: media.digest } : null,
  }) };
}

export async function recordHumanPublishingApproval(client: Client, organizationId: string, targetId: string, reviewerId: string) {
  const member = await client.userOrganization.findFirst({ where: { userId: reviewerId, organizationId, user: { suspendedAt: null } } });
  if (!member) throw new Error('Authenticated human reviewer required');
  const current = await intent(client, organizationId, targetId);
  // Mutable remote media is not a reproducible reviewed artifact.
  if (current.target.mediaAsset && !current.target.mediaAsset.filePath) throw new Error('Store media locally before approving publication');
  const claim = { version: 1, organizationId, targetId, reviewerId, fingerprint: current.fingerprint };
  await client.approvalRequest.updateMany({ where: { organizationId, entityType: 'publish_target', entityId: targetId }, data: { stage: 'REJECTED' } });
  await client.approvalRequest.create({ data: {
    organizationId, businessBrainId: current.target.businessBrainId, entityType: 'publish_target', entityId: targetId,
    title: 'Human publishing authorization', workflow: 'INTERNAL', stage: 'APPROVED',
    requestedById: reviewerId, assignedReviewerId: reviewerId, managerApproved: true, managerReviewedAt: new Date(), approvedAt: new Date(),
    snapshot: { claim, signature: signPublishingProof(claim) },
  } });
}

async function authorize(organizationId: string, targetId: string, capture: boolean) {
  const current = await intent(prisma, organizationId, targetId, capture);
  const row = await prisma.approvalRequest.findFirst({ where: { organizationId, entityType: 'publish_target', entityId: targetId, stage: 'APPROVED' }, orderBy: { createdAt: 'desc' } });
  const snapshot = row?.snapshot as { claim?: { version: number; organizationId: string; targetId: string; reviewerId: string; fingerprint: string }; signature?: string } | null;
  const claim = snapshot?.claim;
  if (!row || !claim || claim.version !== 1 || claim.organizationId !== organizationId || claim.targetId !== targetId || claim.reviewerId !== row.assignedReviewerId || claim.fingerprint !== current.fingerprint || !verifyPublishingProof(claim, snapshot?.signature)) throw new Error('HUMAN_APPROVAL_REQUIRED: content or destination is unapproved or changed');
  const member = await prisma.userOrganization.findFirst({ where: { userId: claim.reviewerId, organizationId, user: { suspendedAt: null } } });
  if (!member) throw new Error('HUMAN_APPROVAL_REQUIRED: reviewer is no longer authorized');
  return current;
}

export async function assertHumanPublishingApproval(organizationId: string, targetId: string) {
  return (await authorize(organizationId, targetId, false)).target;
}

/** The adapter receives the reviewed snapshot, including an isolated byte copy. */
export async function publishApprovedTarget<T>(organizationId: string, targetId: string,
  publish: (target: Awaited<ReturnType<typeof assertHumanPublishingApproval>>) => Promise<T>): Promise<T> {
  const { target, bytes } = await authorize(organizationId, targetId, true);
  let directory: string | undefined;
  try {
    if (bytes && target.mediaAsset?.filePath) {
      directory = await mkdtemp(join(tmpdir(), 'approved-publish-'));
      const file = join(directory, `reviewed${extname(target.mediaAsset.filePath)}`);
      await writeFile(file, bytes, { mode: 0o600 });
      target.mediaAsset.filePath = file;
    }
    return await publish(target);
  } finally {
    // Remove only the fresh per-call directory created above, never a DB path.
    if (directory && dirname(resolve(directory)) === resolve(tmpdir()) && basename(directory).startsWith('approved-publish-')) await rm(directory, { recursive: true, force: true });
  }
}
