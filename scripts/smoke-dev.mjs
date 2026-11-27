import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, openSync, closeSync } from 'node:fs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

// No workers or provider calls. This process owns only its child on port 3039.
const base = 'http://127.0.0.1:3039';
mkdirSync('.local', { recursive: true });
const log = openSync('.local/smoke-dev.log', 'w');
const environment = {
  ...process.env, NODE_ENV: 'development', APP_URL: base, NEXTAUTH_URL: base,
  DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:1/unreachable',
  REDIS_URL: 'redis://127.0.0.1:1', TOKEN_ENCRYPTION_KEY: 'a'.repeat(64),
  NEXTAUTH_SECRET: 'local-smoke-session-secret-32-characters',
  WORKER_SECRET: 'local-smoke-machine-secret-32-characters',
  PUBLISHING_APPROVAL_SECRET: 'local-smoke-approval-secret-32-characters',
};
// Refuse to collide with an existing server.
try { await fetch(base, { signal: AbortSignal.timeout(1500) }); throw new Error('Port 3039 is already in use'); }
catch (error) { if (error.message === 'Port 3039 is already in use') throw error; }
const child = spawn(process.execPath, [resolve('apps/web/node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3039'], {
  cwd: 'apps/web', env: environment, windowsHide: true, stdio: ['ignore', log, log],
});
try {
  let started = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    if (child.exitCode !== null) throw new Error('Next dev exited; inspect .local/smoke-dev.log');
    try { const result = await fetch(`${base}/login`, { signal: AbortSignal.timeout(2500) }); if (result.status === 200) { started = true; break; } }
    catch { /* Compilation can take longer than a single probe. */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert.ok(started, 'Next dev startup deadline');
  let checks = 0;
  for (const path of ['/forgot-password', '/reset-password']) {
    const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(60_000) });
    assert.equal(response.status, 200, path); checks++;
  }
  for (const path of ['/api/account', '/api/media/file/foreign', '/api/media/video/edit/preview?sourceVideoId=foreign']) {
    const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(60_000) });
    assert.equal(response.status, 401, path); checks++;
  }
  const denied = await fetch(`${base}/api/automations/trigger`, { method: 'POST', headers: { 'x-worker-secret': 'forged' }, signal: AbortSignal.timeout(60_000) });
  assert.equal(denied.status, 401); checks++;
  const csrf = await fetch(`${base}/api/comments`, { method: 'POST', headers: { Cookie: 'next-auth.session-token.0=fake', Origin: 'https://attacker.invalid', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(csrf.status, 403); checks++;
  const oversized = await fetch(`${base}/api/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(1_048_577) });
  assert.equal(oversized.status, 413); checks++;
  console.log(`${checks} local HTTP smoke checks passed; no live integrations were called.`);
} finally {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill('SIGTERM');
  closeSync(log);
}
