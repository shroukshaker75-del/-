// ─── Remotion entrypoint (NOT part of the Next.js bundle) ────────────────────
// Bundled only by scripts/remotion-bundle.mjs into out/remotion-bundle/.
// Register compositions in Root.tsx; never import this from src/.

import { registerRoot } from "remotion";
import { RemotionRoot } from "./Root";

registerRoot(RemotionRoot);
