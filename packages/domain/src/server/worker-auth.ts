import { timingSafeEqual } from 'node:crypto';

export function validWorkerSecret(value: string | null, expected = process.env.WORKER_SECRET): boolean {
  if (!expected || expected.length < 32 || !value) return false;
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function workerHeaders(organizationId: string): Record<string, string> {
  const secret = process.env.WORKER_SECRET;
  if (!secret || secret.length < 32) throw new Error('WORKER_SECRET must contain at least 32 characters');
  return { 'Content-Type': 'application/json', 'x-organization-id': organizationId, 'x-worker-secret': secret };
}

export function isWorkerPath(path: string): boolean {
  return ['/api/content', '/api/media/image', '/api/media/video', '/api/media/video/ai-shorts',
    '/api/media/video/repurpose', '/api/automations/trigger'].includes(path);
}
