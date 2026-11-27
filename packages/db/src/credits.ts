import { prisma } from './client';

/** Serialize by the spend row: retries share the same existing reservation ID. */
export async function refundCreditReservation(organizationId: string, ledgerId: string): Promise<number> {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credits:${organizationId}`}))`;
    const spend = await tx.aiCreditLedger.findFirst({ where: { id: ledgerId, organizationId, reason: 'usage', amount: { lt: 0 } } });
    if (!spend || await tx.aiCreditLedger.findFirst({ where: { organizationId, reason: 'refund', referenceId: ledgerId } })) return 0;
    const amount = -spend.amount;
    await tx.aiCreditWallet.update({ where: { organizationId }, data: { balance: { increment: amount } } });
    await tx.aiCreditLedger.create({ data: { organizationId, amount, reason: 'refund', feature: spend.feature, referenceId: ledgerId } });
    return amount;
  });
}
