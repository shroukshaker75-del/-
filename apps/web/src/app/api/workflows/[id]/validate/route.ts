import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { WorkflowDraftSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { definitionOf, fullValidate, loadWorkflow } from "@/features/automations/server/workflows";

// POST /api/workflows/[id]/validate — full static + live validation.
// Body may carry an unsaved { draft } to validate work-in-progress.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  let rawBody: unknown = {};
  try {
    rawBody = await readJson(req);
  } catch {
    // Empty body → validate the saved definition.
  }
  let draft: unknown;
  const maybeDraft = (rawBody as { draft?: unknown }).draft;
  if (maybeDraft !== undefined) {
    const parsed = WorkflowDraftSchema.safeParse(maybeDraft);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, blockers: parsed.error.issues.map((i) => ({ key: "schema", label: "Definition", ok: false, detail: `${i.path.join(".")}: ${i.message}` })), warnings: [], estimatedCredits: 0 },
        { status: 200 },
      );
    }
    draft = parsed.data;
  } else {
    const existing = await loadWorkflow(organizationId, id);
    if (!existing) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }
    draft = definitionOf(existing as never);
  }
  const full = await fullValidate(organizationId, draft);
  return NextResponse.json({ ...full }, { status: 200 });
}
