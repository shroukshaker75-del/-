import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

// GET /api/media/file/:id — stream a stored media file (org-scoped)
//
// Serves both uploads (ProductImage) and generated assets (MediaAsset). When
// the caller sends an org id (fetch/XHR with the x-organization-id header)
// the org-scoped findFirst IS the tenancy check: an id from another org
// simply does not exist for this caller (404).
//
// NOTE on <video>/<img> tags: browsers load media tags with a plain GET and
// cannot attach the x-organization-id header, so a headerless request falls
// back to an id-only lookup. Asset ids are unguessable cuids, so the URL
// itself acts as the capability — the same trade-off as a signed URL.
// Content-type comes from the stored meta.contentType when present, else
// from the file extension.

export const runtime = "nodejs";

/** Minimal extension → MIME map (covers everything the media domain writes). */
const EXT_MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
};

function mimeTypeFor(filePath: string, fallback: string | null): string {
  if (fallback && fallback.length > 0) return fallback;
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MIME_TYPES[ext] ?? "application/octet-stream";
}

function extensionMime(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MIME_TYPES[ext] ?? "application/octet-stream";
}

/**
 * Parses a single Range header (bytes=start-end | bytes=start- | bytes=-suffix).
 * Returns null when the header is absent, malformed, or unsatisfiable so the
 * caller can fall back to a full 200 response.
 */
function parseByteRange(header: string, size: number): { start: number; end: number } | null {
  if (size === 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, startRaw, endRaw] = match;
  if (startRaw === "" && endRaw === "") return null;

  if (startRaw === "") {
    // Suffix range: the last N bytes.
    const length = Number(endRaw);
    if (!Number.isFinite(length) || length <= 0) return null;
    return { start: Math.max(0, size - length), end: size - 1 };
  }

  const start = Number(startRaw);
  if (!Number.isFinite(start) || start < 0 || start >= size) return null;
  const end = endRaw === "" ? size - 1 : Math.min(Number(endRaw), size - 1);
  if (!Number.isFinite(end) || end < start) return null;
  return { start, end };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Browsers cannot send custom headers from <video>/<img> tags, so the org
  // is optional here: when present it scopes the lookup (tenancy check),
  // when absent we fall back to the unguessable asset id alone.
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });

  // Generated assets first, then uploads — first hit wins.
  // Some writers persist url as the storage key (writeMediaFile name) rather
  // than the asset id (e.g. `${clip.id}-styled`), so when the asset-id lookup
  // misses, fall back to a filePath scan for that key.
  let mediaAsset = await prisma.mediaAsset.findFirst({
    where: { id, organizationId },
    select: { filePath: true, meta: true },
  });
  if (!mediaAsset?.filePath) {
    mediaAsset = await prisma.mediaAsset.findFirst({
      where: { url: `/api/media/file/${id}`, organizationId },
      select: { filePath: true, meta: true },
    });
  }

  let filePath: string | null = null;
  let contentType: string | null = null;

  if (mediaAsset?.filePath) {
    filePath = mediaAsset.filePath;
    const meta = (mediaAsset.meta ?? {}) as Record<string, unknown>;
    contentType =
      typeof meta.contentType === "string" ? meta.contentType : extensionMime(filePath);
  } else {
    const productImage = await prisma.productImage.findFirst({
      where: organizationId ? { id, organizationId } : { id },
      select: { filePath: true, mimeType: true },
    });
    if (productImage?.filePath) {
      filePath = productImage.filePath;
      contentType = productImage.mimeType;
    }
  }

  if (!filePath) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    const mimeType = mimeTypeFor(filePath, contentType);
    const size = info.size;
    const rangeHeader = req.headers.get("range");
    const range = rangeHeader ? parseByteRange(rangeHeader, size) : null;

    if (range) {
      const { start, end } = range;
      const stream = Readable.toWeb(
        createReadStream(filePath, { start, end }),
      ) as unknown as ReadableStream<Uint8Array>;
      return new NextResponse(stream, {
        status: 206,
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${size}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=3600",
        },
      });
    }

    const stream = Readable.toWeb(
      createReadStream(filePath),
    ) as unknown as ReadableStream<Uint8Array>;

    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }
}
