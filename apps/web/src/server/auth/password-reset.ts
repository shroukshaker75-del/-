import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "@ai-marketing-os/db";
import { checkPassword, hashPassword } from "@/server/auth/password";
import { sendPasswordResetEmail } from "@/server/auth/email";

export const RESET_CODE_TTL_MINUTES = 10;
const RESET_MAX_ATTEMPTS = 5;
const RESET_MAX_REQUESTS_PER_HOUR = 5;
export function generateResetCode(): string { return String(randomInt(0, 1_000_000)).padStart(6, "0"); }
function hashCode(code: string): string { return createHash("sha256").update(code).digest("hex"); }
function equalCode(code: string, hash: string): boolean {
  const a = Buffer.from(hashCode(code)), b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function requestPasswordReset(rawEmail: string): Promise<{ devCode?: string; via: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!email || !email.includes("@")) return { via: "skip" };
  const code = generateResetCode();
  try {
    const issued = await prisma.$transaction(async tx => {
      // Serialize requests AND confirmations per email across app instances.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${email}))`;
      const user = await tx.user.findUnique({ where: { email }, select: { suspendedAt: true } });
      if (!user || user.suspendedAt) return false;
      const now = new Date();
      const count = await tx.passwordResetToken.count({ where: { email, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
      if (count >= RESET_MAX_REQUESTS_PER_HOUR) return false;
      await tx.passwordResetToken.updateMany({ where: { email, usedAt: null }, data: { usedAt: now } });
      await tx.passwordResetToken.create({ data: { email, codeHash: hashCode(code), expiresAt: new Date(now.getTime() + RESET_CODE_TTL_MINUTES * 60_000) } });
      await tx.passwordResetToken.deleteMany({ where: { email, createdAt: { lt: new Date(now.getTime() - 86_400_000) } } });
      return true;
    });
    if (!issued) return { via: "skip" };
    const sent = await sendPasswordResetEmail({ to: email, code, expiresMinutes: RESET_CODE_TTL_MINUTES });
    return { via: sent.via, ...(!sent.delivered && process.env.NODE_ENV !== "production" ? { devCode: code } : {}) };
  } catch (error) { console.error("[reset] request failed", error); return { via: "error" }; }
}
export type ConfirmProblem = "invalid_or_expired" | "too_many_attempts" | "weak_password";
export async function confirmPasswordReset(rawEmail: string, rawCode: string, newPassword: unknown): Promise<ConfirmProblem | null> {
  if (checkPassword(newPassword)) return "weak_password";
  const email = rawEmail.trim().toLowerCase(), code = rawCode.trim();
  if (!/^\d{6}$/.test(code)) return "invalid_or_expired";
  const passwordHash = await hashPassword(newPassword as string);
  try {
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${email}))`;
      const now = new Date();
      const row = await tx.passwordResetToken.findFirst({ where: { email, usedAt: null, expiresAt: { gt: now } }, orderBy: { createdAt: "desc" } });
      if (!row) return "invalid_or_expired";
      if (row.attempts >= RESET_MAX_ATTEMPTS) return "too_many_attempts";
      await tx.passwordResetToken.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      if (!equalCode(code, row.codeHash)) return "invalid_or_expired";
      const updated = await tx.user.updateMany({ where: { email, suspendedAt: null }, data: { passwordHash, sessionsValidAfter: now, lastLoginAt: now } });
      if (!updated.count) return "invalid_or_expired";
      await tx.passwordResetToken.updateMany({ where: { email, usedAt: null }, data: { usedAt: now } });
      return null;
    });
  } catch (error) { console.error("[reset] confirmation failed", error); return "invalid_or_expired"; }
}
