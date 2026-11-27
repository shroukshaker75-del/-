// ─── Media src resolution (bundle context only) ────────────────────────────
// `serve:<job>/<file>` refs (staged by the render route into
// <bundle>/public/__serve__/) resolve via staticFile; anything else passes
// through untouched (http(s) preview URLs for @remotion/player).

import { staticFile } from "remotion";
import { SERVE_PREFIX } from "./caption-layout";

export function resolveMediaSrc(src: string): string {
  if (src.startsWith(SERVE_PREFIX)) {
    return staticFile(`__serve__/${src.slice(SERVE_PREFIX.length)}`);
  }
  return src;
}
