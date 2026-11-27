import type { PlannedScene } from "@/features/short-video/server/short-video-scenes";

// ─── short-video-maker client (server-only) ──────────────────────────────────
// Talks to gyoridavid/short-video-maker (opencode.json "short-video-maker",
// default http://127.0.0.1:3123, override with SHORT_VIDEO_MAKER_MCP_URL).
//
// Uses the REST API (the author's recommended path — more flexible than MCP):
// POST /api/short-video { scenes: [{ text, searchTerms }], config } → 201
// { videoId } → poll GET /api/short-video/{id}/status until "ready" →
// download GET /api/short-video/{id} (mp4 binary).
//
// Falls back to the MCP transport (tools/call create-short-video over the
// legacy SSE endpoint) only when REST is unreachable but SSE answers.

export interface ShortVideoRequest {
  scenes: PlannedScene[];
  voice?: string;
  music?: string;
}

export interface ShortVideoResult {
  ok: boolean;
  /** Raw mp4 bytes when the render finished. */
  videoBytes?: Buffer;
  /** Remote video id (for status checks / debugging). */
  videoId?: string;
  error?: string;
  message?: string;
}

export function getShortVideoMakerBase(): string {
  const raw =
    process.env.SHORT_VIDEO_MAKER_MCP_URL?.trim() ||
    "http://127.0.0.1:3123/mcp/sse";
  return raw
    .replace(/\/mcp\/sse\/?$/, "")
    .replace(/\/mcp\/messages\/?$/, "")
    .replace(/\/+$/, "");
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  ms: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Slow poll: a 3-scene CPU render takes ~15-20 min and the server answers
// sluggishly under load — hammering it every 5s only makes that worse.
const STATUS_POLL_MS = 15_000;

function isOfflineError(message: string): boolean {
  return /fetch failed|ECONNREFUSED|ENOTFOUND|aborted|connect|socket hang up/i.test(
    message,
  );
}

/** Create via REST. Returns the videoId on 201. */
async function createViaRest(
  base: string,
  scenes: PlannedScene[],
  voice: string,
  music: string,
): Promise<string> {
  const res = await fetchWithTimeout(
    `${base}/api/short-video`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenes,
        config: {
          orientation: "portrait",
          voice,
          music,
          captionPosition: "bottom",
          musicVolume: "medium",
        },
      }),
    },
    30_000,
  );
  if (res.status === 201) {
    const body = (await res.json()) as { videoId?: string };
    if (body.videoId) return body.videoId;
    throw new Error("REST create returned no videoId");
  }
  const text = await res.text().catch(() => "");
  throw new Error(`REST create failed (HTTP ${res.status}) ${text.slice(0, 200)}`);
}

async function restStatus(base: string, videoId: string): Promise<string> {
  // Generous timeout: under full render load the tiny container's event loop
  // can stall for tens of seconds before answering.
  const res = await fetchWithTimeout(
    `${base}/api/short-video/${encodeURIComponent(videoId)}/status`,
    {},
    60_000,
  );
  if (!res.ok) throw new Error(`Status check failed (HTTP ${res.status})`);
  const body = (await res.json()) as { status?: string };
  return body.status ?? "unknown";
}

async function restDownload(base: string, videoId: string): Promise<Buffer> {
  const res = await fetchWithTimeout(
    `${base}/api/short-video/${encodeURIComponent(videoId)}`,
    { headers: { Accept: "video/mp4" } },
    120_000,
  );
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** Create via the MCP SSE transport (same schema as REST). */
async function createViaMcp(
  base: string,
  scenes: PlannedScene[],
  voice: string,
  music: string,
): Promise<string> {
  const sseUrl = `${base}/mcp/sse`;
  const sseRes = await fetchWithTimeout(
    sseUrl,
    { headers: { Accept: "text/event-stream" } },
    10_000,
  );
  if (!sseRes.ok || !sseRes.body) {
    throw new Error(`MCP SSE connect failed (HTTP ${sseRes.status})`);
  }
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let endpoint: string | null = null;
  try {
    for (let i = 0; i < 50; i++) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      const match = buffer.match(/^data:\s*(\S+)/m);
      if (match) {
        const raw = match[1].trim();
        endpoint = raw.startsWith("http")
          ? raw
          : new URL(raw, sseUrl).toString();
        break;
      }
      if (done) break;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  if (!endpoint) throw new Error("MCP SSE endpoint not discovered");

  const rpc = async (method: string, params?: Record<string, unknown>) => {
    const res = await fetchWithTimeout(
      endpoint as string,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Math.floor(Math.random() * 1_000_000),
          method,
          params: params ?? {},
        }),
      },
      30_000,
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`MCP ${method} failed (HTTP ${res.status})`);
    const dataLines = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    const parsed = JSON.parse(
      dataLines.length > 0 ? dataLines[dataLines.length - 1] : text,
    ) as { result?: unknown; error?: { message?: string } };
    if (parsed.error) throw new Error(parsed.error.message ?? `MCP ${method} error`);
    return parsed.result;
  };

  await rpc("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "ai-marketing-os", version: "1.0.0" },
  });
  await rpc("notifications/initialized").catch(() => undefined);
  const callRes = (await rpc("tools/call", {
    name: "create-short-video",
    arguments: {
      scenes,
      config: {
        orientation: "portrait",
        voice,
        music,
        captionPosition: "bottom",
        musicVolume: "medium",
      },
    },
  })) as { content?: Array<{ type?: string; text?: string }> };
  const videoId = callRes?.content?.find((c) => c.type === "text")?.text?.trim();
  if (!videoId) throw new Error("MCP create returned no videoId");
  return videoId;
}

async function mcpStatus(base: string, videoId: string): Promise<string> {
  // Status is easiest over REST even when creation went through MCP.
  return restStatus(base, videoId);
}

export async function generateShortFilm(
  req: ShortVideoRequest,
  opts: { pollTimeoutMs?: number } = {},
): Promise<ShortVideoResult> {
  // Opt-out: skip the MCP server entirely and let the caller fall back to
  // the Pexels + Gemini path (SHORT_VIDEO_MAKER_DISABLED=1). Without this,
  // an offline server only costs a fast ECONNREFUSED on localhost, but on
  // Docker networks the health probe can hang for the full timeout.
  if (process.env.SHORT_VIDEO_MAKER_DISABLED?.trim() === "1") {
    return {
      ok: false,
      error: "SHORT_VIDEO_MAKER_UNAVAILABLE",
      message: "short-video-maker is disabled (SHORT_VIDEO_MAKER_DISABLED=1).",
    };
  }
  const base = getShortVideoMakerBase();
  const voice = req.voice ?? "af_heart";
  const music = req.music ?? "chill";
  const pollTimeoutMs = opts.pollTimeoutMs ?? 25 * 60_000;

  // Health probe first — fast, clear offline error.
  try {
    const health = await fetchWithTimeout(`${base}/health`, {}, 8_000);
    if (!health.ok) throw new Error(`health HTTP ${health.status}`);
  } catch (error) {
    const _message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: "SHORT_VIDEO_MAKER_UNAVAILABLE",
      message: `short-video-maker is not reachable at ${base} — start it (docker run -p 3123:3123 -e PEXELS_API_KEY=... gyoridavid/short-video-maker:latest-tiny) and retry.`,
    };
  }

  let videoId: string;
  try {
    videoId = await createViaRest(base, req.scenes, voice, music);
  } catch (restError) {
    const restMessage =
      restError instanceof Error ? restError.message : String(restError);
    if (!isOfflineError(restMessage)) {
      return { ok: false, error: "SHORT_VIDEO_MAKER_FAILED", message: restMessage };
    }
    // REST unreachable — try the MCP transport before giving up.
    try {
      videoId = await createViaMcp(base, req.scenes, voice, music);
    } catch (mcpError) {
      const message = mcpError instanceof Error ? mcpError.message : String(mcpError);
      return {
        ok: false,
        error: isOfflineError(message)
          ? "SHORT_VIDEO_MAKER_UNAVAILABLE"
          : "SHORT_VIDEO_MAKER_FAILED",
        message: isOfflineError(message)
          ? `short-video-maker is not reachable at ${base} — start it and retry.`
          : message,
      };
    }
  }

  const started = Date.now();
  let consecutiveErrors = 0;
  for (;;) {
    let status: string;
    try {
      status = await mcpStatus(base, videoId);
      consecutiveErrors = 0;
    } catch (error) {
      // Transient under load (event-loop stalls during render) — retry a few
      // times before treating the render as failed.
      consecutiveErrors += 1;
      if (consecutiveErrors < 4) {
        await new Promise((r) => setTimeout(r, STATUS_POLL_MS));
        continue;
      }
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, videoId, error: "SHORT_VIDEO_MAKER_FAILED", message };
    }
    if (status === "ready") break;
    if (status === "failed") {
      return {
        ok: false,
        videoId,
        error: "SHORT_VIDEO_MAKER_FAILED",
        message: "The server failed to render the video (check its logs with LOG_LEVEL=debug).",
      };
    }
    if (Date.now() - started > pollTimeoutMs) {
      return {
        ok: false,
        videoId,
        error: "SHORT_VIDEO_MAKER_TIMEOUT",
        message: `Still rendering after ${Math.round(pollTimeoutMs / 60_000)} min (video ${videoId}). Try again shortly — it may finish in the background.`,
      };
    }
    await new Promise((r) => setTimeout(r, STATUS_POLL_MS));
  }

  try {
    const videoBytes = await restDownload(base, videoId);
    if (videoBytes.length === 0) throw new Error("Downloaded video is empty");
    return { ok: true, videoBytes, videoId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, videoId, error: "SHORT_VIDEO_MAKER_FAILED", message };
  }
}
