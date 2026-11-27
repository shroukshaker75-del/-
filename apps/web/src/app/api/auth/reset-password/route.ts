import { readJson } from "@/server/http/body";
import { NextRequest } from "next/server";
import { z } from "zod";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";
import { confirmPasswordReset } from "@/server/auth/password-reset";
import { describePasswordProblem, checkPassword } from "@/server/auth/password";

/**
 * POST /api/auth/reset-password — consume a 6-digit code, set a new password.
 *
 * Wrong-code and unknown-email share one generic 400 so the endpoint is not
 * an account/code oracle. A consumed code also revokes all sessions, so the
 * user signs in again everywhere with the new password.
 */

export const runtime = "nodejs";

const ResetSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  code: z.string().trim().max(16),
  newPassword: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit("AUTH", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  let raw: unknown;
  try {
    raw = await readJson(req);
  } catch {
    return Response.json(
      { error: "INVALID_CODE", message: "That code didn't work. Request a new one and try again." },
      { status: 400 },
    );
  }

  const parsed = ResetSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { error: "INVALID_CODE", message: "That code didn't work. Request a new one and try again." },
      { status: 400 },
    );
  }

  const { email, code, newPassword } = parsed.data;

  // Early shape check for a helpful password error; the lib re-checks anyway.
  const problem = checkPassword(newPassword);
  if (problem) {
    return Response.json(
      { error: "WEAK_PASSWORD", message: describePasswordProblem(problem) },
      { status: 400 },
    );
  }

  const failed = await confirmPasswordReset(email, code, newPassword);
  if (failed === "weak_password") {
    return Response.json(
      {
        error: "WEAK_PASSWORD",
        message: describePasswordProblem(checkPassword(newPassword)!),
      },
      { status: 400 },
    );
  }
  if (failed === "too_many_attempts") {
    return Response.json(
      {
        error: "TOO_MANY_ATTEMPTS",
        message: "Too many wrong tries — request a fresh code and try again.",
      },
      { status: 429 },
    );
  }
  if (failed) {
    return Response.json(
      { error: "INVALID_CODE", message: "That code didn't work. Request a new one and try again." },
      { status: 400 },
    );
  }

  return Response.json({ ok: true }, { status: 200 });
}
