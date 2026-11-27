import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getMeteredGateway } from "@/server/ai/ai-gateway";
import { ffmpegExe } from "@/features/short-video/server/ffmpeg-encoder";

// ─── Pexels + Google AI Studio fallback for AI shorts ────────────────────────
// When the short-video-maker MCP server is offline, AI Generate still works:
// Google AI Studio (GEMINI_API_KEY) turns the prompt into Pexels search terms
// + caption/hashtags, then the Pexels API (PEXELS_API_KEY) supplies a real
// portrait stock clip which is stored via the shared media storage and served
// through GET /api/media/file/:id. Without GEMINI_API_KEY a deterministic
// keyword fallback builds the search queries instead.

export function pexelsConfigured(): boolean {
  return Boolean(process.env.PEXELS_API_KEY?.trim());
}

const STOPWORDS = new Set(
  "a,an,the,and,or,for,with,without,from,into,that,this,these,those,are,is,was,were,be,been,of,on,in,to,at,by,as,it,its,it's,you,your,we,our,they,their,he,she,his,her,will,shall,can,could,should,would,make,makes,made,create,video,short,reel,second,seconds,vertical,clip,ad,show,showing,showcase,featuring,featuring,please".split(
    ",",
  ),
);

function keywordQueries(prompt: string): string[] {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  const unique = [...new Set(words)];
  // Arabic / non-Latin briefs leave no Latin keywords — Pexels cannot search
  // Arabic script, so fall back to generic footage (the voiceover still
  // carries the Arabic message).
  if (unique.length === 0) return ["city lifestyle", "happy people", "business"];
  return [
    unique.slice(0, 3).join(" "),
    unique.slice(0, 2).join(" "),
    unique[0] ?? prompt.slice(0, 60),
  ].filter(Boolean);
}

const QueryPlanSchema = z.object({
  queries: z.array(z.string()).min(1).max(4),
  caption: z.string().nullable(),
  hashtags: z.array(z.string()).max(10),
});

interface QueryPlan {
  queries: string[];
  caption: string | null;
  hashtags: string[];
}

async function planWithGemini(
  organizationId: string,
  prompt: string,
): Promise<QueryPlan | null> {
  if (!hasLLMProviderConfigured()) return null;
  try {
    const gateway = getMeteredGateway({
      organizationId,
      feature: "reels/ai-shorts",
      step: "pexels-plan",
      lite: true,
    });
    const raw = (await gateway.generateStructuredOutput(
      [
        "You plan a vertical stock-footage short from a user brief.",
        "Return JSON: { queries: 2-3 short Pexels video search queries (2-4 concrete visual keywords each, no abstract words), caption: one punchy Instagram caption (or null), hashtags: up to 8 lowercase hashtags without # }",
        "Brief: " + prompt.slice(0, 1000),
      ].join("\n"),
      QueryPlanSchema,
    )) as z.infer<typeof QueryPlanSchema>;
    const plan = QueryPlanSchema.parse(raw);
    return {
      queries: plan.queries.filter((q: string) => q.trim().length > 0),
      caption: plan.caption,
      hashtags: plan.hashtags,
    };
  } catch {
    return null;
  }
}

interface PexelsVideoFile {
  link: string;
  width: number;
  height: number;
  size_mbps?: number;
}

export interface PexelsVideo {
  id: number;
  url: string;
  user?: { name?: string };
  video_files?: PexelsVideoFile[];
}

// Pexels sits behind Cloudflare (error 1010) — requests without a browser
// User-Agent are rejected, so every call carries browser-like headers.
const PEXELS_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Accept: "application/json",
};

/** Search Pexels for stock clips (exported for the video engines). */
export async function searchPexels(
  query: string,
  opts: { orientation?: "portrait" | "landscape" } = {},
): Promise<PexelsVideo[]> {
  const orientation = opts.orientation ?? "portrait";
  const key = process.env.PEXELS_API_KEY?.trim() ?? "";
  const res = await fetch(
    `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${orientation}&size=medium&per_page=5`,
    { headers: { Authorization: key, ...PEXELS_HEADERS } },
  );
  if (res.status === 401 || res.status === 403) {
    throw new Error("PEXELS_KEY_INVALID");
  }
  if (!res.ok) {
    throw new Error(`Pexels search failed (HTTP ${res.status})`);
  }
  const body = (await res.json()) as { videos?: PexelsVideo[] };
  return body.videos ?? [];
}

/** Prefer a stock file matching the target orientation (exported for the video engines). */
export function pickFile(
  video: PexelsVideo,
  opts: { orientation?: "portrait" | "landscape" } = {},
): PexelsVideoFile | null {
  const orientation = opts.orientation ?? "portrait";
  const files = (video.video_files ?? []).filter((f) => f.link?.startsWith("http"));
  if (files.length === 0) return null;
  const matching =
    orientation === "landscape"
      ? files.filter((f) => f.width >= f.height)
      : files.filter((f) => f.height >= f.width);
  const pool = matching.length > 0 ? matching : files;
  pool.sort((a, b) => a.width - b.width);
  const minWidth = orientation === "landscape" ? 960 : 480;
  // Smallest file that is at least 480p wide (720p+ for landscape), else the smallest overall.
  return pool.find((f) => f.width >= minWidth) ?? pool[0] ?? null;
}

export interface PexelsShortResult {
  ok: boolean;
  filePath?: string;
  url?: string;
  pexelsUrl?: string;
  videographer?: string;
  caption?: string | null;
  hashtags?: string[];
  query?: string;
  error?: string;
  message?: string;
}

const MAX_BYTES = 512 * 1024 * 1024;

/** Download a Pexels file link with browser-like headers + size guard. Exported for the viral engine. */
export async function downloadPexelsFile(link: string, maxBytes = MAX_BYTES): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const dl = await fetch(link, {
      signal: controller.signal,
      headers: { "User-Agent": PEXELS_HEADERS["User-Agent"] },
    });
    if (!dl.ok) throw new Error(`Stock download failed (HTTP ${dl.status})`);
    const length = Number(dl.headers.get("content-length") ?? "0");
    if (length > maxBytes) throw new Error("Stock clip exceeds size limit — skipping.");
    const buffer = Buffer.from(await dl.arrayBuffer());
    if (buffer.length === 0 || buffer.length > maxBytes) {
      throw new Error("Downloaded clip is empty or exceeds size limit — skipping.");
    }
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Trim a downloaded clip to the requested short length (stream-copy, no
 * re-encode — fast and lossless). Returns the original buffer whenever
 * ffmpeg is missing or the trim fails, so a missing binary never breaks
 * generation.
 */
async function trimToDuration(buffer: Buffer, seconds: number): Promise<Buffer> {
  if (!Number.isFinite(seconds) || seconds < 5) return buffer;
  const dir = await mkdtemp(join(tmpdir(), "ai-short-"));
  const input = join(dir, "in.mp4");
  const output = join(dir, "out.mp4");
  try {
    await writeFile(input, buffer);
    await new Promise<void>((resolve, reject) => {
      execFile(
        ffmpegExe(),
        ["-y", "-v", "error", "-ss", "0", "-i", input, "-t", String(seconds), "-c", "copy", output],
        { timeout: 120_000 },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    return await readFile(output);
  } catch {
    return buffer;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function fetchPexelsShort(
  organizationId: string,
  assetId: string,
  prompt: string,
  opts: { durationSeconds?: number } = {},
): Promise<PexelsShortResult> {
  if (!pexelsConfigured()) {
    return {
      ok: false,
      error: "PEXELS_NOT_CONFIGURED",
      message: "Set PEXELS_API_KEY (get one free at pexels.com/api) to enable stock-clip generation.",
    };
  }

  const geminiPlan = await planWithGemini(organizationId, prompt);
  const queries =
    geminiPlan && geminiPlan.queries.length > 0
      ? geminiPlan.queries
      : keywordQueries(prompt);

  let lastError = "No portrait stock video found for this brief — try different words.";
  for (const query of queries) {
    let videos: PexelsVideo[];
    try {
      videos = await searchPexels(query);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === "PEXELS_KEY_INVALID") {
        return {
          ok: false,
          error: "PEXELS_KEY_INVALID",
          message: "PEXELS_API_KEY was rejected — check the key at pexels.com/api.",
        };
      }
      lastError = message;
      continue;
    }
    for (const video of videos) {
      const file = pickFile(video);
      if (!file) continue;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 90_000);
        let buffer: Buffer;
        try {
          const dl = await fetch(file.link, {
            signal: controller.signal,
            headers: { "User-Agent": PEXELS_HEADERS["User-Agent"] },
          });
          if (!dl.ok) {
            lastError = `Stock download failed (HTTP ${dl.status})`;
            continue;
          }
          const length = Number(dl.headers.get("content-length") ?? "0");
          if (length > MAX_BYTES) {
            lastError = "Stock clip exceeds 512MB — skipping.";
            continue;
          }
          buffer = Buffer.from(await dl.arrayBuffer());
        } finally {
          clearTimeout(timer);
        }
        if (buffer.length === 0 || buffer.length > MAX_BYTES) {
          lastError = "Downloaded clip is empty or exceeds 512MB — skipping.";
          continue;
        }
        // Honor the requested short length (no-op when ffmpeg is unavailable).
        buffer = await trimToDuration(buffer, opts.durationSeconds ?? 15);
        const stored = await writeMediaFile(organizationId, assetId, "mp4", buffer);
        return {
          ok: true,
          filePath: stored.filePath,
          url: stored.url,
          pexelsUrl: video.url,
          videographer: video.user?.name,
          caption: geminiPlan?.caption ?? null,
          hashtags: geminiPlan?.hashtags ?? [],
          query,
        };
      } catch {
        lastError = "Stock download failed — trying the next clip.";
      }
    }
  }
  return { ok: false, error: "PEXELS_NO_MATCH", message: lastError };
}
