import { NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";
import { describeError, toErrorBody } from "@/shared/errors/guidance";

/**
 * Find the BusinessBrain for an organization. Returns null if none exists.
 * Used by all business-brain API routes to scope new entities to the brain.
 *
 * Validates organizationId at runtime: Prisma reports a missing/invalid id
 * as a cryptic "Invalid `prisma.businessBrain.findFirst()` invocation",
 * so fail fast with a clear error instead (callers turn this into a
 * structured JSON API error).
 */
export async function getBusinessBrain(organizationId: string) {
  if (typeof organizationId !== "string" || organizationId.trim().length === 0) {
    throw new Error(
      `getBusinessBrain requires a non-empty organizationId string (received: ${String(organizationId).slice(0, 80)})`,
    );
  }
  return prisma.businessBrain.findFirst({
    where: { organizationId },
  });
}

/**
 * The one response every route should give when the workspace has no Business
 * Brain. Previously each of ~68 routes invented its own wording — including
 * putting a full English sentence in the `error` field, which left the UI with
 * no machine code to look up and therefore no guidance to show.
 *
 * Emits the shared contract: code `BRAIN_MISSING`, a human message, guidance
 * and a deep link to onboarding.
 */
export function brainMissingResponse(status = 404): NextResponse {
  return NextResponse.json(
    toErrorBody(
      describeError(
        "BRAIN_MISSING",
        "This workspace has no Business Brain yet, so there is nothing to derive results from.",
        { status },
      ),
    ),
    { status },
  );
}

/**
 * `BusinessBrain.productsServices` (a JSON array of strings) and the
 * `Product`/`Service` tables were two disconnected stores. The bridging logic
 * now lives in `./brain-products`, which is free of Next.js imports so the
 * backfill script can reuse it outside a request context.
 */
export {
  normalizeProductName,
  extractBrainProductNames,
  missingBrainProductNames,
  clampProductName,
  MAX_PRODUCT_NAME,
} from "@/features/business-brain/contracts/products";

