import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { WorkflowDraftSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { fullValidate, simulateDraft } from "@/features/automations/server/workflows";

// POST /api/workflows/dry-run-draft — simulated execution of an unsaved
// builder draft. Zero side effects; labeled simulated in the response.

export async function POST(req: NextRequest) {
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
  const draft = (rawBody as { draft?: unknown }).draft ?? rawBody;
  const parsed = WorkflowDraftSchema.safeParse(draft);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const full = await fullValidate(organizationId, parsed.data);
  return NextResponse.json(
    {
      simulated: true,
      validation: full,
      steps: simulateDraft(parsed.data),
      note: "Simulated test — nothing was generated, posted, spent, or enqueued.",
    },
    { status: 200 },
  );
}
