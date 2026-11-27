import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const loader = pathToFileURL(require.resolve('tsx')).href;
function tests(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? tests(path) : entry.name.endsWith('.test.ts') ? [resolve(path)] : [];
  });
}
let failed = false;
for (const workspace of ['packages/domain', 'packages/ai', 'packages/db', 'apps/worker', 'apps/web']) {
  const files = tests(`${workspace}/src`);
  console.log(`\n${workspace}: ${files.length} test files`);
  if (!files.length) continue;
  const result = spawnSync(process.execPath, ['--import', loader, '--test', '--test-concurrency=1', ...files], {
    cwd: resolve(workspace), stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test?connect_timeout=1' },
  });
  if (result.error) console.error(result.error);
  failed ||= result.status !== 0;
}
process.exitCode = failed ? 1 : 0;
