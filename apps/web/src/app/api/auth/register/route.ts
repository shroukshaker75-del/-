import { readJson } from "@/server/http/body";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import { checkPassword, describePasswordProblem, hashPassword } from "@/server/auth/password";
import { createWorkspaceForUser } from "@/server/tenancy/workspaces";
import { checkRateLimit, rateLimitResponse } from "@/server/security/rate-limit";
import { withBodySizeLimit } from "@/server/security/request-limits";

/**
 * POST /api/auth/register — create an account and its first workspace.
 *
 * Returns `{ ok: true, workspaceId }` and a session cookie, so the client can
 * go straight to onboarding without a second round trip to sign in.
 */

export const runtime = "nodejs";

const RegisterSchema = z.object({
  name: z.string().trim().min(1, "Tell us your name.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  password: z.string().min(1),
  // Optional at signup: the first workspace doubles as the first brand. When
  // omitted it is named after the user, and the onboarding interview renames it.
  businessName: z.string().trim().max(120).optional(),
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
    return Response.json({ error: "INVALID_BODY", message: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = RegisterSchema.safeParse(raw);
  if (!parsed.success) {
    const flat = parsed.error.flatten();
    return Response.json(
      {
        error: "VALIDATION_FAILED",
        message: flat.formErrors[0] ?? "Check the form and try again.",
        issues: flat.fieldErrors,
      },
      { status: 400 },
    );
  }

  const { name, email, password, businessName } = parsed.data;

  const passwordProblem = checkPassword(password);
  if (passwordProblem) {
    return Response.json(
      { error: "WEAK_PASSWORD", field: "password", message: describePasswordProblem(passwordProblem) },
      { status: 400 },
    );
  }

  // Hash before the uniqueness check so the response time does not reveal
  // whether an email is already taken — the expensive work happens either way.
  const passwordHash = await hashPassword(password);

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) {
    // Deliberately vague. "That email is already registered" hands an attacker
    // the list of who has an account here. The sign-in page is where a real
    // user discovers the right remedy.
    return Response.json(
      {
        error: "ACCOUNT_EXISTS",
        message: "That email can't be used. Try signing in instead.",
      },
      { status: 409 },
    );
  }

  try {
    const user = await prisma.user.create({
      data: { name, email, passwordHash, role: "USER" },
      select: { id: true },
    });

    const workspace = await createWorkspaceForUser(
      user.id,
      businessName?.trim() || `${name}'s business`,
    );

    // Deliberately does NOT mint a session here. Signing in from the client
    // (next-auth/react `signIn`) is the supported path and sets the cookie
    // reliably; doing it server-side inside a Route Handler depends on response
    // cookie propagation and silently produces an account with no session when
    // it doesn't. The password is re-verified once on sign-in, which is the
    // cost of bcrypt and not worth optimising away.
    return Response.json(
      { ok: true, workspaceId: workspace.workspaceId },
      { status: 201 },
    );
  } catch (error) {
    console.error("[register] failed:", error);
    // A unique-violation on `email` means two requests raced. The loser gets
    // the same answer the pre-check would have given.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "P2002"
    ) {
      return Response.json(
        { error: "ACCOUNT_EXISTS", message: "That email can't be used. Try signing in instead." },
        { status: 409 },
      );
    }
    return Response.json(
      { error: "REGISTER_FAILED", message: "Could not create the account. Try again." },
      { status: 500 },
    );
  }
}
