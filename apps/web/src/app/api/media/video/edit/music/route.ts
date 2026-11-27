import { readFormData } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";

export const runtime = "nodejs";

/**
 * POST /api/media/video/edit/music — upload a background music track for the
 * Edit Studio (Q6). Multipart { file: audio/* }, ≤32MB. Stored beside the
 * org's media as `music-<uuid>.<ext>` with NO database row: it is a
 * session-scoped ingredient, referenced by musicId in the edit/run body and
 * resolved server-side back to the org's folder (never a client path).
 *
 * Returns { musicId, filename }.
 */

const MAX_AUDIO_BYTES = 32 * 1024 * 1024;

const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
};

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
  const ext = AUDIO_EXTENSIONS[file.type];
  if (!ext) {
    return NextResponse.json(
      { error: "Invalid file type — upload audio (mp3, wav, m4a…)" },
      { status: 400 },
    );
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: "File too large — maximum music size is 32MB" },
      { status: 400 },
    );
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) {
    return NextResponse.json({ error: "Empty file" }, { status: 400 });
  }

  const musicId = `music-${randomUUID()}`;
  await writeMediaFile(organizationId, musicId, ext, buffer);
  return NextResponse.json({ musicId, filename: file.name }, { status: 201 });
}
