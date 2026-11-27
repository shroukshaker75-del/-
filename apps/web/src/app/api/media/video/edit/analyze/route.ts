import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import type { TranscriptSegment } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { detectSilences, keepSegmentsFor, speechPauses } from "@/features/short-video/server/edit-engine";
import { probeVideoFile } from "@/features/short-video/server/video-postprocess";

// POST /api/media/video/edit/analyze — probe an ingested source video and map
// its silences, so the Edit Studio wizard can show real numbers (duration,
// gaps, removable seconds) before the user runs anything.
// Body: { sourceVideoId }. Reads the stored file — no LLM, no queue.

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = (rawBody ?? {}) as { sourceVideoId?: unknown };
  const sourceVideoId = typeof body.sourceVideoId === "string" ? body.sourceVideoId : "";
  if (!sourceVideoId) {
    return NextResponse.json({ error: "sourceVideoId required" }, { status: 400 });
  }

  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const source = await prisma.sourceVideo.findFirst({
    where: { id: sourceVideoId, organizationId },
    select: {
      id: true,
      kind: true,
      filename: true,
      sourceUrl: true,
      storagePath: true,
      durationMs: true,
      status: true,
      error: true,
      transcript: true,
    },
  });
  if (!source) {
    return NextResponse.json({ error: "SOURCE_NOT_FOUND" }, { status: 404 });
  }

  let probed;
  try {
    probed = await probeVideoFile(source.storagePath);
  } catch {
    return NextResponse.json(
      { error: "SOURCE_FILE_MISSING", message: "The stored video file is unreadable." },
      { status: 410 },
    );
  }

  // Gap source: transcript speech-pauses first. Noisy phone footage never
  // drops below the dB threshold, so silencedetect alone reports "0 gaps"
  // across real 12s pauses. Transcript timings say where nobody talks.
  const transcript = Array.isArray(source.transcript)
    ? (source.transcript as TranscriptSegment[])
    : [];
  let silences: { start: number; end: number }[] = [];
  let silenceSource: "speech" | "audio" = "audio";
  if (transcript.length > 0) {
    silences = speechPauses(transcript, 0.8, probed.durationSeconds);
    silenceSource = "speech";
  } else if (probed.hasAudio) {
    try {
      silences = (await detectSilences(source.storagePath)).silences;
    } catch {
      silences = [];
    }
  }
  const keep = keepSegmentsFor(probed.durationSeconds, silences);
  const removable = Math.max(
    0,
    probed.durationSeconds - keep.reduce((sum, s) => sum + (s.end - s.start), 0),
  );

  return NextResponse.json(
    {
      sourceVideoId: source.id,
      status: source.status,
      durationSeconds: probed.durationSeconds,
      width: probed.width,
      height: probed.height,
      hasAudio: probed.hasAudio,
      silences: silences.slice(0, 200),
      silenceCount: silences.length,
      silenceSource,
      removableSeconds: removable,
      hasTranscript: transcript.length > 0,
      transcriptSegments: transcript.length,
      transcribed: source.status === "COMPLETED" && transcript.length > 0,
    },
    { status: 200 },
  );
}
