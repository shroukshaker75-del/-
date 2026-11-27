import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { generateAssetTags } from "@/features/image-generation/server/tags";

// POST /api/creative-library/tag-batch — Gemini auto-tag up to 20 assets.
// Body: { ids: string[] }. Sequential (one lite call each), returns per-asset
// {tags, fallback} plus a summary. Honest fallbacks per asset when the LLM is
// missing or a single call fails — the batch never 500s over one bad asset.

const BodySchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(20) });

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

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed — provide { ids: string[] } (1-20)" },
      { status: 400 },
    );
  }

  const results: Record<string, { tags: string[]; fallback: boolean; error?: string }> = {};
  for (const id of parsed.data.ids) {
    try {
      const asset = await prisma.mediaAsset.findFirst({
        where: { id, organizationId },
        select: { id: true, kind: true, type: true, prompt: true, filePath: true, meta: true },
      });
      if (!asset) {
        results[id] = { tags: [], fallback: true, error: "ASSET_NOT_FOUND" };
        continue;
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
      results[id] = result;
    } catch {
      results[id] = { tags: [], fallback: true, error: "TAG_FAILED" };
    }
  }

  const tagged = Object.values(results).filter((r) => !r.error).length;
  return NextResponse.json({ results, tagged, total: parsed.data.ids.length }, { status: 200 });
}
