import { readFormData } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/media/upload — upload a product photo (multipart)
// Body: FormData with a "file" field (image/jpeg | png | webp, ≤10MB)
//
// The uploaded photo is the reference for product-photography generation
// (image-to-image). Stored on disk under the org's media folder, never in
// the database, and served via the org-scoped /api/media/file/:id route.
//
// GET /api/media/upload — the org's uploads (newest 20).

export const runtime = "nodejs";

/** Max upload size (10MB, per spec). */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Accepted upload MIME types. */
const UPLOAD_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Extension for an accepted MIME type (jpg is the canonical jpeg ext). */
function extensionForMime(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  return "jpg";
}

/**
 * Lightweight magic-byte check so a client-spoofed Content-Type can't smuggle
 * arbitrary bytes into the reference-image pipeline. JPEG/PNG/WebP each have
 * a distinctive signature at the start of the file.
 */
function matchesMagicBytes(buffer: Buffer, declaredType: string): boolean {
  if (buffer.length < 12) return false;
  const jpeg =
    buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png =
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const webp =
    buffer.slice(0, 4).toString("latin1") === "RIFF" &&
    buffer.slice(8, 12).toString("latin1") === "WEBP";
  switch (declaredType) {
    case "image/jpeg":
      return jpeg;
    case "image/png":
      return png;
    case "image/webp":
      return webp;
    default:
      return false;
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

  if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(file.type)) {
    return NextResponse.json(
      { error: "Invalid file type — upload a JPEG, PNG or WebP image" },
      { status: 400 },
    );
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: "File too large — maximum size is 10MB" },
      { status: 400 },
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!matchesMagicBytes(buffer, file.type)) {
      return NextResponse.json(
        { error: "Invalid file type", message: "The file content does not match its declared image type." },
        { status: 400 },
      );
    }
    const id = crypto.randomUUID();

    const { filePath, url } = await writeMediaFile(
      organizationId,
      id,
      extensionForMime(file.type),
      buffer,
    );

    const row = await prisma.productImage.create({
      data: {
        // Persist the same id that keys the file on disk + the streaming URL,
        // so /api/media/file/:id resolves this row.
        id,
        organizationId,
        businessBrainId: brain.id,
        filename: file.name,
        mimeType: file.type,
        sizeBytes: buffer.length,
        filePath,
        url,
      },
      select: { id: true, url: true, filename: true },
    });

    return NextResponse.json(
      { imageId: row.id, url: row.url, filename: row.filename },
      { status: 200 },
    );
  } catch (error) {
    console.error(
      "[media/upload] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "UPLOAD_FAILED", message: "Could not store the upload" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const images = await prisma.productImage.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        filename: true,
        mimeType: true,
        sizeBytes: true,
        url: true,
        createdAt: true,
      },
    });

    return NextResponse.json({ images }, { status: 200 });
  } catch (error) {
    console.error(
      "[media/upload] list failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "UPLOAD_LIST_FAILED" }, { status: 500 });
  }
}
