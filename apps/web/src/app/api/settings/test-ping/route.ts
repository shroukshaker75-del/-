import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";

// POST /api/settings/test-ping — the Alert Dispatch Matrix "Send Test Ping".
// Creates a real info Alert on the org (visible on /alerts), proving the
// dispatch path works end to end. No external Slack exists in this build, so
// the relay target is the in-app alerts channel — the UI says so honestly.

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  try {
    const alert = await prisma.alert.create({
      data: {
        organizationId,
        title: "Test ping from Settings",
        detail: "Alert dispatch matrix is wired — this ping landed in the in-app channel.",
        severity: "info",
        href: "/alerts",
      },
      select: { id: true, title: true, createdAt: true },
    });
    return NextResponse.json({ alert }, { status: 201 });
  } catch (error) {
    console.error("[settings/test-ping] failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "TEST_PING_FAILED" }, { status: 500 });
  }
}
