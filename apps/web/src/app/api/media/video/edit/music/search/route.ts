import { MUSIC_MOODS } from "@/features/short-video/contracts/music";
import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { searchLibraryMusic } from "@/features/short-video/server/commons-music";

export const runtime = "nodejs";

// POST /api/media/video/edit/music/search — public music beds for Q6.
// Body: { mood?: calm|happy|upbeat|cinematic|corporate|funny } or { query }.
// Keyless Wikimedia Commons audio with license + attribution flags, so owners
// who have no mp3 of their own can still score their video legally.

const BodySchema = z.object({
  mood: z.enum(["calm", "happy", "upbeat", "cinematic", "corporate", "funny"]).optional(),
  query: z.string().trim().min(2).max(80).optional(),
});

export async function POST(req: NextRequest) {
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
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  const query = parsed.data.query?.trim() || MUSIC_MOODS[parsed.data.mood ?? "upbeat"].query;
  const tracks = await searchLibraryMusic(query);
  return NextResponse.json({ query, tracks }, { status: 200 });
}
