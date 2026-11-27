import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrganizationId } from "@/server/tenancy/org";
import {
  getBusinessBrain,
  brainMissingResponse,
  normalizeProductName,
  clampProductName,
} from "@/features/business-brain/server/brain";

// POST /api/business-brain/products/import — turn onboarding names into catalog
// rows. The manual counterpart to the automatic promotion in /api/onboarding,
// and the recovery path when that promotion failed or the brain predates it.
//
// Separate route rather than a mode on the existing POST: that one is typed by
// ProductInputSchema, and overloading it with `{ names: [...] }` would make two
// unrelated payloads share one contract.

const ImportSchema = z.object({
  names: z.array(z.string().min(1).max(300)).min(1).max(50),
});

export async function POST(req: NextRequest) {
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ImportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  try {
    // Case/whitespace-insensitive de-dupe against what is already stored, so a
    // double-click on Import cannot create two identical products.
    const existing = await prisma.product.findMany({
      where: { organizationId },
      select: { name: true },
    });
    const taken = new Set(existing.map((p) => normalizeProductName(p.name)));

    const names: string[] = [];
    for (const raw of parsed.data.names) {
      const name = clampProductName(raw);
      const key = normalizeProductName(name);
      if (key.length === 0 || taken.has(key)) continue;
      taken.add(key);
      names.push(name);
    }

    if (names.length > 0) {
      await prisma.product.createMany({
        data: names.map((name) => ({
          organizationId,
          businessBrainId: brain.id,
          name,
        })),
      });
    }

    return NextResponse.json(
      { created: names.length, skipped: parsed.data.names.length - names.length },
      { status: 201 },
    );
  } catch (error) {
    console.error("Import products error:", error);
    return NextResponse.json(
      { error: "An error occurred while importing the products" },
      { status: 500 },
    );
  }
}
