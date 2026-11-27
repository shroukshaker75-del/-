import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/media/video/ai-shorts/:id/download — "Export Burned 9:16 MP4".
//
// Streams the finished reel as an attachment named reels-<id>.mp4. Prefers the
// locally stored file (filePath); falls back to proxying the recorded URL (the
// Pexels-fetch path keeps its own file via shared media storage). This is the
// download the studio's Export button hits, so the filename + content type are
// always correct for the social upload flow.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const reel = await prisma.mediaAsset.findFirst({
    where: { id, organizationId, kind: "VIDEO" },
    select: { filePath: true, url: true },
  });
  if (!reel) {
    return NextResponse.json({ error: "Reel not found" }, { status: 404 });
  }

  const filename = `reels-${id.slice(0, 8)}.mp4`;

  if (reel.filePath && existsSync(reel.filePath)) {
    const info = await stat(reel.filePath).catch(() => null);
    if (!info) {
      return NextResponse.json({ error: "Render file not found on disk" }, { status: 404 });
    }
    const stream = createReadStream(reel.filePath);
    return new NextResponse(stream as unknown as BodyInit, {
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(info.size),
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  }

  if (!reel.url) {
    return NextResponse.json(
      { error: "REEL_NOT_READY", message: "This reel has no render yet — generate it first." },
      { status: 409 },
    );
  }

  const upstream = await fetch(reel.url.startsWith("/") ? `${req.nextUrl.origin}${reel.url}` : reel.url, {
    cache: "no-store",
  }).catch(() => null);
  if (!upstream || !upstream.ok) {
    return NextResponse.json({ error: "Could not fetch the render file" }, { status: 502 });
  }

  return new NextResponse(upstream.body as unknown as BodyInit, {
    headers: {
      "Content-Type": "video/mp4",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}