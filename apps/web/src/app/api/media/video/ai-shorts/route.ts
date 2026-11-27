import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { generateShortFilm } from "@/features/short-video/server/short-video-mcp";
import { fetchPexelsShort, pexelsConfigured } from "@/features/short-video/server/pexels-shorts";
import { planScenes } from "@/features/short-video/server/short-video-scenes";
import { renderViralShort } from "@/features/short-video/server/viral-shorts";

// POST /api/media/video/ai-shorts — generate a vertical short from a text prompt.
// Three engines, tried in order:
// 1. short-video-maker MCP server (opencode.json, port 3123).
// 2. Local viral engine: Pexels footage + multilingual neural voiceover +
//    TikTok-style word captions burned in with ffmpeg (no MCP server needed).
// 3. Pexels + Google AI Studio fallback: Gemini (GEMINI_API_KEY) turns the
//    prompt into stock search terms + caption, Pexels (PEXELS_API_KEY) supplies
//    a real portrait clip stored via the shared media storage.
// Body: { prompt (≥10 chars), durationSeconds? (5-300, default 15),
//         aspectRatio? (default "9:16"), voiceover? (default true),
//         organizationId? }
//
// Unlike /api/media/video this needs no APPROVED strategy (like Reels Studio
// sources): the finished asset is stored as kind VIDEO / type INSTAGRAM_REEL
// so it shows up in the Reels Studio gallery. No orphan rows — a PENDING row
// is deleted again whenever the download/persist step fails.
//
// GET — the org's AI-generated shorts (meta.source = "short-video-maker" | "viral" | "pexels").

export async function POST(req: NextRequest) {
  try {
    return await generateAiShort(req);
  } catch (error) {
    // Never leak an empty 500 (the client cannot JSON-parse it and reports
    // "could not reach the endpoint"). Always answer with structured JSON.
    console.error(
      "[media/video/ai-shorts] unhandled failure:",
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    return NextResponse.json(
      {
        error: "AI_SHORTS_FAILED",
        message:
          error instanceof Error && error.message
            ? error.message.slice(0, 500)
            : "Short generation failed unexpectedly — check the server logs.",
      },
      { status: 500 },
    );
  }
}

async function generateAiShort(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = (rawBody ?? {}) as {
    prompt?: unknown;
    durationSeconds?: unknown;
    aspectRatio?: unknown;
    voiceover?: unknown;
    captions?: unknown;
  };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10) {
    return NextResponse.json(
      { error: "PROMPT_TOO_SHORT", message: "Describe the short in at least 10 characters." },
      { status: 400 },
    );
  }
  const durationSeconds =
    typeof body.durationSeconds === "number" &&
    Number.isFinite(body.durationSeconds)
      ? Math.min(300, Math.max(5, Math.round(body.durationSeconds)))
      : 15;
  const aspectRatio =
    typeof body.aspectRatio === "string" && body.aspectRatio.trim().length > 0
      ? body.aspectRatio.trim()
      : "9:16";
  // Voiceover and burned word captions are independent toggles (both on by
  // default). Voice off = silent multi-clip montage; captions off = voice
  // mixed but no burned text. The MCP studio always burns both, so it only
  // runs when both are on.
  const wantVoiceover = body.voiceover !== false;
  const wantCaptions = body.captions !== false;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      {
        error: "Organization required (x-organization-id header or organizationId in body)",
        message: "No workspace selected — pick a business in the sidebar and try again.",
      },
      { status: 403 },
    );
  }

  let brain;
  try {
    brain = await getBusinessBrain(organizationId);
  } catch (error) {
    console.error(
      "[media/video/ai-shorts] business-brain lookup failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      {
        error: "BUSINESS_BRAIN_LOOKUP_FAILED",
        message:
          error instanceof Error && error.message
            ? error.message.slice(0, 300)
            : "Could not load the business workspace.",
      },
      { status: 500 },
    );
  }
  if (!brain) return brainMissingResponse();

  // Engine 1: short-video-maker server (Pexels backgrounds + Remotion
  // render). English narration ONLY — an Arabic (or Hebrew / Urdu / Persian
  // / CJK / Cyrillic) brief must skip it and go straight to the viral
  // engine, whose voices speak 100+ languages. Any Engine 1 failure (MCP
  // offline, planner LLM down, persist error) falls through to the Pexels
  // fallback instead of failing the request.
  //
  // The MCP render itself takes 15-25 min of server CPU, but this request
  // must not wait that long — browsers/proxies kill hung requests with a
  // bare "fetch failed". Cap the synchronous wait at 2 min: a fast render
  // still wins, a slow one falls through to the viral engine now.
  const needsNonEnglishVoice = /(?:[\u0600-\u06FF]|[\u0750-\u077F]|[\u08A0-\u08FF]|[\uFB50-\uFDFF]|[\uFE70-\uFEFF]|[\u0590-\u05FF]|[\u0900-\u097F]|[\u4E00-\u9FFF]|[\u3040-\u30FF]|[\uAC00-\uD7AF]|[\u0400-\u04FF]|[\u0E00-\u0E7F])/u.test(prompt);
  // Intentional routing, NOT a failure — keep it out of user-facing errors.
  let engine1Error: string | null = null;
  const mcpAllowed = wantVoiceover && wantCaptions && !needsNonEnglishVoice;
  if (!mcpAllowed) {
    if (needsNonEnglishVoice) {
      console.log("[media/video/ai-shorts] skipping English-only MCP engine for a non-English brief, using viral engine.");
    } else {
      console.log(`[media/video/ai-shorts] skipping MCP studio (voiceover=${wantVoiceover} captions=${wantCaptions}), using viral engine.`);
    }
  } else {
  try {
    const plan = await planScenes(organizationId, prompt, durationSeconds);
    const film = await generateShortFilm({ scenes: plan.scenes }, { pollTimeoutMs: 120_000 });
    if (film.ok && film.videoBytes) {
      const pending = await prisma.mediaAsset.create({
        data: {
          organizationId,
          businessBrainId: brain.id,
          kind: "VIDEO",
          type: "INSTAGRAM_REEL",
          status: "PENDING",
          prompt,
          meta: {
            source: "short-video-maker",
            videoId: film.videoId ?? null,
            durationSeconds,
            aspectRatio,
          } as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      const assetId = pending.id;
      try {
        const stored = await writeMediaFile(organizationId, assetId, "mp4", film.videoBytes);
        const row = await prisma.mediaAsset.update({
          where: { id: assetId },
          data: {
            status: "COMPLETED",
            url: stored.url,
            filePath: stored.filePath,
            meta: {
              source: "short-video-maker",
              videoId: film.videoId ?? null,
              durationSeconds,
              aspectRatio,
              caption: plan.caption,
              hashtags: plan.hashtags,
              contentType: "video/mp4",
            } as unknown as Prisma.InputJsonValue,
          },
          select: { id: true, url: true, status: true },
        });
        return NextResponse.json(
          {
            assetId: row.id,
            status: row.status,
            url: row.url,
            engine: "mcp",
            caption: plan.caption,
            hashtags: plan.hashtags,
          },
          { status: 201 },
        );
      } catch (error) {
        console.error(
          "[media/video/ai-shorts] failed to persist rendered film:",
          error instanceof Error ? error.message : String(error),
        );
        await prisma.mediaAsset.delete({ where: { id: assetId } }).catch(() => undefined);
        engine1Error = "Rendered film could not be saved — trying the stock-clip engine.";
      }
    } else {
      engine1Error = film.message ?? film.error ?? "MCP engine unavailable.";
    }
  } catch (error) {
    engine1Error =
      error instanceof Error ? error.message : String(error);
    console.error("[media/video/ai-shorts] engine 1 failed, trying viral:", engine1Error);
  }
  }

  // Engine 2: local viral render — multi-scene Pexels montage + neural
  // voiceover in the prompt's language + optional TikTok-style word captions.
  // The AI writes the voiceover script first, then derives the caption/title
  // FROM that narration. Needs PEXELS_API_KEY plus GEMINI_API_KEY (native
  // TTS) when voiceover is on; silent montages render without TTS. Any
  // failure falls through to the plain stock clip below.
  if (pexelsConfigured()) {
    try {
      const viral = await renderViralShort(organizationId, prompt, durationSeconds, {
        voiceover: wantVoiceover,
        captions: wantCaptions,
      });
      if (viral.ok && viral.videoBytes) {
        const pending = await prisma.mediaAsset.create({
          data: {
            organizationId,
            businessBrainId: brain.id,
            kind: "VIDEO",
            type: "INSTAGRAM_REEL",
            status: "PENDING",
            prompt,
            meta: {
              source: "viral",
              durationSeconds,
              aspectRatio,
              voiceover: wantVoiceover,
              captions: wantCaptions,
              voiceLang: viral.voiceLang ?? null,
              voice: viral.voice ?? null,
            } as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
        try {
          const stored = await writeMediaFile(organizationId, pending.id, "mp4", viral.videoBytes);
          const row = await prisma.mediaAsset.update({
            where: { id: pending.id },
            data: {
              status: "COMPLETED",
              url: stored.url,
              filePath: stored.filePath,
              meta: {
                source: "viral",
                durationSeconds: viral.actualDurationSeconds ?? durationSeconds,
                requestedSeconds: durationSeconds,
                aspectRatio,
                voiceover: wantVoiceover,
                captions: wantCaptions,
                voiceLang: viral.voiceLang ?? null,
                voice: viral.voice ?? null,
                captionsBurned: viral.captionsBurned ?? true,
                pexelsUrl: viral.pexelsUrl ?? null,
                videographer: viral.videographer ?? null,
                caption: viral.caption ?? null,
                narration: viral.narration ?? null,
                hashtags: viral.hashtags ?? [],
                query: viral.query ?? null,
                queries: viral.queries ?? [],
                scenes: viral.scenes ?? 1,
                contentType: "video/mp4",
              } as unknown as Prisma.InputJsonValue,
            },
            select: { id: true, url: true, status: true },
          });
          return NextResponse.json(
            {
              assetId: row.id,
              status: row.status,
              url: row.url,
              engine: "viral",
              caption: viral.caption ?? null,
              narration: viral.narration ?? null,
              hashtags: viral.hashtags ?? [],
              voiceLang: viral.voiceLang ?? null,
              voice: viral.voice ?? null,
              scenes: viral.scenes ?? 1,
              actualDurationSeconds: viral.actualDurationSeconds ?? durationSeconds,
              captionsBurned: viral.captionsBurned ?? true,
              ...(wantCaptions && viral.captionsBurned === false
                ? {
                    warning:
                      wantVoiceover
                        ? "Voiceover is mixed but word captions could not be burned — the server ffmpeg has no ass/subtitles filter. Install a full ffmpeg build (gyan.dev) for TikTok-style captions."
                        : "Silent montage — captions need a voiceover for word timings, so no text was burned. The post caption above still travels with the reel.",
                  }
                : {}),
              credit: viral.pexelsUrl ?? null,
            },
            { status: 201 },
          );
        } catch (error) {
          console.error(
            "[media/video/ai-shorts] failed to persist viral short:",
            error instanceof Error ? error.message : String(error),
          );
          await prisma.mediaAsset.delete({ where: { id: pending.id } }).catch(() => undefined);
        }
      } else {
        engine1Error = [engine1Error, viral.message ?? viral.error].filter(Boolean).join(" | ");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      engine1Error = [engine1Error, message].filter(Boolean).join(" | ");
      console.error("[media/video/ai-shorts] viral engine failed, trying stock clip:", message);
    }
  }

  // Engine 3: Pexels + Google AI Studio fallback (works with no MCP server).
  if (pexelsConfigured()) {
    let assetId: string;
    try {
      const pending = await prisma.mediaAsset.create({
        data: {
          organizationId,
          businessBrainId: brain.id,
          kind: "VIDEO",
          type: "INSTAGRAM_REEL",
          status: "PENDING",
          prompt,
          meta: {
            source: "pexels",
            durationSeconds,
            aspectRatio,
          } as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      assetId = pending.id;
    } catch (error) {
      console.error(
        "[media/video/ai-shorts] failed to create asset row:",
        error instanceof Error ? error.message : String(error),
      );
      return NextResponse.json({ error: "AI_SHORTS_PERSIST_FAILED" }, { status: 500 });
    }

    const stock = await fetchPexelsShort(organizationId, assetId, prompt, { durationSeconds });
    if (!stock.ok) {
      await prisma.mediaAsset.delete({ where: { id: assetId } }).catch(() => undefined);
      return NextResponse.json(
        {
          error: stock.error ?? "PEXELS_FAILED",
          message:
            (stock.message ?? "Stock-clip generation failed.") +
            (engine1Error ? ` (MCP engine also unavailable: ${engine1Error.slice(0, 200)})` : ""),
        },
        { status: stock.error === "PEXELS_NOT_CONFIGURED" ? 503 : 500 },
      );
    }

    try {
      const row = await prisma.mediaAsset.update({
        where: { id: assetId },
        data: {
          status: "COMPLETED",
          url: stock.url ?? null,
          filePath: stock.filePath ?? null,
          meta: {
            source: "pexels",
            durationSeconds,
            aspectRatio,
            voiceover: false,
            pexelsUrl: stock.pexelsUrl ?? null,
            videographer: stock.videographer ?? null,
            caption: stock.caption ?? null,
            hashtags: stock.hashtags ?? [],
            query: stock.query ?? null,
          } as unknown as Prisma.InputJsonValue,
        },
        select: { id: true, url: true, status: true },
      });
      return NextResponse.json(
        {
          assetId: row.id,
          status: row.status,
          url: row.url,
          engine: "pexels",
          caption: stock.caption ?? null,
          hashtags: stock.hashtags ?? [],
          credit: stock.pexelsUrl ?? null,
          // Silent stock clip — the voiceover engine failed. The UI shows
          // this so "no voice / no text" is never a mystery.
          warning: wantVoiceover
            ? `Silent stock clip — the voiceover engine failed (${(engine1Error ?? "unknown reason").slice(0, 220)}). Retry, or check the server logs / ffmpeg setup for voice + captions.`
            : undefined,
        },
        { status: 201 },
      );
    } catch (error) {
      console.error(
        "[media/video/ai-shorts] failed to finalize asset:",
        error instanceof Error ? error.message : String(error),
      );
      await prisma.mediaAsset.delete({ where: { id: assetId } }).catch(() => undefined);
      return NextResponse.json({ error: "AI_SHORTS_PERSIST_FAILED" }, { status: 500 });
    }
  }

  // Neither engine is available — tell the user exactly what to start/set,
  // including why Engine 1 did not produce a video.
  return NextResponse.json(
    {
      error: "AI_SHORTS_UNAVAILABLE",
      message:
        "No generation engine is available. Either start the short-video-maker MCP server on port 3123, or set PEXELS_API_KEY (free at pexels.com/api) for stock-clip shorts (+ GEMINI_API_KEY for AI captions)." +
        (engine1Error ? ` (MCP engine: ${engine1Error.slice(0, 300)})` : ""),
    },
    { status: 503 },
  );
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const assets = await prisma.mediaAsset.findMany({
      where: { organizationId, kind: "VIDEO", type: "INSTAGRAM_REEL" },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        url: true,
        prompt: true,
        meta: true,
        error: true,
        createdAt: true,
      },
    });
    const shorts = assets.filter(
      (a) =>
        a.meta !== null &&
        typeof a.meta === "object" &&
        ["short-video-maker", "viral", "pexels", "agnes"].includes(
          (a.meta as Record<string, unknown>).source as string,
        ),
    );
    return NextResponse.json({ shorts }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/ai-shorts] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "AI_SHORTS_LIST_FAILED" }, { status: 500 });
  }
}
