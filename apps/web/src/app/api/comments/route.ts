import { readJson } from "@/server/http/body";
import { getCurrentUser } from "@/server/auth/session";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { createComment, listCommentsForEntity } from "@/features/approvals/server/service";

const CreateSchema = z.object({
  organizationId: z.string().optional(),
  authorId: z.string().optional(),
  entityType: z.string().min(1),
  entityId: z.string().min(1),
  body: z.string().min(1),
  parentId: z.string().optional(),
});

export async function GET(req: NextRequest) {
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const url = new URL(req.url);
  const entityType = url.searchParams.get("entityType");
  const entityId = url.searchParams.get("entityId");
  if (!entityType || !entityId) {
    return NextResponse.json({ error: "entityType and entityId are required" }, { status: 400 });
  }
  const comments = await listCommentsForEntity(organizationId, entityType, entityId);
  return NextResponse.json({ comments });
}

export async function POST(req: NextRequest) {
  const human = await getCurrentUser();
  if (!human) return NextResponse.json({ error: "AUTH_REQUIRED" }, { status: 401 });
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = CreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;
  try {
    const comment = await createComment({
      organizationId,
      authorId: human.id,
      entityType: d.entityType,
      entityId: d.entityId,
      body: d.body,
      parentId: d.parentId,
    });
    return NextResponse.json({ comment }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create comment" },
      { status: 500 },
    );
  }
}