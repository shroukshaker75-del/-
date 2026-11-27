import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { generateAssetTags } from "@/features/image-generation/server/tags";

// POST /api/creative-library/:id/tag — Gemini auto-tag one asset.
// Grounded on prompt + type + filename (+ SVG text for vectors). Persists to
// MediaAsset.meta.tags. Returns {tags, fallback} — fallback:true with a
// deterministic keyword set when GEMINI_API_KEY is missing (200, honest).

async function svgTextSnippet(filePath: string | null): Promise<string | null> {
  if (!filePath || !filePath.toLowerCase().endsWith(".svg")) return null;
  try {
    const text = await readFile(filePath, "utf-8");
    const chunks: string[] = [];
    for (const match of text.matchAll(/<(title|desc|text)[^>]*>([^<]{2,200})<\/(title|desc|text)>/gi)) {
      chunks.push(match[2].trim());
      if (chunks.join(" ").length > 800) break;
    }
    const joined = chunks.join(" ").trim();
    return joined || null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const asset = await prisma.mediaAsset.findFirst({
      where: { id, organizationId },
      select: { id: true, kind: true, type: true, prompt: true, filePath: true, meta: true },
    });
    if (!asset) {
      return NextResponse.json({ error: "ASSET_NOT_FOUND" }, { status: 404 });
    }

    const meta = (asset.meta ?? {}) as Record<string, unknown>;
    const result = await generateAssetTags(organizationId, {
      prompt: asset.prompt,
      type: asset.type,
      kind: asset.kind,
      originalName: typeof meta["originalName"] === "string" ? meta["originalName"] : null,
      svgText: await svgTextSnippet(asset.filePath),
    });

    await prisma.mediaAsset.update({
      where: { id: asset.id },
      data: {
        meta: {
          ...meta,
          tags: result.tags,
          tagFallback: result.fallback,
          taggedAt: new Date().toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error(
      "[creative-library/tag] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "TAG_FAILED" }, { status: 500 });
  }
}
