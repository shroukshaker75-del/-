import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { WorkflowDraftSchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { fullValidate } from "@/features/automations/server/workflows";

// POST /api/workflows/validate-draft — full static + live validation of an
// unsaved builder draft. Nothing is persisted.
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
    return NextResponse.json(
      {
        ok: false,
        blockers: parsed.error.issues.map((i) => ({
          key: "schema",
          label: "Definition",
          ok: false,
          detail: `${i.path.join(".")}: ${i.message}`,
        })),
        warnings: [],
        estimatedCredits: 0,
      },
      { status: 200 },
    );
  }
  const full = await fullValidate(organizationId, parsed.data);
  return NextResponse.json({ ...full }, { status: 200 });
}
