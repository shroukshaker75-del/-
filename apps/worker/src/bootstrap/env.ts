import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Load the one workspace .env without overriding process environment values. */
export function loadRepoEnv(): void {
  let directory = resolve(process.cwd());
  for (;;) {
    if (existsSync(join(directory, "pnpm-workspace.yaml"))) {
      const file = join(directory, ".env");
      if (existsSync(file)) process.loadEnvFile(file);
      return;
    }
    const parent = dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
}
