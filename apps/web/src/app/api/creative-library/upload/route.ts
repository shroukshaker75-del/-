import { readFormData } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/creative-library/upload — vector brand-asset upload (multipart).
// Accepts .svg (sanitized) and .eps files, ≤25MB. Stored on disk via the
// shared media storage and registered as a COMPLETED MediaAsset
// (kind IMAGE, type VECTOR_SVG / VECTOR_EPS) so the library lists it with
// zero schema changes. Raster uploads already live at /api/media/upload.

export const runtime = "nodejs";

const MAX_VECTOR_BYTES = 25 * 1024 * 1024;

const SVG_MIME_TYPES = ["image/svg+xml", "image/svg", "text/xml", "application/xml"];
const EPS_MIME_TYPES = ["application/postscript", "application/eps", "image/x-eps"];

/** Strips executable content from an SVG (scripts, event handlers, js: URLs,
 *  external entities). Regex-based and conservative: anything suspicious is
 *  removed, never executed. */
function sanitizeSvg(text: string): string {
  let out = text;
  out = out.replace(/<\?[\s\S]*?\?>/g, "");
  out = out.replace(/<!DOCTYPE[\s\S]*?>/gi, "");
  out = out.replace(/<script[\s\S]*?<\/script\s*>/gi, "");
  out = out.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(/(href|xlink:href)\s*=\s*("|')\s*javascript:[^"']*("|')/gi, '$1="#"');
  out = out.replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, "");
  return out;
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
  if (file.size > MAX_VECTOR_BYTES) {
    return NextResponse.json(
      { error: "File too large — maximum vector size is 25MB" },
      { status: 400 },
    );
  }

  const name = file.name || "vector";
  const lower = name.toLowerCase();
  const declared = file.type.toLowerCase();
  const isSvg = lower.endsWith(".svg") || SVG_MIME_TYPES.includes(declared);
  const isEps = lower.endsWith(".eps") || EPS_MIME_TYPES.includes(declared);
  if (!isSvg && !isEps) {
    return NextResponse.json(
      { error: "Invalid file type — upload an .svg or .eps vector (raster photos live at /api/media/upload)" },
      { status: 400 },
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length === 0) {
      return NextResponse.json({ error: "Empty file" }, { status: 400 });
    }

    let bytes = buffer;
    let ext = "eps";
    let contentType = "application/postscript";
    let assetType = "VECTOR_EPS";

    if (isSvg) {
      const text = buffer.toString("utf-8");
      if (!text.slice(0, 2000).toLowerCase().includes("<svg")) {
        return NextResponse.json({ error: "Not a valid SVG file" }, { status: 400 });
      }
      bytes = Buffer.from(sanitizeSvg(text), "utf-8");
      ext = "svg";
      contentType = "image/svg+xml";
      assetType = "VECTOR_SVG";
    } else {
      const head = buffer.subarray(0, 64).toString("latin1");
      // EPS files start with %!PS-Adobe, or the DOS binary header (C5D0D3C6).
      const isEpsMagic =
        head.startsWith("%!PS") || (buffer.length >= 4 && buffer[0] === 0xc5 && buffer[1] === 0xd0);
      if (!isEpsMagic) {
        return NextResponse.json({ error: "Not a valid EPS file" }, { status: 400 });
      }
    }

    const id = crypto.randomUUID();
    const { filePath, url } = await writeMediaFile(organizationId, id, ext, bytes);

    const asset = await prisma.mediaAsset.create({
      data: {
        id,
        organizationId,
        businessBrainId: brain.id,
        kind: "IMAGE",
        type: assetType,
        status: "COMPLETED",
        prompt: name,
        url,
        filePath,
        meta: {
          contentType,
          originalName: name,
          sizeBytes: bytes.length,
          vector: true,
        },
      },
      select: { id: true },
    });

    return NextResponse.json({ assetId: asset.id, url, type: assetType }, { status: 201 });
  } catch (error) {
    console.error(
      "[creative-library/upload] failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "VECTOR_UPLOAD_FAILED" }, { status: 500 });
  }
}
