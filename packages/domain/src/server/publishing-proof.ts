import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k,v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function publishingFingerprint(intent: unknown): string {
  return createHash('sha256').update(canonical(intent)).digest('hex');
}
function signingKey(): string {
  const key = process.env.PUBLISHING_APPROVAL_SECRET;
  if (!key || key.length < 32) throw new Error('PUBLISHING_APPROVAL_SECRET must contain at least 32 characters');
  return key;
}
export function signPublishingProof(claim: unknown): string {
  return createHmac('sha256', signingKey()).update(canonical(claim)).digest('hex');
}
export function verifyPublishingProof(claim: unknown, signature: unknown): boolean {
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = signPublishingProof(claim);
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
