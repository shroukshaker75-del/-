export function redisOptions(raw: string | undefined) {
  if (!raw) throw new Error('REDIS_URL is required');
  const url = new URL(raw);
  if (!['redis:', 'rediss:'].includes(url.protocol)) throw new Error('Invalid Redis protocol');
  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  if (!Number.isInteger(db) || db < 0) throw new Error('Invalid Redis database');
  return { host: url.hostname, port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db, ...(url.protocol === 'rediss:' ? { tls: {} } : {}) };
}
