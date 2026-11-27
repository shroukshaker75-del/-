import { readJson } from "@/server/http/body";
import { NextRequest } from "next/server";
import { z } from "zod";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";
import { requestPasswordReset } from "@/server/auth/password-reset";
import { withBodySizeLimit } from "@/server/security/request-limits";

/**
 * POST /api/auth/forgot-password — start a reset.
 *
 * Always 200s with `{ ok: true }` so the response never reveals whether an
 * email is registered. Rate-limited per IP on top of the per-email hourly
 * cap inside `requestPasswordReset`.
 */

export const runtime = "nodejs";

const ForgotSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});

export async function POST(req: NextRequest) {
  const sizeError = withBodySizeLimit(req, { maxSize: 64 * 1024 }); // 64 KB for auth
  if (sizeError) return sizeError;

  const rl = await checkRateLimit("AUTH", req);
  if (!rl.allowed) return rateLimitResponse(rl.resetMs);

  let raw: unknown;
  try {
    raw = await readJson(req);
  } catch {
    // Same shape as success: no oracle for body-shape probing.
    return Response.json({ ok: true }, { status: 200 });
  }

  const parsed = ForgotSchema.safeParse(raw);
  if (!parsed.success) return Response.json({ ok: true }, { status: 200 });

  const { devCode, via } = await requestPasswordReset(parsed.data.email);

  return Response.json(
    {
      ok: true,
      // Test hook only — present solely outside production when no email
      // provider delivered the message (console fallback). Never set in prod.
      ...(devCode ? { devCode, via } : {}),
    },
    { status: 200 },
  );
}
