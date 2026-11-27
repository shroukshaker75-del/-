import { NextResponse } from "next/server";
import { prisma } from "@ai-marketing-os/db";

// ─── Social-account gate for mutating automation/task APIs ───────────────────
// Tasks / Agents / Automations only do real work with at least one ACTIVE
// social account that actually holds a token. Tokens only arrive through the
// OAuth callback; a manually registered handle (no token) is not publishable.
// Creation endpoints refuse with a clear 400 instead of silently creating
// workers that can never fire.

const KNOWN_PLATFORMS = new Set([
  "TIKTOK",
  "INSTAGRAM",
  "FACEBOOK",
  "YOUTUBE",
  "LINKEDIN",
  "X",
  "THREADS",
  "SNAPCHAT",
]);

/** Fields only the OAuth callback may write. */
export const CLIENT_MANAGED_ACCOUNT_FIELDS = [
  "token",
  "refreshToken",
  "status",
  "tokenExpiresAt",
] as const;

/** True only for a genuinely stored token — empty/whitespace is not a token. */
export function hasStoredToken(token: string | null | undefined): boolean {
  return typeof token === "string" && token.trim().length > 0;
}

/**
 * Strips stored OAuth credentials from an account row before it is serialized
 * to a client. `token`/`refreshToken` are decrypted transparently by the shared
 * Prisma client, so any route that returns an account object must pass it
 * through here (or select fields explicitly). `hasToken` replaces the boolean
 * the UI used to derive from the token itself.
 */
export function toClientAccount<
  T extends { token?: string | null; refreshToken?: string | null },
>(account: T): Omit<T, "token" | "refreshToken"> & { hasToken: boolean } {
  const { token, refreshToken: _refreshToken, ...rest } = account;
  return {
    ...(rest as Omit<T, "token" | "refreshToken">),
    hasToken: hasStoredToken(token),
  };
}

/**
 * Returns the client-managed credential fields present in a request body.
 * Checked against the raw body because Zod strips unknown keys.
 */
export function findClientManagedAccountFields(input: unknown): string[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return [];
  const rec = input as Record<string, unknown>;
  return CLIENT_MANAGED_ACCOUNT_FIELDS.filter((field) =>
    Object.prototype.hasOwnProperty.call(rec, field),
  );
}

/** A clear 400 for any attempt to inject tokens/status from the client. */
export function clientManagedAccountFieldsResponse(fields: string[]): NextResponse {
  return NextResponse.json(
    {
      error: "ACCOUNT_CREDENTIALS_ARE_SERVER_MANAGED",
      message: `Tokens and account status come from OAuth, not from the browser. Remove ${fields.join(
        ", ",
      )} and connect the account with the Connect button instead.`,
      fields,
    },
    { status: 400 },
  );
}

function normalizePlatform(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return KNOWN_PLATFORMS.has(code) ? code : null;
}

/** Pull platform codes out of free-form config ({ platform } / { platforms[] }). */
export function extractPlatforms(input: unknown): string[] {
  if (!input || typeof input !== "object") return [];
  const found: string[] = [];
  const rec = input as Record<string, unknown>;
  const single = normalizePlatform(rec.platform);
  if (single) found.push(single);
  if (Array.isArray(rec.platforms)) {
    for (const p of rec.platforms) {
      const code = normalizePlatform(p);
      if (code) found.push(code);
    }
  }
  return [...new Set(found)];
}

/** ACTIVE accounts that hold a real (non-empty) token. */
export async function getPublishableAccounts(
  organizationId: string,
): Promise<Array<{ id: string; platform: string }>> {
  const accounts = await prisma.socialAccount.findMany({
    where: { organizationId, status: "ACTIVE", platform: { in: ["YOUTUBE", "FACEBOOK", "INSTAGRAM", "LINKEDIN"] } },
    select: { id: true, platform: true, token: true },
  });
  return accounts
    .filter((account) => hasStoredToken(account.token))
    .map((account) => ({ id: account.id, platform: account.platform }));
}

/**
 * Returns a 400 when any of the supplied account ids is not an org-owned,
 * ACTIVE account with a stored token. Null means every id is publishable.
 */
export async function requirePublishableAccountIds(
  organizationId: string,
  accountIds: string[],
): Promise<NextResponse | null> {
  const ids = [...new Set(accountIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return null;
  const accounts = await getPublishableAccounts(organizationId);
  const usable = new Set(accounts.map((account) => account.id));
  const missing = ids.filter((id) => !usable.has(id));
  if (missing.length === 0) return null;
  return NextResponse.json(
    {
      error: "ACCOUNT_NOT_CONNECTED",
      message: `Connect ${missing.length === 1 ? "this account" : "these accounts"} with OAuth first — they are not active or have no token: ${missing.join(
        ", ",
      )}.`,
      accountIds: missing,
    },
    { status: 400 },
  );
}

/**
 * Returns a 400 response when the gate fails, or null when creation may proceed.
 * - No platforms given → at least one ACTIVE account with a stored token.
 * - Platforms given → each needs an ACTIVE account with a stored token.
 */
export async function requireActiveSocialAccounts(
  organizationId: string,
  platforms: string[] = [],
): Promise<NextResponse | null> {
  const codes = platforms
    .map((p) => normalizePlatform(p))
    .filter((c): c is string => c !== null);
  const accounts = await getPublishableAccounts(organizationId);

  if (codes.length === 0) {
    if (accounts.length === 0) {
      return NextResponse.json(
        {
          error: "NO_CONNECTED_ACCOUNT",
          message:
            "Connect Facebook, TikTok or another account first. A saved handle without OAuth cannot publish.",
        },
        { status: 400 },
      );
    }
    return null;
  }

  for (const code of [...new Set(codes)]) {
    if (!accounts.some((account) => account.platform === code)) {
      return NextResponse.json(
        {
          error: "NO_CONNECTED_ACCOUNT",
          message: `Connect an active ${code} account first — it needs OAuth access before it can publish.`,
        },
        { status: 400 },
      );
    }
  }
  return null;
}
