// ─── Agnes AI video (text2video / img2video) ─────────────────────────────────
// Free async video generator (platform.agnes-ai.com — no payment method).
//   1. POST /v1/videos  → { video_id, task_id }
//   2. Poll /agnesapi   → queued | in_progress | completed | failed
//   3. On completed the response carries a direct .mp4 url to download.
// Wrapped here so routes/pages stay domain-clean; AGNES_API_KEY is read from
// the environment (free at https://platform.agnes-ai.com/settings/apiKeys).

import {
  VIDEO_TYPES,
  VIDEO_TYPE_GUIDANCE,
  VIDEO_TYPE_LABELS,
} from "@ai-marketing-os/domain/client";

export interface AgnesVideoOptions {
  prompt: string;
  width: number;
  height: number;
  /** Must follow 8n + 1 (e.g. 121, 129, 241). Default 121 ≈ 5s @ 24fps. */
  numFrames?: number;
  /** Frames per second, 1-60. Default 24. */
  frameRate?: number;
  /** Optional reference-image URL for img2video mode. */
  image?: string;
}

export interface AgnesVideoJob {
  videoId: string;
  taskId?: string;
  model: string;
}

export type AgnesVideoStatus =
  "queued" | "in_progress" | "completed" | "failed";

export interface AgnesVideoPoll {
  status: AgnesVideoStatus;
  url?: string;
  error?: string;
}

export interface AgnesRenderResult {
  ok: boolean;
  videoBytes?: Buffer;
  videoId?: string;
  taskId?: string;
  model?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  numFrames?: number;
  frameRate?: number;
  error?: string;
  message?: string;
}

export function agnesConfigured(): boolean {
  return Boolean(process.env.AGNES_API_KEY?.trim());
}

export function agnesVideoModel(): string {
  return process.env.AGNES_VIDEO_MODEL?.trim() || "agnes-video-2.5-flash";
}

/** Returns a list of models to try in order: primary + known fallbacks.
 *  If AGNES_VIDEO_MODEL is set, it's tried first. Then common fallbacks.
 *  Only includes models known to support video generation (not chat models). */
export function agnesVideoModelsToTry(): string[] {
  const primary = agnesVideoModel();
  const fallbacks = [
    "agnes-video-2.5-flash",
    "agnes-2.5-flash",
    "agnes-video-v1.0",
    "agnes-video-v2.1",
    "agnes-video-v2",
    // "agnes-video" is a CHAT model (use /v1/chat/completions), not video
  ];
  // Deduplicate while preserving order
  return [primary, ...fallbacks].filter(
    (m, i, arr) => arr.indexOf(m) === i
  );
}

function agnesBaseUrl(): string {
  return process.env.AGNES_BASE_URL?.trim() || "https://apihub.agnes-ai.com/v1";
}

function agnesAuthHeaders(
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    Authorization: `Bearer ${process.env.AGNES_API_KEY?.trim() ?? ""}`,
    ...extra,
  };
}

/** Create an Agnes video job and return the ids used for polling.
 *  The free tier often answers 503 "video_queue_full / Service busy" at
 *  create time — a transient capacity error, not a bad request. Retry it
 *  with backoff (up to ~12 minutes, matching the per-take maxWaitMs) before
 *  giving up so one busy spell does not kill the whole multi-minute render.
 *
 *  Note: "model_not_found" errors (HTTP 503 with specific message) are NOT
 *  retryable — they indicate the model is not available on this account.
 *  Falls back to known alternative models automatically. */
export async function createAgnesVideoJob(
  opts: AgnesVideoOptions,
): Promise<AgnesVideoJob> {
  // ~35 min total across 15 waits: long enough to ride out persistent
  // queue-full on the free tier. After the first ~5 min, backs off to
  // 3-5 min intervals to be a good citizen while waiting for a slot.
  const RETRY_DELAYS_MS = [
    10_000,   // 10s
    20_000,   // 20s
    30_000,   // 30s
    60_000,   // 1m
    90_000,   // 1.5m
    120_000,  // 2m
    180_000,  // 3m
    180_000,  // 3m
    300_000,  // 5m
    300_000,  // 5m
    300_000,  // 5m
    300_000,  // 5m
    300_000,  // 5m
    300_000,  // 5m
    300_000,  // 5m
  ];
  const modelsToTry = agnesVideoModelsToTry();
  
  for (let modelIndex = 0; modelIndex < modelsToTry.length; modelIndex++) {
    const model = modelsToTry[modelIndex];
    if (modelIndex > 0) {
      console.log(`[agnes] Trying fallback model: ${model}`);
    }
    
    // Check if this is a Flash model (new API format)
    const isFlashModel = model.includes("flash");
    
    for (let attempt = 0; ; attempt += 1) {
      let fatal: unknown = null;
      try {
        const requestBody: Record<string, unknown> = {
          model,
          prompt: opts.prompt,
        };
        
        if (isFlashModel) {
          // Flash model API format (agnes-video-2.5-flash)
          requestBody.size = "720P";
          requestBody.seconds = String(Math.max(4, Math.min(12, Math.round((opts.numFrames ?? 121) / (opts.frameRate ?? 24)))));
          requestBody.mode = "text";
          requestBody.aspect_ratio = getAspectRatio(opts.width, opts.height);
          if (opts.image) {
            // Flash uses reference mode with images array
            requestBody.mode = "reference";
            requestBody.images = [opts.image];
          }
        } else {
          // Legacy model API format
          requestBody.width = opts.width;
          requestBody.height = opts.height;
          requestBody.num_frames = opts.numFrames ?? 121;
          requestBody.frame_rate = opts.frameRate ?? 24;
          if (opts.image) {
            requestBody.image = opts.image;
          }
        }
        
        const res = await fetch(`${agnesBaseUrl()}/videos`, {
          method: "POST",
          headers: agnesAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(60_000),
        });
        if (res.ok) {
          const body = (await res.json()) as {
            video_id?: string;
            id?: string;
            task_id?: string;
          };
          const videoId = body.video_id ?? body.id;
          if (!videoId) {
            fatal = new Error("Agnes accepted the job but returned no video_id.");
          } else {
            if (attempt > 0 || modelIndex > 0) {
              console.log(`[agnes] create succeeded with model "${model}"${attempt > 0 ? ` on attempt ${attempt + 1}` : ""}`);
            }
            return { videoId, taskId: body.task_id, model };
          }
        } else {
          const detail = await res.text().catch(() => "");
          const err = new Error(
            `Agnes create failed (HTTP ${res.status}): ${detail.slice(0, 300)}`,
          );
          // Check for model_not_found error — this is permanent, not retryable
          // Also treat "is a chat model" errors as model-unavailable (try fallback)
          const isModelNotFound =
            detail.includes("model_not_found") ||
            detail.includes("No available channel for model");
          const isChatModelError = detail.includes("is a chat model") || detail.includes("Use /v1/chat/completions");
          const isModelUnavailable = isModelNotFound || isChatModelError;
          // Capacity signal from the free tier: {"code":"video_queue_full",
          // "message":"video queue is full, please retry later", ...} (HTTP
          // 503). Explicitly retryable — the queue drains, the request was
          // fine. Matched case-insensitively on code + message so future
          // wording tweaks still retry instead of failing the take.
          const lowerDetail = detail.toLowerCase();
          const isQueueFull =
            lowerDetail.includes("video_queue_full") ||
            lowerDetail.includes("queue_full") ||
            lowerDetail.includes("queue is full") ||
            lowerDetail.includes("service busy") ||
            lowerDetail.includes("inference slot is in use");
          // Only capacity/rate/transient failures are worth retrying — a 4xx
          // (other than 429) means the request itself is bad.
          // model_not_found (503 with specific message) and chat model errors (400) are NOT retryable.
          // Queue-full 503s are the classic transient case: always retryable.
          const retryable =
            !isModelUnavailable &&
            (isQueueFull ||
              res.status === 429 ||
              res.status === 503 ||
              res.status >= 500);
          if (!retryable || attempt >= RETRY_DELAYS_MS.length) {
            if (isModelUnavailable) {
              // Try next fallback model if available
              if (modelIndex < modelsToTry.length - 1) {
                console.log(`[agnes] Model "${model}" not available, trying fallback...`);
                break; // Break inner loop to try next model
              }
              // No more fallbacks - this is a fatal error
              fatal = new Error(
                `None of the Agnes video models are available on this account (tried: ${modelsToTry.join(", ")}). ` +
                  `Please check your Agnes AI dashboard (https://platform.agnes-ai.com) ` +
                  `for available VIDEO models (not chat models). ` +
                  `Set AGNES_VIDEO_MODEL to a working video model name. ` +
                  `Original error: ${detail.slice(0, 300)}`,
              );
            } else if (isQueueFull) {
              // Retries exhausted while the queue stayed full: say so plainly
              // (with what to do) instead of dumping raw JSON into the library.
              fatal = new Error(
                `Agnes video queue is full after ${attempt + 1} tries over ~${Math.round(RETRY_DELAYS_MS.slice(0, attempt + 1).reduce((a, b) => a + b, 0) / 60_000)} minutes — your prompt was fine, there was just no free inference slot. ` +
                  `Wait a few minutes and generate again (off-peak is fastest). ` +
                  `Original error: ${detail.slice(0, 200)}`,
              );
            } else {
              fatal = err;
            }
          } else {
            const waitS = Math.round(RETRY_DELAYS_MS[attempt] / 1000);
            console.log(
              isQueueFull
                ? `[agnes] video queue full (HTTP ${res.status}), waiting ${waitS}s for a slot (attempt ${attempt + 1}/${RETRY_DELAYS_MS.length + 1})`
                : `[agnes] create busy (HTTP ${res.status}), retrying in ${waitS}s (attempt ${attempt + 1})`,
            );
          }
        }
      } catch (error) {
        // Network/abort errors are transient too.
        const message = error instanceof Error ? error.message : String(error);
        if (
          message.startsWith("Agnes accepted the job") ||
          attempt >= RETRY_DELAYS_MS.length
        ) {
          fatal = error;
        } else {
          console.log(
            `[agnes] create attempt ${attempt + 1} failed (${message.slice(0, 120)}), retrying in ${Math.round((RETRY_DELAYS_MS[attempt] ?? 0) / 1000)}s`,
          );
        }
      }
      if (fatal) throw fatal;
      await sleep(RETRY_DELAYS_MS[attempt] ?? 120_000);
    }
    // If we get here, the inner loop broke due to model_not_found and we'll try the next model
  }
  // All models exhausted without success
  throw new Error(
    `All Agnes video models failed (tried: ${modelsToTry.join(", ")}). ` +
      `Please check your Agnes AI dashboard (https://platform.agnes-ai.com) ` +
      `for available VIDEO models (not chat models). ` +
      `Set AGNES_VIDEO_MODEL to a working video model name.`,
  );
}

/** Map width/height to Agnes aspect_ratio string. */
function getAspectRatio(width: number, height: number): string {
  const ratio = width / height;
  if (Math.abs(ratio - 21/9) < 0.05) return "21:9";
  if (Math.abs(ratio - 16/9) < 0.05) return "16:9";
  if (Math.abs(ratio - 4/3) < 0.05) return "4:3";
  if (Math.abs(ratio - 1) < 0.05) return "1:1";
  if (Math.abs(ratio - 3/4) < 0.05) return "3:4";
  if (Math.abs(ratio - 9/16) < 0.05) return "9:16";
  return "16:9"; // default
}

/** One poll of an in-flight Agnes job. */
export async function pollAgnesVideo(
  videoId: string,
  model?: string,
): Promise<AgnesVideoPoll> {
  const url = `${agnesBaseUrl()}/agnesapi?video_id=${encodeURIComponent(videoId)}&model_name=${encodeURIComponent(
    model ?? agnesVideoModel(),
  )}`;
  const res = await fetch(url, {
    headers: agnesAuthHeaders(),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Agnes poll failed (HTTP ${res.status}): ${detail.slice(0, 300)}`,
    );
  }
  const body = (await res.json()) as {
    status?: string;
    url?: string;
    error?: string;
    message?: string;
  };
  const status = (body.status ?? "queued") as AgnesVideoStatus;
  if (status === "completed") {
    return { status, url: typeof body.url === "string" ? body.url : undefined };
  }
  if (status === "failed") {
    return {
      status,
      error: body.error ?? body.message ?? "Agnes video generation failed.",
    };
  }
  return { status };
}

/** Blocking render: create → poll every ~10s until done → download the .mp4. */
export async function renderAgnesVideo(
  opts: AgnesVideoOptions & { pollIntervalMs?: number; maxWaitMs?: number },
): Promise<AgnesRenderResult> {
  const pollInterval = opts.pollIntervalMs ?? 10_000;
  const maxWait = opts.maxWaitMs ?? 30 * 60_000;
  const numFrames = opts.numFrames ?? 121;
  const frameRate = opts.frameRate ?? 24;

  let job: AgnesVideoJob;
  try {
    job = await createAgnesVideoJob(opts);
  } catch (error) {
    return {
      ok: false,
      error: "AGNES_CREATE_FAILED",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const deadline = Date.now() + maxWait;
  while (Date.now() < deadline) {
    let poll: AgnesVideoPoll;
    try {
      poll = await pollAgnesVideo(job.videoId, job.model);
    } catch (error) {
      // Transient network/poll errors are retried on the next tick.
      await sleep(pollInterval);
      continue;
    }
    if (poll.status === "completed" && poll.url) {
      try {
        const videoBytes = await downloadAgnesVideo(poll.url);
        // NOTE: durationSeconds here is the num_frames/frame_rate estimate.
        // The real (probed) duration is measured in the post-process engine
        // (lib/video-postprocess.ts) which the route runs on the final clip —
        // that file imports node builtins and must never enter the client
        // bundle, so it is not imported from this module.
        return {
          ok: true,
          videoBytes,
          videoId: job.videoId,
          taskId: job.taskId,
          model: job.model,
          durationSeconds: Math.round(numFrames / frameRate),
          width: opts.width,
          height: opts.height,
          numFrames,
          frameRate,
        };
      } catch (error) {
        return {
          ok: false,
          error: "AGNES_DOWNLOAD_FAILED",
          message: error instanceof Error ? error.message : String(error),
          videoId: job.videoId,
          taskId: job.taskId,
          model: job.model,
        };
      }
    }
    if (poll.status === "failed") {
      return {
        ok: false,
        error: "AGNES_GENERATION_FAILED",
        message: poll.error ?? "Agnes video generation failed.",
        videoId: job.videoId,
        taskId: job.taskId,
        model: job.model,
      };
    }
    await sleep(pollInterval);
  }

  return {
    ok: false,
    error: "AGNES_TIMED_OUT",
    message: `Agnes still rendering after ${Math.round(maxWait / 60_000)} minutes — check back later.`,
    videoId: job.videoId,
    taskId: job.taskId,
    model: job.model,
  };
}

async function downloadAgnesVideo(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) {
    throw new Error(
      `Download failed (HTTP ${res.status}) for ${url.slice(0, 120)}`,
    );
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0) throw new Error("Downloaded video is empty.");
  return bytes;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** True when an Agnes create body/status means "free-tier video queue is
 *  full" (transient capacity, retry) rather than a bad request. Exported
 *  for unit tests. Matches the {"code":"video_queue_full"} envelope plus
 *  known wording variants, case-insensitively. */
export function isAgnesQueueFull(detail: string): boolean {
  const lower = detail.toLowerCase();
  return (
    lower.includes("video_queue_full") ||
    lower.includes("queue_full") ||
    lower.includes("queue is full") ||
    lower.includes("service busy") ||
    lower.includes("inference slot is in use")
  );
}

/** Aspect presets → pixel dimensions the Agnes video endpoint accepts. */
export const AGNES_ASPECT_PRESETS = [
  { id: "16:9", label: "16:9", width: 1152, height: 768 },
  { id: "9:16", label: "9:16", width: 768, height: 1152 },
  { id: "1:1", label: "1:1", width: 768, height: 768 },
] as const;

export type AgnesAspectId = (typeof AGNES_ASPECT_PRESETS)[number]["id"];

/** Frame counts (8n + 1) → approximate seconds at the given frame rate. */
export const AGNES_FRAME_OPTIONS = [
  { frames: 121, label: "121", seconds: 5 },
  { frames: 241, label: "241", seconds: 10 },
  { frames: 441, label: "441", seconds: 18 },
] as const;

// ─── Systematic prompt builder ───────────────────────────────────────────────
// Turns the user's raw one-liner into a disciplined video brief: still THEIR
// intent verbatim, then explicit generation directives (same-language output,
// brand/product role, cinematic quality, no watermark/logo/text mangling).
// Deterministic — no extra LLM hop or latency, and it reads cleanly to the
// video model.

/** True when the brief is written in Arabic script — spoken lines and visible
 *  text must stay Arabic instead of falling back to the English default. */
export function briefWantsArabic(raw: string): boolean {
  return /[؀-ۿ]/.test(raw);
}

export interface AgnesPromptContext {
  /** BusinessBrain businessName — brand voice to follow. */
  businessName?: string;
  /** BusinessBrain industry. */
  industry?: string;
  /** BusinessBrain businessDescription — product role reference. */
  businessDescription?: string;
  /** Product names to feature (drawn from productsServices). */
  products?: string[];
  /** Video Studio style (one of the 11 VIDEO_TYPES) — shapes the brief. */
  videoType?: string;
}

/** Tolerant extraction of product names from the BusinessBrain Json field. */
export function extractProductNames(productsServices: unknown): string[] {
  if (!Array.isArray(productsServices)) return [];
  return productsServices.flatMap((item) => {
    if (typeof item === "string") return [item.trim()];
    if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const name = rec.name ?? rec.productName ?? rec.title;
      if (typeof name === "string" && name.trim().length > 0)
        return [name.trim()];
    }
    return [];
  });
}

export function buildSystematicAgnesPrompt(
  raw: string,
  ctx: AgnesPromptContext = {},
): string {
  const cleanRaw = raw.trim();
  if (cleanRaw.length === 0) return cleanRaw;

  const directives: string[] = [];
  // Video style first — it shapes everything the model draws.
  if (ctx.videoType && (VIDEO_TYPES as readonly string[]).includes(ctx.videoType)) {
    const label =
      VIDEO_TYPE_LABELS[ctx.videoType as keyof typeof VIDEO_TYPE_LABELS] ??
      ctx.videoType;
    const guidance =
      VIDEO_TYPE_GUIDANCE[ctx.videoType as keyof typeof VIDEO_TYPE_GUIDANCE] ??
      "";
    directives.push(
      guidance ? `Video style (${label}): ${guidance}.` : `Video style: ${label}.`,
    );
  }
  // Two languages, two jobs:
  //   1. VOICEOVER language follows the BRIEF (Arabic brief → Arabic voice /
  //      Arabic subtitles) — the smart part a human asks for.
  //   2. VIDEO GENERATION stays on strong ENGLISH keywords: the diffusion
  //      model is far more reliable with English style/visual terms, so on-
  //      screen text, labels, logos and any baked-in words are forced to
  //      English even when the brief is Arabic.
  // A hardcoded "English only" here used to dub Arabic briefs into English
  // voiceover; the naive fix (Arabic everywhere) used to break visual
  // quality on Arabic keywords. Splitting them keeps both.
  const arabic = briefWantsArabic(cleanRaw);
  directives.push(
    arabic
      ? "The voiceover narration and subtitles must be in clear, correct Modern Standard Arabic — never English."
      : "The voiceover narration and subtitles must match the language of the brief above (default to clear, correct English unless the brief is written in another language).",
  );
  directives.push(
    "Video generation keywords, scene descriptions, camera directions, style terms and all on-screen text, signs, captions, logos must be written in clear, correct ENGLISH only — never Arabic keywords — the model follows English visual terms far more reliably.",
  );
  directives.push(
    "Cinematic and marketing-ready: strong lighting and composition, stable subjects and camera motion, consistent character/scene design across all takes, no flicker, morphing, or distorted words.",
  );
  directives.push(
    "No watermarks, logos, or brand marks unless the brief names one.",
  );

  const brand = ctx.businessName?.trim();
  if (brand) {
    directives.push(
      `Follow the brand voice and product role of "${brand}"${ctx.industry?.trim() ? ` (${ctx.industry.trim()})` : ""}.`,
    );
  }
  if (ctx.businessDescription?.trim()) {
    directives.push(
      `Ground the content in this business context: ${ctx.businessDescription.trim()}.`,
    );
  }
  const products = (ctx.products ?? [])
    .filter((p) => p && p.length > 0)
    .slice(0, 3);
  if (products.length > 0) {
    directives.push(
      `Feature the product(s) — ${products.join(", ")} — as the natural focus when relevant to the brief.`,
    );
  }

  const numbered = directives.map((d, i) => `${i + 1}. ${d}`).join(" ");
  return `${cleanRaw} Extra directives: ${numbered}`;
}