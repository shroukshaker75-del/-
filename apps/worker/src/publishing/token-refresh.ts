import { prisma } from "@ai-marketing-os/db";

// ─── Phase 3/6: Access-token expiry guard ────────────────────────────────────
// Every publish goes through validateOrRefreshToken() so an expiring OAuth
// token is refreshed BEFORE the adapter runs.
//
// Honesty rule: an EXPIRED token that cannot be refreshed is a hard failure.
// The old code handed the stale token back with ok:true, the adapter 401'd, and
// the UI showed a generic provider error. Now the account is marked
// DISCONNECTED and the caller gets a REAUTH_REQUIRED reason it can show as
// "reconnect this account".
//
// Refresh paths:
//   meta    → fb_exchange_token re-exchange (long-lived renewal)
//   tiktok  → OAuth refresh_token grant (rotating refresh token)
//   linkedin→ OAuth refresh_token grant
//   x       → OAuth 2.0 refresh_token grant
//   youtube → Google refresh_token grant
// Anything else (or missing credentials) cannot refresh.

export interface TokenRefreshResult {
  ok: boolean;
  /** The token to use for the outgoing call. */
  token?: string;
  /** Human-readable failure reason (prefixed REAUTH_REQUIRED when expired). */
  reason?: string;
  /** True when the caller must ask the user to reconnect. */
  reauthRequired?: boolean;
}

export interface TokenAccountRecord {
  id: string;
  platform: string;
  token: string | null;
  refreshToken: string | null;
  tokenExpiresAt: Date | string | null;
}

export interface TokenRefreshStore {
  load(id: string): Promise<TokenAccountRecord | null>;
  save(
    id: string,
    patch: {
      token: string;
      refreshToken?: string;
      tokenExpiresAt: Date | null;
    },
  ): Promise<void>;
  disconnect(id: string): Promise<void>;
}

export interface TokenRefreshDeps {
  store?: TokenRefreshStore;
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

const REFRESH_AHEAD_MS = 24 * 60 * 60 * 1000; // refresh when <24h remain

type RefreshOutcome =
  | { kind: "refreshed"; token: string; refreshToken?: string; expiresIn?: number }
  | { kind: "unavailable"; reason: string }
  | { kind: "failed"; reason: string };

const prismaStore: TokenRefreshStore = {
  load: (id) =>
    prisma.socialAccount.findUnique({
      where: { id },
      select: {
        id: true,
        platform: true,
        token: true,
        refreshToken: true,
        tokenExpiresAt: true,
      },
    }) as Promise<TokenAccountRecord | null>,
  save: async (id, patch) => {
    await prisma.socialAccount.update({
      where: { id },
      data: {
        token: patch.token,
        ...(patch.refreshToken !== undefined
          ? { refreshToken: patch.refreshToken }
          : {}),
        tokenExpiresAt: patch.tokenExpiresAt,
      },
    });
  },
  disconnect: async (id) => {
    await prisma.socialAccount.updateMany({
      where: { id, status: { not: "DISCONNECTED" } },
      data: { status: "DISCONNECTED" },
    });
  },
};

export async function validateOrRefreshToken(
  accountId: string,
  deps: TokenRefreshDeps = {},
): Promise<TokenRefreshResult> {
  const store = deps.store ?? prismaStore;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const env = deps.env ?? process.env;
  const now = deps.now?.() ?? Date.now();

  const account = await store.load(accountId);
  if (!account) {
    return {
      ok: false,
      reason: "REAUTH_REQUIRED: Social account no longer exists — reconnect it.",
      reauthRequired: true,
    };
  }

  const stored = account.token?.trim();
  if (!stored) {
    return {
      ok: false,
      reason: "REAUTH_REQUIRED: No access token stored on this account — reconnect it.",
      reauthRequired: true,
    };
  }

  const expiresAt = account.tokenExpiresAt
    ? new Date(account.tokenExpiresAt)
    : null;
  const expiresAtMs = expiresAt ? expiresAt.getTime() : null;
  const validExpiry = expiresAtMs !== null && Number.isFinite(expiresAtMs);
  const expired = validExpiry ? expiresAtMs <= now : false;
  const fresh = validExpiry ? expiresAtMs - now > REFRESH_AHEAD_MS : true;

  if (fresh) return { ok: true, token: stored };

  const outcome = await refreshAccount(account, { fetchImpl, env });

  if (outcome.kind === "refreshed") {
    const tokenExpiresAt = outcome.expiresIn
      ? new Date(now + outcome.expiresIn * 1000)
      : null;
    await store.save(account.id, {
      token: outcome.token,
      refreshToken: outcome.refreshToken,
      tokenExpiresAt,
    });
    return { ok: true, token: outcome.token };
  }

  if (!expired) {
    // Still valid, just close to expiry. Refresh failed but the stored token
    // can still author calls — do not disconnect a healthy account.
    console.warn(
      JSON.stringify({
        svc: "publishing",
        outcome: "token_refresh_deferred",
        accountId: account.id,
        platform: account.platform,
        reason: outcome.reason.slice(0, 200),
      }),
    );
    return { ok: true, token: stored };
  }

  await store.disconnect(account.id);
  const when = expiresAt ? ` at ${expiresAt.toISOString()}` : "";
  return {
    ok: false,
    reason: `REAUTH_REQUIRED: ${account.platform} access token expired${when} and could not be refreshed (${outcome.reason}). Reconnect this account, then retry.`,
    reauthRequired: true,
  };
}

async function refreshAccount(
  account: TokenAccountRecord,
  ctx: { fetchImpl: typeof fetch; env: NodeJS.ProcessEnv },
): Promise<RefreshOutcome> {
  switch (account.platform) {
    case "TIKTOK":
      return refreshTikTok(account, ctx);
    case "FACEBOOK":
    case "INSTAGRAM":
      return refreshMeta(account, ctx);
    case "LINKEDIN":
      return refreshLinkedIn(account, ctx);
    case "X":
      return refreshX(account, ctx);
    case "YOUTUBE":
      return refreshGoogle(account, ctx);
    default:
      return {
        kind: "unavailable",
        reason: `no refresh flow is implemented for ${account.platform}`,
      };
  }
}

function missing(platform: string, detail: string): RefreshOutcome {
  return {
    kind: "unavailable",
    reason: `no refresh credentials for ${platform} (${detail})`,
  };
}

async function readJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; text: string }> {
  const response = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(20_000),
  });
  return {
    ok: response.ok,
    status: response.status,
    text: await response.text(),
  };
}

// ─── Meta re-exchange (fb_exchange_token) ─────────────────────────────────────

async function refreshMeta(
  account: TokenAccountRecord,
  ctx: { fetchImpl: typeof fetch; env: NodeJS.ProcessEnv },
): Promise<RefreshOutcome> {
  const appId = ctx.env.META_APP_ID;
  const appSecret = ctx.env.META_APP_SECRET;
  if (!appId || !appSecret || !account.token) {
    return missing("Meta", "META_APP_ID/META_APP_SECRET and a stored token are required");
  }

  try {
    const url = new URL("https://graph.facebook.com/v23.0/oauth/access_token");
    url.searchParams.set("grant_type", "fb_exchange_token");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("client_secret", appSecret);
    url.searchParams.set("fb_exchange_token", account.token);
    const response = await readJson(ctx.fetchImpl, url.toString(), {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return {
        kind: "failed",
        reason: `Meta refresh ${response.status}: ${response.text.slice(0, 300)}`,
      };
    }
    const body = JSON.parse(response.text) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!body.access_token) {
      return { kind: "failed", reason: "Meta refresh returned no access_token." };
    }
    return {
      kind: "refreshed",
      token: body.access_token,
      expiresIn: body.expires_in,
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: `Meta refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ─── TikTok refresh (OAuth refresh_token grant) ───────────────────────────────

async function refreshTikTok(
  account: TokenAccountRecord,
  ctx: { fetchImpl: typeof fetch; env: NodeJS.ProcessEnv },
): Promise<RefreshOutcome> {
  const clientKey = ctx.env.TIKTOK_CLIENT_KEY;
  const clientSecret = ctx.env.TIKTOK_CLIENT_SECRET;
  if (!clientKey || !clientSecret || !account.refreshToken) {
    return missing("TikTok", "TIKTOK_CLIENT_KEY/TIKTOK_CLIENT_SECRET and a refresh token are required");
  }

  try {
    // TikTok's token endpoint expects form-encoding (same as the initial
    // code exchange in apps/web/src/lib/social-oauth.ts).
    const response = await readJson(
      ctx.fetchImpl,
      "https://open.tiktokapis.com/v2/oauth/token/",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_key: clientKey,
          client_secret: clientSecret,
          grant_type: "refresh_token",
          refresh_token: account.refreshToken,
        }).toString(),
      },
    );
    if (!response.ok) {
      return {
        kind: "failed",
        reason: `TikTok refresh ${response.status}: ${response.text.slice(0, 300)}`,
      };
    }
    const body = JSON.parse(response.text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: { message?: string };
    };
    if (!body.access_token) {
      return {
        kind: "failed",
        reason: `TikTok refresh failed: ${body.error?.message ?? "no access_token"}`,
      };
    }
    return {
      kind: "refreshed",
      token: body.access_token,
      refreshToken: body.refresh_token ?? account.refreshToken ?? undefined,
      expiresIn: body.expires_in,
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: `TikTok refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ─── LinkedIn refresh (OAuth refresh_token grant) ───────────────────────────

async function refreshLinkedIn(
  account: TokenAccountRecord,
  ctx: { fetchImpl: typeof fetch; env: NodeJS.ProcessEnv },
): Promise<RefreshOutcome> {
  const clientId = ctx.env.LINKEDIN_CLIENT_ID;
  const clientSecret = ctx.env.LINKEDIN_CLIENT_SECRET;
  if (!clientId || !clientSecret || !account.refreshToken) {
    return missing("LinkedIn", "LINKEDIN_CLIENT_ID/LINKEDIN_CLIENT_SECRET and a refresh token are required");
  }

  try {
    const response = await readJson(
      ctx.fetchImpl,
      "https://www.linkedin.com/oauth/v2/accessToken",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: account.refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
      },
    );
    if (!response.ok) {
      return {
        kind: "failed",
        reason: `LinkedIn refresh ${response.status}: ${response.text.slice(0, 300)}`,
      };
    }
    const body = JSON.parse(response.text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!body.access_token) {
      return { kind: "failed", reason: "LinkedIn refresh returned no access_token." };
    }
    return {
      kind: "refreshed",
      token: body.access_token,
      refreshToken: body.refresh_token ?? account.refreshToken ?? undefined,
      expiresIn: body.expires_in,
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: `LinkedIn refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ─── X refresh (OAuth 2.0 refresh_token grant) ───────────────────────────────

async function refreshX(
  account: TokenAccountRecord,
  ctx: { fetchImpl: typeof fetch; env: NodeJS.ProcessEnv },
): Promise<RefreshOutcome> {
  const clientId = ctx.env.X_CLIENT_ID || ctx.env.TWITTER_CLIENT_ID;
  const clientSecret =
    ctx.env.X_CLIENT_SECRET || ctx.env.TWITTER_CLIENT_SECRET || "";
  if (!clientId || !account.refreshToken) {
    return missing("X", "X_CLIENT_ID and a refresh token are required");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: account.refreshToken,
  });
  if (clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
  } else {
    body.set("client_id", clientId);
  }

  try {
    const response = await readJson(
      ctx.fetchImpl,
      "https://api.twitter.com/2/oauth2/token",
      { method: "POST", headers, body: body.toString() },
    );
    if (!response.ok) {
      return {
        kind: "failed",
        reason: `X refresh ${response.status}: ${response.text.slice(0, 300)}`,
      };
    }
    const parsed = JSON.parse(response.text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!parsed.access_token) {
      return { kind: "failed", reason: "X refresh returned no access_token." };
    }
    return {
      kind: "refreshed",
      token: parsed.access_token,
      refreshToken: parsed.refresh_token ?? account.refreshToken ?? undefined,
      expiresIn: parsed.expires_in,
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: `X refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

// ─── Google (YouTube) refresh ───────────────────────────────────────────────

async function refreshGoogle(
  account: TokenAccountRecord,
  ctx: { fetchImpl: typeof fetch; env: NodeJS.ProcessEnv },
): Promise<RefreshOutcome> {
  const clientId = ctx.env.YOUTUBE_CLIENT_ID || ctx.env.GOOGLE_CLIENT_ID;
  const clientSecret =
    ctx.env.YOUTUBE_CLIENT_SECRET || ctx.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || !account.refreshToken) {
    return missing("Google", "YOUTUBE_CLIENT_ID/GOOGLE_CLIENT_ID, the secret, and a refresh token are required");
  }

  try {
    const response = await readJson(
      ctx.fetchImpl,
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: account.refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
      },
    );
    if (!response.ok) {
      return {
        kind: "failed",
        reason: `Google refresh ${response.status}: ${response.text.slice(0, 300)}`,
      };
    }
    const parsed = JSON.parse(response.text) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!parsed.access_token) {
      return { kind: "failed", reason: "Google refresh returned no access_token." };
    }
    return {
      kind: "refreshed",
      token: parsed.access_token,
      expiresIn: parsed.expires_in,
    };
  } catch (error) {
    return {
      kind: "failed",
      reason: `Google refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
