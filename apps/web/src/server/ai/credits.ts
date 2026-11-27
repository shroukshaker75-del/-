import { refundCreditReservation } from "@ai-marketing-os/db";

import { prisma } from "@ai-marketing-os/db";

import {
  applyRollover,
  creditCostForFeature,
} from "@ai-marketing-os/domain";

import { getPlanContext } from "@/server/ai/billing";


// ─── AI credit wallet ─────────────────────────────────────────────────────────
// Plan limits and AI consumption are separate: the subscription caps what a
// workspace may HAVE (workspaces, brands, social accounts, seats); the wallet
// caps how much AI it may BURN this period.
//
// Flow per generation: cost = internal table (never provider prices) →
// check balance → deduct upfront (reserve) → run → success keeps the spend,
// failure refunds. A provider outage must never charge the customer.
//
// Monthly grants + rollover are lazy: no cron. The first read after a month
// boundary mints the new period (unused capped at 2× allocation, 1 month).

export interface CreditBalance {
  balance: number;
  monthlyAllocation: number;
  usedThisPeriod: number;
  rolloverCredits: number;
  periodStart: Date;
  resetsAt: Date;
}


function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}


function startOfNextMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}


function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
}


/** Monthly allocation for this org from its live plan (FREE when unsubscribed). */
async function monthlyAllocationFor(organizationId: string): Promise<number> {
  try {
    const { entitlements } = await getPlanContext(organizationId);
    const allocation = entitlements.limits.aiCreditsMonthly;
    if (typeof allocation !== "number" || !Number.isFinite(allocation)) return 0;
    // Legacy rows seeded before the credits migration may still carry -1
    // (UNLIMITED generations). Never turn that into a zero budget — treat it
    // as uncapped until `billing:seed` rewrites the row with a real number.
    if (allocation < 0) return 1_000_000_000;
    return Math.floor(allocation);
  } catch (error) {
    console.error("[credits] plan lookup failed — treating allocation as 0:", error);
    return 0;
  }
}


/**
 * Current wallet state, minting the period grant on a month boundary.
 * Never throws: a wallet outage must not take down generation — callers get
 * a zero-balance snapshot and the gate refuses with an honest message.
 */
export async function getCreditBalance(organizationId: string): Promise<CreditBalance> {
  const now = new Date(), periodStart = startOfMonth(now), resetsAt = startOfNextMonth(now);
  try {
    const allocation = await monthlyAllocationFor(organizationId);
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credits:${organizationId}`}))`;
      let wallet = await tx.aiCreditWallet.findUnique({ where: { organizationId } });
      if (!wallet) {
        wallet = await tx.aiCreditWallet.create({ data: { organizationId, balance: allocation, monthlyAllocation: allocation, periodStart } });
        await tx.aiCreditLedger.create({ data: { organizationId, amount: allocation, reason: "monthly_grant" } });
      } else if (wallet.periodStart < periodStart) {
        const rollover = applyRollover(Math.max(0, wallet.balance), allocation);
        wallet = await tx.aiCreditWallet.update({ where: { organizationId }, data: { balance: allocation + rollover, monthlyAllocation: allocation, rolloverCredits: rollover, periodStart } });
        await tx.aiCreditLedger.createMany({ data: [
          ...(rollover > 0 ? [{ organizationId, amount: rollover, reason: "rollover" }] : []),
          { organizationId, amount: allocation, reason: "monthly_grant" },
        ] });
      }
      const spent = await tx.aiCreditLedger.aggregate({ where: { organizationId, createdAt: { gte: wallet.periodStart }, reason: "usage" }, _sum: { amount: true } });
      return { balance: wallet.balance, monthlyAllocation: wallet.monthlyAllocation, usedThisPeriod: Math.abs(Math.min(0, spent._sum.amount ?? 0)), rolloverCredits: wallet.rolloverCredits, periodStart: wallet.periodStart, resetsAt };
    });
  } catch (error) {
    console.error("[credits] wallet unavailable", error);
    return { balance: 0, monthlyAllocation: 0, usedThisPeriod: 0, rolloverCredits: 0, periodStart, resetsAt };
  }
}


/**
 * Reserve credits before running generation. Deducts upfront and returns the
 * ledger id + cost so the caller can refund on failure. Returns null when the
 * balance is insufficient (caller should 402 with the gate reason).
 */
export async function reserveCredits(
  organizationId: string,
  feature: string,
  step?: string | null,
  explicitCost?: number,
): Promise<{ ledgerId: string; cost: number } | null> {
  const cost = explicitCost ?? creditCostForFeature(feature, step);
  if (cost <= 0) return { ledgerId: "", cost: 0 };

  // Ensure the period grant exists before the atomic check.
  await getCreditBalance(organizationId);

  try {
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credits:${organizationId}`}))`;
      const updated = await tx.aiCreditWallet.updateMany({ where: { organizationId, balance: { gte: cost } }, data: { balance: { decrement: cost } } });
      if (!updated.count) return null;
      const entry = await tx.aiCreditLedger.create({ data: { organizationId, amount: -cost, reason: "usage", feature, step: step ?? null }, select: { id: true } });
      return { ledgerId: entry.id, cost };
    });
  } catch (error) { console.error("[credits] reserve failed", error); return null; }
}


/** Generation failed (provider error, validation miss): give the credits back. */
export async function refundCredits(
  organizationId: string,
  reservation: { ledgerId: string; cost: number } | null,
  _feature: string,
): Promise<void> {
  if (!reservation?.ledgerId || reservation.cost <= 0) return;
  try { await refundCreditReservation(organizationId, reservation.ledgerId); }
  catch (error) { console.error("[credits] refund failed", error); }
}


export { monthKey };
