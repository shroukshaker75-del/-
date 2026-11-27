import { readFormData } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { writeMediaFile } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/settings/brand-assets — workspace logo / favicon upload.
// Body: multipart FormData with `slot` ("brandMark" | "favicon") + `file`.
//
// Unlike product photos this needs no Business Brain: the file lands on disk
// under the org's media folder (stable per-slot id, so re-upload overwrites)
// and the serving URL is persisted into the workspace preferences, which the
// settings page reads back as a preview. Served by the GET below — NOT by
// /api/media/file/:id, which only resolves MediaAsset/ProductImage rows.
// GET /api/settings/brand-assets?slot=… — stream the stored file (org-scoped).

export const runtime = "nodejs";

/** Max upload size (5MB — matches the settings UI copy). */
const MAX_BYTES = 5 * 1024 * 1024;

const SLOTS = ["brandMark", "favicon"] as const;
type Slot = (typeof SLOTS)[number];

const SLOT_MIME_TYPES: Record<Slot, readonly string[]> = {
  brandMark: ["image/png", "image/jpeg", "image/webp"],
  // Browsers accept PNG favicons; ICO kept for the classic 32×32 file.
  favicon: ["image/png", "image/jpeg", "image/webp", "image/x-icon", "image/vnd.microsoft.icon"],
};

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
};

/** Slot ids on disk. Stable per org so a re-upload replaces the previous file. */
function storageId(slot: Slot): string {
  return slot === "brandMark" ? "brand-mark" : "favicon";
}

function preferenceKey(slot: Slot): string {
  return slot === "brandMark" ? "brandMarkUrl" : "faviconUrl";
}

/** Magic-byte check so a spoofed Content-Type can't smuggle bytes into storage. */
function matchesMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png =
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const webp =
    buffer.slice(0, 4).toString("latin1") === "RIFF" &&
    buffer.slice(8, 12).toString("latin1") === "WEBP";
  const ico =
    buffer[0] === 0x00 && buffer[1] === 0x00 && (buffer[2] === 0x01 || buffer[2] === 0x02) && buffer[3] === 0x00;
  switch (mimeType) {
    case "image/jpeg":
      return jpeg;
    case "image/png":
      return png;
    case "image/webp":
      return webp;
    case "image/x-icon":
    case "image/vnd.microsoft.icon":
      return ico;
    default:
      return false;
  }
}

function serveUrl(slot: Slot): string {
  return `/api/settings/brand-assets?slot=${slot}`;
}

/** Validates an explicit `?org=` id (headerless <img> loads). Null when unknown. */
async function resolveOrgParam(orgId: string): Promise<string | null> {
  try {
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { id: true } });
    return org?.id ?? null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await readFormData(req);
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data body" }, { status: 400 });
  }

  const slot = String(form.get("slot") ?? "");
  if (!(SLOTS as readonly string[]).includes(slot)) {
    return NextResponse.json(
      { error: 'slot must be "brandMark" or "favicon"' },
      { status: 400 },
    );
  }
  const typedSlot = slot as Slot;

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  if (!SLOT_MIME_TYPES[typedSlot].includes(file.type)) {
    return NextResponse.json(
      {
        error: "Invalid file type",
        message:
          typedSlot === "brandMark"
            ? "Upload a PNG, JPEG or WebP image."
            : "Upload a PNG, JPEG, WebP or ICO image.",
      },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File too large — maximum size is 5MB" }, { status: 400 });
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!matchesMagicBytes(buffer, file.type)) {
      return NextResponse.json(
        { error: "Invalid file type", message: "The file content does not match its declared image type." },
        { status: 400 },
      );
    }

    await writeMediaFile(organizationId, storageId(typedSlot), EXTENSIONS[file.type], buffer);

    // Persist the serving URL into preferences (merged, never wiped).
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) return NextResponse.json({ error: "ORG_NOT_FOUND" }, { status: 404 });
    const prev =
      org.settings && typeof org.settings === "object" && !Array.isArray(org.settings)
        ? (org.settings as Record<string, unknown>)
        : {};
    await prisma.organization.update({
      where: { id: organizationId },
      data: {
        settings: { ...prev, [preferenceKey(typedSlot)]: serveUrl(typedSlot) } as unknown as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({ slot: typedSlot, url: serveUrl(typedSlot) }, { status: 200 });
  } catch (error) {
    console.error(
      "[settings/brand-assets] upload failed:",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json({ error: "UPLOAD_FAILED", message: "Could not store the upload" }, { status: 500 });
  }
}

const SERVE_EXTENSIONS = ["png", "jpg", "webp", "ico"];

const SERVE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  ico: "image/x-icon",
};

export async function GET(req: NextRequest) {
  // Browsers load <img> tags with a plain GET and cannot attach the
  // x-organization-id header, so `?org=<id>` is accepted as a fallback (the
  // same capability-URL trade-off as /api/media/file/:id — and a brand mark
  // is public-by-nature: it appears on social posts and client portals).
  const headerOrg = await resolveOrganizationId(req);
  const params = req.nextUrl.searchParams;
  const paramOrg = params.get("org") ?? "";
  const organizationId = headerOrg ?? (paramOrg ? await resolveOrgParam(paramOrg) : null);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }

  const slot = req.nextUrl.searchParams.get("slot") ?? "";
  if (!(SLOTS as readonly string[]).includes(slot)) {
    return NextResponse.json({ error: "Unknown asset slot" }, { status: 404 });
  }

  // Probe the stable per-slot id across extensions: a re-upload in a new
  // format orphans the old file, and the orphan must never win over the
  // current one — newest mtime wins.
  const { resolveMediaFilePath } = await import("@ai-marketing-os/domain");
  const { stat } = await import("node:fs/promises");
  const { createReadStream } = await import("node:fs");
  const { Readable } = await import("node:stream");

  let best: { path: string; ext: string; mtime: number } | null = null;
  for (const ext of SERVE_EXTENSIONS) {
    const filePath = resolveMediaFilePath(organizationId, storageId(slot as Slot), ext);
    try {
      const info = await stat(filePath);
      if (info.isFile() && (!best || info.mtimeMs > best.mtime)) {
        best = { path: filePath, ext, mtime: info.mtimeMs };
      }
    } catch {
      // Missing extension — try the next.
    }
  }
  if (!best) return NextResponse.json({ error: "No asset uploaded for this slot yet" }, { status: 404 });

  const stream = Readable.toWeb(createReadStream(best.path)) as unknown as ReadableStream<Uint8Array>;
  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": SERVE_MIME[best.ext],
      "Cache-Control": "private, max-age=3600",
    },
  });
}
