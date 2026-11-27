import { readJson, readFormData } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import * as path from "node:path";
import { prisma } from "@ai-marketing-os/db";
import {
  isTrustedYouTubeUrl,
  mediaStorageDir,
  SourceVideoRequestSchema,
  writeMediaFile,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { enqueueSourceVideo } from "@/server/queues/source-video-queue";

// POST /api/media/video/source — ingest an existing video for repurposing.
//
// Two shapes, discriminated by content type:
//   FormData  { file: video/* }        → UPLOAD (stored on disk, ≤512MB)
//   JSON      { kind: "YOUTUBE", url } → YOUTUBE (yt-dlp runs in the worker)
//
// NO strategy gate: repurposing an existing video is allowed before any
// strategy is approved (assets carry optional strategyId). The async work
// (transcribe → key moments → ffmpeg cuts) lives on the BullMQ worker; this
// route persists the SourceVideo row and enqueues.
//
// GET /api/media/video/source — the org's source videos (newest 20).

export const runtime = "nodejs";

/** Max upload size (512MB, per spec). */
const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;

/** Extension for a video MIME type (mp4 is the canonical default). */
function extensionForVideoMime(mimeType: string): string {
  if (mimeType === "video/mp4") return "mp4";
  if (mimeType === "video/webm") return "webm";
  if (mimeType === "video/quicktime") return "mov";
  if (mimeType === "video/x-msvideo") return "avi";
  if (mimeType === "video/mpeg") return "mpeg";
  if (mimeType === "video/x-matroska") return "mkv";
  return "mp4";
}

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  const contentType = req.headers.get("content-type") ?? "";
  const isMultipart = contentType.toLowerCase().includes("multipart/form-data");

  // ─── UPLOAD path (multipart) ───────────────────────────────────────────────
  if (isMultipart) {
    let form: FormData;
    try {
      form = await readFormData(req);
    } catch {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (!file.type.startsWith("video/")) {
      return NextResponse.json(
        { error: "Invalid file type — upload a video (mp4, webm, mov…)" },
        { status: 400 },
      );
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "File too large — maximum size is 512MB" },
        { status: 400 },
      );
    }

    const id = crypto.randomUUID();
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.length === 0) {
        return NextResponse.json({ error: "Empty file" }, { status: 400 });
      }

      const { filePath } = await writeMediaFile(organizationId, id, extensionForVideoMime(file.type), buffer);

      const source = await prisma.sourceVideo.create({
        data: {
          id,
          organizationId,
          businessBrainId: brain.id,
          kind: "UPLOAD",
          filename: file.name,
          storagePath: filePath,
          status: "PENDING",
        },
        select: { id: true },
      });

      const enqueued = await enqueueSourceVideo({ sourceVideoId: source.id, organizationId });
      if (!enqueued) {
        await prisma.sourceVideo.delete({ where: { id: source.id } }).catch(() => {});
        return NextResponse.json(
          {
            error: "MEDIA_QUEUE_UNAVAILABLE",
            message: "Video repurposing requires the background worker (Redis) — start Redis and the worker.",
          },
          { status: 503 },
        );
      }

      return NextResponse.json(
        { sourceVideoId: source.id, status: "PENDING", kind: "UPLOAD" },
        { status: 202 },
      );
    } catch (error) {
      console.error(
        "[media/video/source] upload failed:",
        error instanceof Error ? error.message : String(error),
      );
      return NextResponse.json(
        { error: "SOURCE_UPLOAD_FAILED", message: "Could not store the upload" },
        { status: 500 },
      );
    }
  }

  // ─── YOUTUBE path (JSON) ───────────────────────────────────────────────────
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body — or upload a file instead" }, { status: 400 });
  }

  const parsed = SourceVideoRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { url } = parsed.data;
  if (!isTrustedYouTubeUrl(url ?? "")) {
    return NextResponse.json(
      { error: "Untrusted YouTube URL", message: "Only youtube.com / youtu.be links are accepted." },
      { status: 400 },
    );
  }

  const id = crypto.randomUUID();
  try {
    // storagePath is required and gets the would-be download path; the worker
    // corrects it to the real file after yt-dlp finishes.
    const placeholder = path.join(mediaStorageDir(), organizationId, `yt-src-${id}.mp4`);
    const source = await prisma.sourceVideo.create({
      data: {
        id,
        organizationId,
        businessBrainId: brain.id,
        kind: "YOUTUBE",
        sourceUrl: url,
        storagePath: placeholder,
        status: "PENDING",
      },
      select: { id: true },
    });

    const enqueued = await enqueueSourceVideo({ sourceVideoId: source.id, organizationId });
    if (!enqueued) {
      await prisma.sourceVideo.delete({ where: { id: source.id } }).catch(() => {});
      return NextResponse.json(
        {
          error: "MEDIA_QUEUE_UNAVAILABLE",
          message: "Video repurposing requires the background worker (Redis) — start Redis and the worker.",
        },
        { status: 503 },
      );
    }

    return NextResponse.json(
      { sourceVideoId: source.id, status: "PENDING", kind: "YOUTUBE" },
      { status: 202 },
    );
  } catch (error) {
    console.error(
      "[media/video/source] youtube create failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "SOURCE_CREATE_FAILED", message: "Could not create the source video" },
      { status: 500 },
    );
  }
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
    const sources = await prisma.sourceVideo.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        kind: true,
        filename: true,
        sourceUrl: true,
        durationMs: true,
        status: true,
        error: true,
        createdAt: true,
        _count: { select: { clips: true } },
      },
    });

    return NextResponse.json({ sources }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/source] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "SOURCE_LIST_FAILED" }, { status: 500 });
  }
}