import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateOrRefreshToken,
  type TokenAccountRecord,
  type TokenRefreshStore,
} from "./token-refresh";

// ─── Expired-token honesty ────────────────────────────────────────────────────
// The old guard returned ok:true with the stale token whenever refresh
// credentials were absent, so publishers discovered expiry as an opaque 401.
// These tests pin the REAUTH fail + DISCONNECT contract.

const NOW = Date.parse("2026-10-24T12:00:00Z");

function storeWith(record: TokenAccountRecord) {
  const saved: Array<{
    token: string;
    refreshToken?: string;
    tokenExpiresAt: Date | null;
  }> = [];
  let disconnected = 0;
  const store: TokenRefreshStore = {
    async load() {
      return record;
    },
    async save(_id, patch) {
      saved.push(patch);
      record.token = patch.token;
      if (patch.refreshToken !== undefined) record.refreshToken = patch.refreshToken;
      record.tokenExpiresAt = patch.tokenExpiresAt;
    },
    async disconnect() {
      disconnected += 1;
    },
  };
  return { store, saved, disconnects: () => disconnected };
}

function tiktok(overrides: Partial<TokenAccountRecord> = {}): TokenAccountRecord {
  return {
    id: "acct-1",
    platform: "TIKTOK",
    token: "stale-token",
    refreshToken: null,
    tokenExpiresAt: new Date(NOW - 60_000),
    ...overrides,
  };
}

test("expired token with no refresh credentials fails with REAUTH and disconnects", async () => {
  const { store, disconnects } = storeWith(tiktok());

  const result = await validateOrRefreshToken("acct-1", {
    store,
    env: {} as NodeJS.ProcessEnv,
    now: () => NOW,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reauthRequired, true);
  assert.match(result.reason ?? "", /REAUTH_REQUIRED/);
  assert.match(result.reason ?? "", /expired/i);
  assert.equal(disconnects(), 1);
});

test("a failed refresh also fails with REAUTH (not the stale token)", async () => {
  const { store, saved, disconnects } = storeWith(
    tiktok({ refreshToken: "refresh-1" }),
  );
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ error: { message: "invalid_grant" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  const result = await validateOrRefreshToken("acct-1", {
    store,
    env: {
      TIKTOK_CLIENT_KEY: "key",
      TIKTOK_CLIENT_SECRET: "secret",
    } as NodeJS.ProcessEnv,
    fetchImpl,
    now: () => NOW,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /REAUTH_REQUIRED/);
  assert.match(result.reason ?? "", /TikTok refresh 400/);
  assert.equal(disconnects(), 1);
  assert.equal(saved.length, 0, "a failed refresh must not persist a token");
});

test("a successful refresh returns and persists the new token", async () => {
  const { store, saved, disconnects } = storeWith(
    tiktok({ refreshToken: "refresh-1" }),
  );
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        access_token: "fresh-token",
        refresh_token: "refresh-2",
        expires_in: 86_400,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as unknown as typeof fetch;

  const result = await validateOrRefreshToken("acct-1", {
    store,
    env: {
      TIKTOK_CLIENT_KEY: "key",
      TIKTOK_CLIENT_SECRET: "secret",
    } as NodeJS.ProcessEnv,
    fetchImpl,
    now: () => NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.token, "fresh-token");
  assert.equal(disconnects(), 0);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].token, "fresh-token");
  assert.equal(saved[0].refreshToken, "refresh-2");
  assert.equal(saved[0].tokenExpiresAt?.toISOString(), new Date(NOW + 86_400_000).toISOString());
});

test("a fresh token is used without calling refresh or disconnecting", async () => {
  const { store, disconnects } = storeWith(
    tiktok({ tokenExpiresAt: new Date(NOW + 3 * 86_400_000) }),
  );
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response("{}");
  }) as unknown as typeof fetch;

  const result = await validateOrRefreshToken("acct-1", {
    store,
    fetchImpl,
    now: () => NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.token, "stale-token");
  assert.equal(calls, 0);
  assert.equal(disconnects(), 0);
});

test("a still-valid near-expiry token survives a missing refresh path", async () => {
  const { store, disconnects } = storeWith(
    tiktok({ tokenExpiresAt: new Date(NOW + 3_600_000) }),
  );

  const result = await validateOrRefreshToken("acct-1", {
    store,
    env: {} as NodeJS.ProcessEnv,
    now: () => NOW,
  });

  assert.equal(result.ok, true);
  assert.equal(result.token, "stale-token");
  assert.equal(disconnects(), 0);
});

test("unknown platforms with an expired token also fail closed", async () => {
  const { store, disconnects } = storeWith({
    id: "acct-2",
    platform: "SNAPCHAT",
    token: "old",
    refreshToken: null,
    tokenExpiresAt: new Date(NOW - 1_000),
  });

  const result = await validateOrRefreshToken("acct-2", {
    store,
    env: {} as NodeJS.ProcessEnv,
    now: () => NOW,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /REAUTH_REQUIRED/);
  assert.equal(disconnects(), 1);
});

test("a missing stored token is a REAUTH failure", async () => {
  const { store } = storeWith(
    tiktok({ token: null, tokenExpiresAt: null }),
  );
  const result = await validateOrRefreshToken("acct-1", { store, now: () => NOW });
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /REAUTH_REQUIRED/);
});
