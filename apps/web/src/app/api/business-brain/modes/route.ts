import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { z } from "zod";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";

// GET /api/business-brain/modes — per-section work mode map
// PATCH /api/business-brain/modes — { section, mode: "ai" | "manual" }
// Sections: products, services, audiences, brand, competitors, history, knowledge.
// "ai" = the AI drafts/handles it on the user's behalf; "manual" = user adds it.

// Route files may only export HTTP handlers (Next 15 constraint), so the
// section list stays module-local.
const BRAIN_SECTIONS = [
  "products",
  "services",
  "audiences",
  "brand",
  "competitors",
  "history",
  "knowledge",
] as const;

const ModePatchSchema = z.object({
  section: z.enum(BRAIN_SECTIONS),
  mode: z.enum(["ai", "manual"]),
});

function modeMapOf(brain: { aiAssist: unknown }): Record<string, "ai" | "manual"> {
  const raw = (brain.aiAssist ?? {}) as Record<string, unknown>;
  const map: Record<string, "ai" | "manual"> = {};
  for (const s of BRAIN_SECTIONS) {
    map[s] = raw[s] === "ai" ? "ai" : "manual";
  }
  return map;
}

export async function GET(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  return NextResponse.json({ modes: modeMapOf(brain), sections: BRAIN_SECTIONS }, { status: 200 });
}

export async function PATCH(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = ModePatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.flatten() }, { status: 400 });
  }
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 403 });
  }
  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();
  const next = { ...modeMapOf(brain), [parsed.data.section]: parsed.data.mode };
  await prisma.businessBrain.update({
    where: { id: brain.id },
    data: { aiAssist: next as unknown as Prisma.InputJsonValue },
  });
  return NextResponse.json({ modes: next }, { status: 200 });
}
