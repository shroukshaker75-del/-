export function validateServerEnvironment(env: Record<string, string | undefined> = process.env): void {
  for (const key of ['DATABASE_URL','REDIS_URL','APP_URL','TOKEN_ENCRYPTION_KEY']) {
    if (!env[key]?.trim()) throw new Error(`${key} is required`);
  }
  for (const key of ['NEXTAUTH_SECRET','WORKER_SECRET','PUBLISHING_APPROVAL_SECRET']) {
    if ((env[key]?.length ?? 0) < 32) throw new Error(`${key} must contain at least 32 characters`);
  }
}
