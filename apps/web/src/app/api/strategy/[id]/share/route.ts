import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { resolveCallerRole } from "@/features/strategy/server/plan-workflow";

const ShareCreateSchema = z.object({
  scope: z.enum(["FULL_PLAN", "SUMMARY_ONLY", "CUSTOM"]).optional(),
  includedSections: z.array(z.string().max(40)).max(12).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
  maxViews: z.number().int().min(1).max(10000).optional(),
  password: z.string().min(4).max(128).optional(),
});

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

// POST /api/strategy/:id/share — mint a scoped read-only public link.
// Raw token is returned ONCE; only the hash is stored.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const role = await resolveCallerRole(req, organizationId);
  if (!["OWNER", "ADMIN"].includes(role)) {
    return NextResponse.json({ error: "insufficient_role", required: ["OWNER", "ADMIN"] }, { status: 403 });
  }
  const strategy = await prisma.marketingStrategy.findFirst({ where: { id, organizationId }, select: { id: true } });
  if (!strategy) {
    return NextResponse.json({ error: "Strategy not found" }, { status: 404 });
  }

  let body: unknown = {};
  try {
    body = await readJson(req);
  } catch {
    body = {};
  }
  const parsed = ShareCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;

  const rawToken = randomBytes(32).toString("base64url");
  const share = await prisma.shareToken.create({
    data: {
      organizationId,
      tokenHash: hashToken(rawToken),
      strategyId: id,
      scope: d.scope ?? "FULL_PLAN",
      includedSections: d.includedSections ?? [],
      expiresAt: d.expiresInDays ? new Date(Date.now() + d.expiresInDays * 86400000) : null,
      maxViews: d.maxViews ?? null,
      requirePassword: Boolean(d.password),
      passwordHash: d.password ? hashToken(`pw:${d.password}`) : null,
    },
    select: { id: true, expiresAt: true },
  });

  const base = process.env.PUBLIC_URL ?? "";
  return NextResponse.json(
    { id: share.id, url: `${base}/s/${rawToken}`, expiresAt: share.expiresAt, warning: "Token shown once — store it now." },
    { status: 201 },
  );
}

// GET /api/strategy/:id/share — list active share links + view counts.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const tokens = await prisma.shareToken.findMany({
    where: { organizationId, strategyId: id, revokedAt: null },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, scope: true, expiresAt: true, maxViews: true, viewCount: true, requirePassword: true, createdAt: true },
  });
  return NextResponse.json({ tokens }, { status: 200 });
}
