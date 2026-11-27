import { NextResponse } from "next/server";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { ContentPillarSchema } from "@ai-marketing-os/domain";
import { z } from "zod";

// ─── Shared content evidence gather (Features 12 + 13) ──────────────────────
// Both content routes (single asset + factory) validate the same prerequisite
// stack before generating: an APPROVED strategy with readable pillars, plus
// the warn-but-proceed layers (personas, brand book, history, products). This
// helper owns that gather once; the routes keep their gateway wiring,
// schemaContext and persistence.

/** The strategy rows the copy is validated against (defensively parsed). */
interface StrategyRow {
  id: string;
  objective: Prisma.JsonValue | null;
  channels: Prisma.JsonValue | null;
  contentPillars: Prisma.JsonValue | null;
  campaigns: Prisma.JsonValue | null;
}

type PersonaRow = Prisma.CustomerPersonaGetPayload<{
  select: {
    id: true;
    name: true;
    ageRange: true;
    pains: true;
    goals: true;
    objections: true;
    platforms: true;
    buyingBehavior: true;
  };
}>;

type BrandBookRow = Prisma.BrandBookGetPayload<{
  select: {
    id: true;
    voice: true;
    tone: true;
    dos: true;
    donts: true;
    // Visual fields feed the media prompt builders (image/video studios).
    visualDirection: true;
    photographyStyle: true;
    graphicStyle: true;
    imagery: true;
  };
}>;

type HistoryRow = Prisma.MarketingHistoryGetPayload<{
  select: { id: true; type: true; title: true; metrics: true };
}>;

type ProductRow = Prisma.ProductGetPayload<{
  select: { name: true; description: true };
}>;

/** Everything the two content routes need from the prerequisite gather. */
export interface ContentEvidenceResult {
  strategy: StrategyRow;
  pillarNames: string[];
  personas: PersonaRow[];
  brandBook: BrandBookRow | null;
  history: HistoryRow[];
  products: ProductRow[];
  warnings: string[];
}

/**
 * Gathers the shared evidence stack for content generation. Discriminated
 * result: `ok: true` carries the layers, `ok: false` carries the ready-to-
 * return error response (409 no approved strategy, 502 unreadable pillars).
 */
export async function gatherContentEvidence(
  organizationId: string,
  { failureCode }: { failureCode: string },
): Promise<
  | { ok: true; data: ContentEvidenceResult }
  | { ok: false; response: NextResponse }
> {
  // ─── HARD GATE: the copy maps onto an approved strategy's pillars ──────────
  const strategy = await prisma.marketingStrategy.findFirst({
    where: { organizationId, status: "APPROVED" },
    orderBy: { approvedAt: "desc" },
    select: {
      id: true,
      objective: true,
      channels: true,
      contentPillars: true,
      campaigns: true,
    },
  });

  if (!strategy) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "STRATEGY_REQUIRED",
          message:
            "Generate and approve a marketing strategy first — content maps onto its pillars and voice.",
        },
        { status: 409 },
      ),
    };
  }

  // Strategy pillars were validated on strategy generation; parse defensively
  // so a corrupt row fails loudly instead of inventing pillars.
  const pillarsParsed = z
    .array(ContentPillarSchema)
    .min(2)
    .max(5)
    .safeParse(strategy.contentPillars);
  if (!pillarsParsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: failureCode,
          message: "Approved strategy has unreadable pillars — regenerate the strategy.",
        },
        { status: 502 },
      ),
    };
  }
  const pillarNames = pillarsParsed.data.map((p) => p.pillar);

  // ─── Gather the remaining evidence layers (tenant-scoped) ──────────────────
  const [personas, brandBook, history, products] = await Promise.all([
    prisma.customerPersona.findMany({
      where: { organizationId, status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, name: true, ageRange: true, pains: true, goals: true, objections: true, platforms: true, buyingBehavior: true },
    }),
    prisma.brandBook.findFirst({
      where: { organizationId, status: "APPROVED" },
      orderBy: { approvedAt: "desc" },
      select: {
        id: true,
        voice: true,
        tone: true,
        dos: true,
        donts: true,
        visualDirection: true,
        photographyStyle: true,
        graphicStyle: true,
        imagery: true,
      },
    }),
    prisma.marketingHistory.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, type: true, title: true, metrics: true },
    }),
    prisma.product.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { name: true, description: true },
    }),
  ]);

  // ─── Warn-but-proceed prerequisites (softer gaps than the strategy gate) ──
  const warnings: string[] = [];
  if (!brandBook) {
    warnings.push("No approved brand book yet — the copy's voice defaults to the strategy's positioning language. Approve a brand book for a consistent voice.");
  }
  if (personas.length === 0) {
    warnings.push("No personas generated yet — angles rely on strategy evidence only. Generate personas for sharper targeting.");
  }
  if (history.length === 0) {
    warnings.push("No marketing history recorded yet — hooks rely on strategy and persona evidence rather than your own past performance.");
  }
  if (products.length === 0) {
    warnings.push("No products recorded yet — copy leans on the brief and strategy rather than concrete product facts. Add products for sharper specifics.");
  }

  return {
    ok: true,
    data: { strategy, pillarNames, personas, brandBook, history, products, warnings },
  };
}
