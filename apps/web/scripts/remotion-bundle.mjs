// One-shot Remotion bundler: bundle() must NEVER run inside an API route
// (Webpack-in-Webpack), so this script builds out/remotion-bundle/ once and
// every render reuses it. Re-run after any change under remotion/.
// Usage: pnpm --filter @ai-marketing-os/web remotion:bundle
import { bundle } from "@remotion/bundler";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const entryPoint = resolve(webRoot, "remotion", "index.ts");
const outDir = resolve(webRoot, "out", "remotion-bundle");

if (!existsSync(entryPoint)) {
  console.error(`[remotion-bundle] entrypoint missing: ${entryPoint}`);
  process.exit(1);
}

console.log(`[remotion-bundle] bundling ${entryPoint} …`);
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const bundleLocation = await bundle({
  entryPoint,
  outDir,
  onProgress: (p) => {
    if (p === 100) console.log("[remotion-bundle] bundle complete");
  },
});
console.log(`[remotion-bundle] ready → ${bundleLocation}`);
