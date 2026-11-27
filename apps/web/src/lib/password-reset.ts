import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { prisma, findCredentialsUser } from "@ai-marketing-os/db";
import { checkPassword, describePasswordProblem, hashPassword } from "@/lib/password";
import { sendPasswordResetEmail } from "@/lib/email";

/**
 * Password reset with a 6-digit emailed code.
 *
 * Storage note: the `PasswordResetToken` table is accessed with raw SQL
 * rather than the typed Prisma client, so this works before `prisma generate`
 * has been re-run for the new model (the Windows dev server locks the query
 * engine DLL). After the next full restart + `prisma generate`, this can be
 * switched to `prisma.passwordResetToken` calls with no behaviour change.
 */

export const RESET_CODE_TTL_MINUTES = 10;
const RESET_MAX_ATTEMPTS = 5;
const RESET_MAX_REQUESTS_PER_HOUR = 5;

interface ResetRow {
  id: string;
  email: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  usedAt: Date | null;
  createdAt: Date;
}

/** 6 random digits, zero-padded ("004213" is valid). */
export function generateResetCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function hashCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

function timingSafeCompare(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

async function pruneExpired(): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "PasswordResetToken" WHERE "expiresAt" < NOW()`,
    );
  } catch (error) {
    console.error("[reset] prune failed:", error);
  }
}

/**
 * Start a reset: create a code and email it.
 *
 * Always resolves normally (never reveals whether the email is registered).
 * Returns `devCode` only outside production when no email provider delivered
 * the message, so the flow stays testable without SMTP/Resend configured.
 */
export async function requestPasswordReset(rawEmail: string): Promise<{
  devCode?: string;
  via: string;
}> {
  const email = rawEmail.trim().toLowerCase();
  if (!email || !email.includes("@")) return { via: "skip" };

  await pruneExpired();

  // Throttle per email: count recent requests. Over the cap → pretend success.
  try {
    const recent = (await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS n FROM "PasswordResetToken"
       WHERE email = $1 AND "createdAt" > NOW() - INTERVAL '1 hour'`,
      email,
    )) as Array<{ n: number }>;
    if ((recent[0]?.n ?? 0) >= RESET_MAX_REQUESTS_PER_HOUR) {
      console.warn("[reset] throttled (over hourly cap):", email);
      return { via: "throttled" };
    }
  } catch (error) {
    console.error("[reset] throttle check failed:", error);
  }

  // Single active code per email: retire previous unused ones so only the
  // newest email's code works (no "which of my 3 emails" confusion).
  try {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "PasswordResetToken" WHERE email = $1 AND "usedAt" IS NULL`,
      email,
    );
  } catch (error) {
    console.error("[reset] retire-old failed:", error);
  }

  // Fail closed for unknown / suspended accounts, without saying so: the
  // caller always gets { ok: true }.
  const user = await prisma.user
    .findUnique({
      where: { email },
      select: { id: true, suspendedAt: true },
    })
    .catch((error: unknown) => {
      console.error("[reset] user lookup failed:", error);
      return null;
    });
  if (!user || user.suspendedAt) return { via: "skip" };

  const code = generateResetCode();
  const expiresAt = new Date(Date.now() + RESET_CODE_TTL_MINUTES * 60_000);
  const id = `rst_${Date.now().toString(36)}_${randomInt(0, 1_000_000)
    .toString(36)
    .padStart(4, "0")}`;

  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "PasswordResetToken" (id, email, "codeHash", "expiresAt", attempts)
       VALUES ($1, $2, $3, $4, 0)`,
      id,
      email,
      hashCode(code),
      expiresAt,
    );
  } catch (error) {
    console.error("[reset] insert failed:", error);
    return { via: "error" };
  }

  const sent = await sendPasswordResetEmail({
    to: email,
    code,
    expiresMinutes: RESET_CODE_TTL_MINUTES,
  });

  // Test hook only: outside production, hand the code back when no provider
  // delivered it (console fallback). Production never includes the code.
  const devCode =
    !sent.delivered && process.env.NODE_ENV !== "production" ? code : undefined;
  return { devCode, via: sent.via };
}

export type ConfirmProblem =
  | "invalid_or_expired"
  | "too_many_attempts"
  | "weak_password";

/**
 * Consume a code and set the new password.
 *
 * Returns null on success, or a problem code. Wrong-code and
 * unknown-email produce the same `invalid_or_expired` so responses stay
 * indistinguishable to an attacker.
 */
export async function confirmPasswordReset(
  rawEmail: string,
  rawCode: string,
  newPassword: unknown,
): Promise<ConfirmProblem | null> {
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.trim();

  const passwordProblem = checkPassword(newPassword);
  if (passwordProblem) {
    console.warn(
      "[reset] weak replacement password:",
      describePasswordProblem(passwordProblem),
    );
    return "weak_password";
  }

  await pruneExpired();

  const rows = (await prisma
    .$queryRawUnsafe(
      `SELECT id, email, "codeHash", "expiresAt", attempts, "usedAt", "createdAt"
       FROM "PasswordResetToken"
       WHERE email = $1 AND "usedAt" IS NULL AND "expiresAt" > NOW()
       ORDER BY "createdAt" DESC LIMIT 1`,
      email,
    )
    .catch((error: unknown) => {
      console.error("[reset] lookup failed:", error);
      return [];
    })) as ResetRow[];

  const row = rows[0];
  if (!row || !/^\d{6}$/.test(code)) {
    // Burn comparable time so "no such code" and "wrong code" look alike.
    await findCredentialsUser("nobody@example.invalid").catch(() => null);
    return "invalid_or_expired";
  }

  if (row.attempts >= RESET_MAX_ATTEMPTS) {
    await prisma
      .$executeRawUnsafe(`DELETE FROM "PasswordResetToken" WHERE id = $1`, row.id)
      .catch((error: unknown) => console.error("[reset] lockout delete failed:", error));
    return "too_many_attempts";
  }

  if (!timingSafeCompare(hashCode(code), row.codeHash)) {
    await prisma
      .$executeRawUnsafe(
        `UPDATE "PasswordResetToken" SET attempts = attempts + 1 WHERE id = $1`,
        row.id,
      )
      .catch((error: unknown) => console.error("[reset] attempt bump failed:", error));
    return "invalid_or_expired";
  }

  // Code is good — set the password, burn the code, revoke sessions.
  const passwordHash = await hashPassword(newPassword as string);
  const now = new Date();
  try {
    await prisma.user.update({
      where: { email },
      data: {
        passwordHash,
        sessionsValidAfter: now,
        lastLoginAt: now,
      },
    });
  } catch (error) {
    // Email-only (OAuth) accounts have no password yet — same update works
    // (it sets one); a missing row here means the account vanished mid-flow.
    console.error("[reset] password update failed:", error);
    return "invalid_or_expired";
  }

  await prisma
    .$executeRawUnsafe(
      `UPDATE "PasswordResetToken" SET "usedAt" = NOW(), attempts = attempts + 1 WHERE id = $1`,
      row.id,
    )
    .catch((error: unknown) => console.error("[reset] consume failed:", error));
  // Retire any other outstanding codes for the email.
  await prisma
    .$executeRawUnsafe(
      `DELETE FROM "PasswordResetToken" WHERE email = $1 AND id <> $2 AND "usedAt" IS NULL`,
      email,
      row.id,
    )
    .catch(() => null);

  return null;
}
