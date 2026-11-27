import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/media/video/edit/versions?sourceVideoId=… — finished + running
// Edit Studio versions for one source (newest first). Versions are MediaAsset
// rows with meta {source:"edit-studio", editOf:<sourceId>} carrying the ops,
// stats, re-timed transcript and post caption.

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }
  const sourceVideoId = req.nextUrl.searchParams.get("sourceVideoId") ?? "";

  try {
    const assets = await prisma.mediaAsset.findMany({
      where: { organizationId, kind: "VIDEO" },
      orderBy: { createdAt: "desc" },
      take: 100,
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
    const versions = assets
      .filter((a) => {
        const meta = (a.meta ?? {}) as Record<string, unknown>;
        if (meta.source !== "edit-studio") return false;
        if (sourceVideoId && meta.editOf !== sourceVideoId) return false;
        return true;
      })
      .map((a) => {
        const meta = (a.meta ?? {}) as Record<string, unknown>;
        return {
          id: a.id,
          status: a.status,
          url: a.url,
          prompt: a.prompt,
          error: a.error,
          createdAt: a.createdAt,
          ops: Array.isArray(meta.ops) ? meta.ops : [],
          baseAssetId: typeof meta.baseAssetId === "string" ? meta.baseAssetId : null,
          inputDuration: typeof meta.inputDuration === "number" ? meta.inputDuration : null,
          outputDuration: typeof meta.outputDuration === "number" ? meta.outputDuration : null,
          silenceRemovedSeconds:
            typeof meta.silenceRemovedSeconds === "number" ? meta.silenceRemovedSeconds : null,
          silencesCut: typeof meta.silencesCut === "number" ? meta.silencesCut : null,
          captionsBurned: typeof meta.captionsBurned === "number" ? meta.captionsBurned : null,
          captionSource: typeof meta.captionSource === "string" ? meta.captionSource : "none",
          brollsApplied: Array.isArray(meta.brollsApplied) ? meta.brollsApplied : [],
          caption: typeof meta.caption === "string" ? meta.caption : null,
          outputFormat: meta.outputFormat === "youtube" ? "youtube" : "vertical",
          outputWidth: typeof meta.outputWidth === "number" ? meta.outputWidth : null,
          outputHeight: typeof meta.outputHeight === "number" ? meta.outputHeight : null,
          musicApplied: meta.musicApplied === true,
          musicVolume: typeof meta.musicVolume === "number" ? meta.musicVolume : null,
          musicLabel: typeof meta.musicLabel === "string" ? meta.musicLabel : null,
          silenceSource: meta.silenceSource === "speech" ? "speech" : "audio",
          denoiseApplied: meta.denoiseApplied === "light" || meta.denoiseApplied === "medium" ? meta.denoiseApplied : null,
        };
      });
    return NextResponse.json({ versions }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/video/edit/versions] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "EDIT_VERSIONS_FAILED" }, { status: 500 });
  }
}
