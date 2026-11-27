import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { WorkflowDraftSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { definitionOf, fullValidate, loadWorkflow, simulateDraft } from "@/features/automations/server/workflows";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";

// POST /api/workflows/[id]/dry-run — simulated execution, zero side effects.
// Resolves every step in order: config shapes, capability availability,
// from:-references to prior step outputs, conditions, and approval gates.
// Clearly labeled simulated: nothing is generated, posted, spent, or enqueued.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await checkRateLimit("MUTATE", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  let rawBody: unknown = {};
  try {
    rawBody = await readJson(req);
  } catch {
    // Empty body → dry-run the saved definition.
  }
  let draft: unknown;
  const maybeDraft = (rawBody as { draft?: unknown }).draft;
  if (maybeDraft !== undefined) {
    const parsed = WorkflowDraftSchema.safeParse(maybeDraft);
    if (!parsed.success) {
      return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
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
  return NextResponse.json(
    {
      simulated: true,
      validation: full,
      steps: simulateDraft(draft as Parameters<typeof simulateDraft>[0]),
      note: "Simulated test — nothing was generated, posted, spent, or enqueued.",
    },
    { status: 200 },
  );
}
