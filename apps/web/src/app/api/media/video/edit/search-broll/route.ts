import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { pexelsConfigured } from "@/features/short-video/server/pexels-shorts";
import { searchBroll } from "@/features/short-video/server/edit-engine";

// POST /api/media/video/edit/search-broll — Pexels candidate scenes for a
// B-roll insert. Body: { query, orientation? (landscape|portrait) }.
// Returns candidates with preview stills; the UI lets the user pick one (or
// more) and passes the downloadUrl into the edit run.

export const runtime = "nodejs";

const BodySchema = z.object({
  query: z.string().trim().min(2).max(80),
  orientation: z.enum(["landscape", "portrait"]).default("landscape"),
});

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
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  if (!pexelsConfigured()) {
    return NextResponse.json(
      {
        error: "PEXELS_NOT_CONFIGURED",
        message: "Set PEXELS_API_KEY (free at pexels.com/api) to fetch stock B-roll.",
      },
      { status: 503 },
    );
  }

  try {
    const candidates = await searchBroll(parsed.data.query, parsed.data.orientation);
    return NextResponse.json({ query: parsed.data.query, candidates }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/PEXELS_KEY_INVALID/.test(message)) {
      return NextResponse.json(
        { error: "PEXELS_KEY_INVALID", message: "The Pexels key was rejected — check PEXELS_API_KEY." },
        { status: 502 },
      );
    }
    return NextResponse.json(
      { error: "BROLL_SEARCH_FAILED", message: message.slice(0, 300) },
      { status: 502 },
    );
  }
}
