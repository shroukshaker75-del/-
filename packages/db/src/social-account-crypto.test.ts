import test from "node:test";
import assert from "node:assert/strict";

import { PrismaClient } from "@prisma/client";

import { decryptSecret, isEncryptedSecret } from "./token-cipher";
import { encryptSocialAccountWriteArgs, withSocialAccountTokenCrypto } from "./social-account-crypto";

// ─── social-account-crypto.test.ts — write-path transform contract ──────────
// The Prisma extension is thin; all the shape handling lives in the pure
// helper below. These tests cover every write shape used by apps/web and
// apps/worker, plus the two properties that matter operationally:
// idempotency (retries and double-applied extensions must not double-encrypt)
// and non-mutation (Prisma may reuse an args object).
//
// No database is touched. A PrismaClient is constructed without connecting to
// prove the extension can be applied to the client these apps receive.

process.env.NODE_ENV = "test";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");
// Constructing a PrismaClient validates that a datasource URL exists; nothing
// here connects to it.
process.env.DATABASE_URL ??= "postgresql://user:password@127.0.0.1:5433/ai_marketing_os?schema=public";

function decrypt(value: unknown): unknown {
  return typeof value === "string" ? decryptSecret(value) : value;
}

test("create args encrypt both token fields", () => {
  const args = {
    data: {
      organizationId: "org_1",
      businessBrainId: "brain_1",
      platform: "TIKTOK" as const,
      accountId: "acct_1",
      username: "@brand",
      token: "access-token-1",
      refreshToken: "refresh-token-1",
    },
  };

  const transformed = encryptSocialAccountWriteArgs(args);
  const data = transformed.data as Record<string, unknown>;

  assert.notEqual(data.token, args.data.token);
  assert.notEqual(data.refreshToken, args.data.refreshToken);
  assert.ok(isEncryptedSecret(data.token));
  assert.ok(isEncryptedSecret(data.refreshToken));
  assert.equal(decrypt(data.token), "access-token-1");
  assert.equal(decrypt(data.refreshToken), "refresh-token-1");

  // Non-token fields are untouched.
  assert.equal(data.username, "@brand");
  assert.equal(data.platform, "TIKTOK");
});

test("update args encrypt the data half only", () => {
  const where = { id: "sa_1" };
  const args = { where, data: { token: "access-token-2", tokenExpiresAt: new Date(0) } };

  const transformed = encryptSocialAccountWriteArgs(args);

  assert.equal((transformed as typeof args).where, where);
  assert.ok(isEncryptedSecret(transformed.data.token));
  assert.equal(decrypt(transformed.data.token), "access-token-2");
  assert.equal(transformed.data.tokenExpiresAt, args.data.tokenExpiresAt);
});

test("upsert args encrypt both create and update halves", () => {
  const args = {
    where: { organizationId_accountId: { organizationId: "org_1", accountId: "acct_1" } },
    create: { token: "create-token", refreshToken: "create-refresh" },
    update: { token: "update-token", refreshToken: "update-refresh" },
  };

  const transformed = encryptSocialAccountWriteArgs(args);

  assert.deepEqual(transformed.where, args.where);
  assert.ok(isEncryptedSecret(transformed.create.token));
  assert.ok(isEncryptedSecret(transformed.create.refreshToken));
  assert.ok(isEncryptedSecret(transformed.update.token));
  assert.ok(isEncryptedSecret(transformed.update.refreshToken));
  assert.equal(decrypt(transformed.create.token), "create-token");
  assert.equal(decrypt(transformed.update.refreshToken), "update-refresh");
});

test("createMany args encrypt every row", () => {
  const args = { data: [{ token: "a" }, { token: "b", refreshToken: "b-refresh" }, { token: null }] };

  const transformed = encryptSocialAccountWriteArgs(args);
  const [first, second, third] = transformed.data as Array<Record<string, unknown>>;

  assert.ok(isEncryptedSecret(first.token));
  assert.ok(isEncryptedSecret(second.token));
  assert.ok(isEncryptedSecret(second.refreshToken));
  assert.equal(third.token, null);
  assert.equal(decrypt(first.token), "a");
});

test("updateMany args encrypt shared data", () => {
  const args = { where: { status: "ACTIVE" as const }, data: { refreshToken: "rotated-refresh" } };

  const transformed = encryptSocialAccountWriteArgs(args);

  assert.ok(isEncryptedSecret(transformed.data.refreshToken));
  assert.equal(decrypt(transformed.data.refreshToken), "rotated-refresh");
});

test("null, empty, whitespace-only and non-string fields are untouched", () => {
  const args = {
    data: {
      token: null,
      refreshToken: "",
      scope: "   ",
      permissions: { token: "not-a-column" },
    },
  };

  const transformed = encryptSocialAccountWriteArgs(args);
  assert.equal(transformed.data.token, null);
  assert.equal(transformed.data.refreshToken, "");
  assert.deepEqual(transformed.data.permissions, { token: "not-a-column" });
});

test("applying the transform twice does not double-encrypt", () => {
  const once = encryptSocialAccountWriteArgs({ data: { token: "double-check" } });
  const twice = encryptSocialAccountWriteArgs(once);

  assert.equal(twice.data.token, once.data.token);
  assert.equal(decrypt(twice.data.token), "double-check");
  assert.ok(!once.data.token?.startsWith("enc:v1:enc:v1:"));
});

test("the input args object is never mutated", () => {
  const args = { data: { token: "immutable" } };
  const original = args.data.token;

  encryptSocialAccountWriteArgs(args);

  assert.equal(args.data.token, original);
});

test("unchanged args are returned by reference", () => {
  // Cheap no-op detection for the extension: null/empty writes should not
  // allocate a new args tree.
  const args = { data: { token: null, refreshToken: "" } };
  assert.equal(encryptSocialAccountWriteArgs(args), args);
});

test("the Prisma extension applies to a real client", () => {
  const client = withSocialAccountTokenCrypto(new PrismaClient());

  assert.equal(typeof client.socialAccount.create, "function");
  assert.equal(typeof client.socialAccount.updateMany, "function");
  assert.equal(typeof client.socialAccount.findMany, "function");
});
