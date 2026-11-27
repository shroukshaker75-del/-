import { prisma } from "@ai-marketing-os/db";
import {
  applyRollover,
  creditCostForFeature,
  topupPackById,
} from "@ai-marketing-os/domain";
import { getPlanContext } from "@/lib/billing";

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

export interface CreditGate {
  allowed: boolean;
  cost: number;
  balance: number;
  reason?: string;
  upgradeTo?: string;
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
  const now = new Date();
  const periodStart = startOfMonth(now);
  const resetsAt = startOfNextMonth(now);

  try {
    const allocation = await monthlyAllocationFor(organizationId);
    let wallet = await prisma.aiCreditWallet.findUnique({ where: { organizationId } });

    if (!wallet) {
      wallet = await prisma.aiCreditWallet.create({
        data: { organizationId, balance: allocation, monthlyAllocation: allocation, periodStart },
      });
      await prisma.aiCreditLedger
        .create({ data: { organizationId, amount: allocation, reason: "monthly_grant" } })
        .catch(() => {});
      return { balance: wallet.balance, monthlyAllocation: allocation, usedThisPeriod: 0, rolloverCredits: 0, periodStart, resetsAt };
    }

    // Same period → just report.
    if (wallet.periodStart >= periodStart) {
      const spent = await periodSpend(organizationId, wallet.periodStart).catch(() => 0);
      return {
        balance: wallet.balance,
        monthlyAllocation: wallet.monthlyAllocation,
        usedThisPeriod: spent,
        rolloverCredits: wallet.rolloverCredits,
        periodStart: wallet.periodStart,
        resetsAt,
      };
    }

    // New period: roll unused (capped, 1 month) then grant fresh allocation.
    // A tier change mid-cycle takes effect on the new period, not retroactively
    // (mid-period upgrades are credited immediately by syncWalletToPlan instead).
    // Idle months simply re-grant: the cap keeps the balance from compounding.
    const unused = Math.max(0, wallet.balance);
    const rollover = applyRollover(unused, allocation);
    const balance = allocation + rollover;

    // Guarded by the old periodStart: if two requests cross the boundary
    // together, only one mints the new period — the loser re-reads below.
    const updated = await prisma.aiCreditWallet.updateMany({
      where: { organizationId, periodStart: wallet.periodStart },
      data: { balance, monthlyAllocation: allocation, rolloverCredits: rollover, periodStart },
    });
    if (updated.count === 0) return getCreditBalance(organizationId);
    const refreshed = await prisma.aiCreditWallet.findUnique({ where: { organizationId } });
    const finalBalance = refreshed?.balance ?? balance;
    await prisma.aiCreditLedger
      .createMany({
        data: [
          ...(rollover > 0 ? [{ organizationId, amount: rollover, reason: "rollover" }] : []),
          { organizationId, amount: allocation, reason: "monthly_grant" },
        ],
      })
      .catch(() => {});
    return { balance: finalBalance, monthlyAllocation: allocation, usedThisPeriod: 0, rolloverCredits: rollover, periodStart, resetsAt };
  } catch (error) {
    console.error("[credits] balance lookup failed:", error);
    return { balance: 0, monthlyAllocation: 0, usedThisPeriod: 0, rolloverCredits: 0, periodStart, resetsAt };
  }
}

async function periodSpend(organizationId: string, since: Date): Promise<number> {
  const result = await prisma.aiCreditLedger.aggregate({
    where: { organizationId, createdAt: { gte: since }, reason: "usage" },
    _sum: { amount: true },
  });
  return Math.abs(Math.min(0, result._sum.amount ?? 0));
}

/** Can this org afford `cost` credits right now? */
export async function checkCredits(organizationId: string, cost: number): Promise<CreditGate> {
  const { balance } = await getCreditBalance(organizationId);
  if (cost <= 0) return { allowed: true, cost, balance };
  if (balance >= cost) return { allowed: true, cost, balance };
  return {
    allowed: false,
    cost,
    balance,
    upgradeTo: "GROWTH",
    reason: `Not enough AI credits (${balance.toLocaleString()} left, ${cost.toLocaleString()} needed). Top up or upgrade for more.`,
  };
}

export function costForFeature(feature: string, step?: string | null): number {
  return creditCostForFeature(feature, step);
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

  // Atomic: only deduct when the balance covers it, so concurrent generations
  // cannot jointly overspend the wallet.
  const updated = await prisma.aiCreditWallet
    .updateMany({
      where: { organizationId, balance: { gte: cost } },
      data: { balance: { decrement: cost } },
    })
    .catch((error) => {
      console.error("[credits] reserve failed:", error);
      return { count: 0 };
    });

  if (updated.count === 0) return null;

  try {
    const entry = await prisma.aiCreditLedger.create({
      data: { organizationId, amount: -cost, reason: "usage", feature, step: step ?? null },
      select: { id: true },
    });
    return { ledgerId: entry.id, cost };
  } catch (error) {
    // Ledger write failed after the deduct — refund so money and receipts agree.
    console.error("[credits] ledger write failed — refunding:", error);
    await prisma.aiCreditWallet.updateMany({
      where: { organizationId },
      data: { balance: { increment: cost } },
    }).catch(() => {});
    return null;
  }
}

/** Generation failed (provider error, validation miss): give the credits back. */
export async function refundCredits(
  organizationId: string,
  reservation: { ledgerId: string; cost: number } | null,
  feature: string,
): Promise<void> {
  if (!reservation || reservation.cost <= 0) return;
  try {
    await prisma.$transaction([
      prisma.aiCreditWallet.updateMany({
        where: { organizationId },
        data: { balance: { increment: reservation.cost } },
      }),
      prisma.aiCreditLedger.create({
        data: {
          organizationId,
          amount: reservation.cost,
          reason: "refund",
          feature,
          referenceId: reservation.ledgerId || null,
        },
      }),
    ]);
  } catch (error) {
    console.error("[credits] refund failed:", error);
  }
}

/** Link a successful spend to its AiUsage row for the usage ledger. */
export async function linkUsageToLedger(ledgerId: string, usageId: string): Promise<void> {
  if (!ledgerId) return;
  await prisma.aiCreditLedger
    .update({ where: { id: ledgerId }, data: { referenceId: usageId } })
    .catch(() => {});
}

/** One-time credit buy. Credits land immediately; provider checkout wiring reads the same pack. */
export async function grantTopup(organizationId: string, packId: string, providerRef?: string): Promise<CreditBalance> {
  const pack = topupPackById(packId);
  if (!pack) throw new Error("Unknown top-up pack");
  await getCreditBalance(organizationId);
  try {
    await prisma.$transaction([
      prisma.aiCreditWallet.updateMany({
        where: { organizationId },
        data: { balance: { increment: pack.credits } },
      }),
      prisma.aiCreditLedger.create({
        data: {
          organizationId,
          amount: pack.credits,
          reason: "topup",
          feature: pack.id,
          providerRef: providerRef ?? `${pack.id}:${Date.now()}:${monthKey(new Date())}`,
        },
      }),
    ]);
  } catch (error) {
    // Idempotent replay: the same providerRef (Creem retry) must not double-grant.
    if (providerRef) {
      const existing = await prisma.aiCreditLedger.findUnique({ where: { providerRef } }).catch(() => null);
      if (existing) return getCreditBalance(organizationId);
    }
    throw error;
  }
  return getCreditBalance(organizationId);
}

export { monthKey };

/**
 * Align the wallet with a new plan after upgrade/downgrade (webhook path).
 * Upgrades credit the difference immediately so the customer can use the new
 * allocation today; downgrades take effect next period so paid-for credits
 * are never clawed back mid-cycle.
 */
export async function syncWalletToPlan(organizationId: string): Promise<void> {
  try {
    const allocation = await monthlyAllocationFor(organizationId);
    const wallet = await prisma.aiCreditWallet.findUnique({ where: { organizationId } });
    if (!wallet) {
      await getCreditBalance(organizationId);
      return;
    }
    if (allocation > wallet.monthlyAllocation) {
      const diff = allocation - wallet.monthlyAllocation;
      await prisma.$transaction([
        prisma.aiCreditWallet.update({
          where: { organizationId },
          data: { balance: { increment: diff }, monthlyAllocation: allocation },
        }),
        prisma.aiCreditLedger.create({
          data: { organizationId, amount: diff, reason: "adjustment", feature: "plan_upgrade" },
        }),
      ]);
    } else if (allocation < wallet.monthlyAllocation) {
      await prisma.aiCreditWallet.update({
        where: { organizationId },
        data: { monthlyAllocation: allocation },
      });
    }
  } catch (error) {
    console.error("[credits] wallet sync failed:", error);
  }
}
