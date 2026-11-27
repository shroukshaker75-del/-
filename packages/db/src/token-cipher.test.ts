import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  TOKEN_CIPHER_PREFIX,
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  tokenCipherReady,
} from "./token-cipher";

// ─── token-cipher.test.ts — the at-rest credential contract ─────────────────
// SocialAccount tokens are bearer credentials: a leaked row is account
// takeover. These tests pin the properties the Prisma extension relies on:
// round-trip, idempotent writes (no double encryption), legacy plaintext
// pass-through during rollout, and loud failure for tampered ciphertext or a
// missing production key. Key resolution is lazy, so this file can set
// NODE_ENV=production after importing the module — the import itself must not
// throw (a `next build` without runtime secrets must still succeed).

const ORIGINAL_ENV = {
  NODE_ENV: process.env.NODE_ENV,
  TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
  OAUTH_STATE_SECRET: process.env.OAUTH_STATE_SECRET,
  NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
};

const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");

function restore(key: keyof typeof ORIGINAL_ENV): void {
  const value = ORIGINAL_ENV[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

beforeEach(() => {
  // Keep every test on the deterministic dev path unless it opts into a key.
  process.env.NODE_ENV = "test";
  delete process.env.TOKEN_ENCRYPTION_KEY;
  delete process.env.OAUTH_STATE_SECRET;
  delete process.env.NEXTAUTH_SECRET;
});

afterEach(() => {
  (Object.keys(ORIGINAL_ENV) as Array<keyof typeof ORIGINAL_ENV>).forEach(restore);
});

test("round-trips a token", () => {
  const plaintext = "ya29.a0AfH6SMB-example-access-token";
  const encrypted = encryptSecret(plaintext);

  assert.notEqual(encrypted, plaintext);
  assert.ok(encrypted?.startsWith(TOKEN_CIPHER_PREFIX));
  assert.equal(decryptSecret(encrypted), plaintext);
});

test("round-trips unicode and long values", () => {
  const values = ["clé-🔐-токен", "x".repeat(8192), JSON.stringify({ access_token: "abc", scope: "a,b" })];
  for (const value of values) {
    assert.equal(decryptSecret(encryptSecret(value)), value);
  }
});

test("null, undefined, empty and whitespace-only values are left alone", () => {
  assert.equal(encryptSecret(null), null);
  assert.equal(encryptSecret(undefined), null);
  assert.equal(encryptSecret(""), "");
  assert.equal(encryptSecret("   "), "   ");

  assert.equal(decryptSecret(null), null);
  assert.equal(decryptSecret(undefined), null);
  assert.equal(decryptSecret(""), "");
  assert.equal(decryptSecret("   "), "   ");
});

test("ciphertext uses the documented iv.tag.ciphertext layout", () => {
  const encrypted = encryptSecret("layout-check");
  assert.ok(encrypted);

  const parts = encrypted.slice(TOKEN_CIPHER_PREFIX.length).split(".");
  assert.equal(parts.length, 3);
  assert.equal(Buffer.from(parts[0], "base64").length, 12, "GCM nonce must be 12 bytes");
  assert.equal(Buffer.from(parts[1], "base64").length, 16, "GCM auth tag must be 16 bytes");
  assert.ok(Buffer.from(parts[2], "base64").length > 0);
});

test("uses a fresh IV per encryption but decrypts both", () => {
  const first = encryptSecret("same-plaintext");
  const second = encryptSecret("same-plaintext");

  assert.notEqual(first, second, "identical ciphertext would leak equality");
  assert.equal(decryptSecret(first), "same-plaintext");
  assert.equal(decryptSecret(second), "same-plaintext");
});

test("encryption is idempotent — no double prefixing", () => {
  const once = encryptSecret("idempotent-token");
  const twice = encryptSecret(once);

  assert.equal(twice, once);
  assert.equal(decryptSecret(twice), "idempotent-token");
  assert.ok(!once?.startsWith(`${TOKEN_CIPHER_PREFIX}${TOKEN_CIPHER_PREFIX}`));
});

test("legacy plaintext rows pass through unchanged", () => {
  // Rows written before the backfill have no prefix; they must keep working
  // until the backfill runs.
  assert.equal(decryptSecret("legacy-plaintext-token"), "legacy-plaintext-token");
  assert.equal(isEncryptedSecret("legacy-plaintext-token"), false);
  assert.equal(isEncryptedSecret(TOKEN_CIPHER_PREFIX), false);
});

test("a tampered auth tag fails loudly", () => {
  const encrypted = encryptSecret("tamper-me");
  assert.ok(encrypted);

  const [iv, tag, ciphertext] = encrypted.slice(TOKEN_CIPHER_PREFIX.length).split(".");
  const tagBytes = Buffer.from(tag, "base64");
  tagBytes[0] ^= 0xff;
  const tampered = `${TOKEN_CIPHER_PREFIX}${iv}.${tagBytes.toString("base64")}.${ciphertext}`;

  assert.throws(() => decryptSecret(tampered), /token decrypt failed/);
});

test("tampered ciphertext fails loudly instead of returning garbage", () => {
  const encrypted = encryptSecret("tamper-me-too");
  assert.ok(encrypted);

  const [iv, tag, ciphertext] = encrypted.slice(TOKEN_CIPHER_PREFIX.length).split(".");
  const bytes = Buffer.from(ciphertext, "base64");
  bytes[0] ^= 0xff;
  const tampered = `${TOKEN_CIPHER_PREFIX}${iv}.${tag}.${bytes.toString("base64")}`;

  assert.throws(() => decryptSecret(tampered), /token decrypt failed/);
});

test("decrypting with a different key fails loudly", () => {
  process.env.TOKEN_ENCRYPTION_KEY = KEY_A;
  const encrypted = encryptSecret("key-scoped-token");

  process.env.TOKEN_ENCRYPTION_KEY = KEY_B;
  assert.throws(() => decryptSecret(encrypted), /token decrypt failed/);
});

test("malformed prefixed payloads are rejected", () => {
  assert.throws(() => decryptSecret(`${TOKEN_CIPHER_PREFIX}not-a-payload`), /token decrypt failed: malformed/);
  assert.throws(() => decryptSecret(`${TOKEN_CIPHER_PREFIX}aaa.bbb.ccc`), /token decrypt failed/);
});

test("base64 and hex encodings of the same 32 bytes are equivalent", () => {
  const raw = Buffer.alloc(32, 7);
  process.env.TOKEN_ENCRYPTION_KEY = raw.toString("base64");
  const encrypted = encryptSecret("encoding-equivalence");

  process.env.TOKEN_ENCRYPTION_KEY = raw.toString("hex");
  assert.equal(decryptSecret(encrypted), "encoding-equivalence");
});

test("production without a key throws lazily on use, not at import", () => {
  process.env.NODE_ENV = "production";
  delete process.env.TOKEN_ENCRYPTION_KEY;

  assert.equal(tokenCipherReady(), false);
  assert.throws(() => encryptSecret("nope"), /TOKEN_ENCRYPTION_KEY is required in production/);
  assert.throws(() => decryptSecret(`${TOKEN_CIPHER_PREFIX}aaaa.bbbb.cccc`), /TOKEN_ENCRYPTION_KEY is required in production/);

  // Legacy plaintext still reads without a key (staged rollout before backfill).
  assert.equal(decryptSecret("legacy-plaintext"), "legacy-plaintext");
});

test("an invalid configured key is rejected instead of silently ignored", () => {
  process.env.TOKEN_ENCRYPTION_KEY = "too-short-to-be-a-key";

  assert.equal(tokenCipherReady(), false);
  assert.throws(() => encryptSecret("nope"), /TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes/);
});

test("tokenCipherReady reports the dev fallback and explicit keys as ready", () => {
  assert.equal(tokenCipherReady(), true, "dev derives a fallback key");

  process.env.TOKEN_ENCRYPTION_KEY = KEY_A;
  assert.equal(tokenCipherReady(), true);
});
