import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

// GET /api/media/video/edit/preview?sourceVideoId=… — stream the raw source
// file so the wizard's review player can seek through it. Same capability-URL
// trade-off as /api/media/file/:id: <video> tags cannot send the org header,
// so the unguessable source id is the capability (optionally org-scoped when
// the header is present). Range requests supported for seeking.

export const runtime = "nodejs";

function parseByteRange(header: string, size: number): { start: number; end: number } | null {
  if (size === 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, startRaw, endRaw] = match;
  if (startRaw === "" && endRaw === "") return null;
  if (startRaw === "") {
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

function mimeFor(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "webm") return "video/webm";
  if (ext === "mov") return "video/quicktime";
  if (ext === "mkv") return "video/x-matroska";
  return "video/mp4";
}

export async function GET(req: NextRequest) {
  const sourceVideoId = req.nextUrl.searchParams.get("sourceVideoId") ?? "";
  if (!sourceVideoId) {
    return NextResponse.json({ error: "sourceVideoId required" }, { status: 400 });
  }
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });

  const source = await prisma.sourceVideo.findFirst({
    where: { id: sourceVideoId, organizationId },
    select: { storagePath: true },
  });
  if (!source?.storagePath) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  try {
    const info = await stat(source.storagePath);
    if (!info.isFile()) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }
    const mimeType = mimeFor(source.storagePath);
    const size = info.size;
    const rangeHeader = req.headers.get("range");
    const range = rangeHeader ? parseByteRange(rangeHeader, size) : null;
    if (range) {
      const { start, end } = range;
      const stream = Readable.toWeb(
        createReadStream(source.storagePath, { start, end }),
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
      createReadStream(source.storagePath),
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
