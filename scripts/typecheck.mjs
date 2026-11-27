import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Use the invoking Node and installed compiler in every workspace. This also
// works through an isolated Corepack invocation without a global pnpm shim.
const compiler = resolve('node_modules/typescript/bin/tsc');
let failed = false;
for (const workspace of ['packages/domain', 'packages/ai', 'packages/db', 'apps/web', 'apps/worker']) {
  const result = spawnSync(process.execPath, [compiler, '--noEmit', '--incremental', 'false', '-p', `${workspace}/tsconfig.json`], { stdio: 'inherit', windowsHide: true });
  console.log(`${workspace}: ${result.status === 0 ? 'PASS' : 'FAIL'}`);
  if (result.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
