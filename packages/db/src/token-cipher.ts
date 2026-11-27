import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * At-rest encryption for provider credentials (`SocialAccount.token`,
 * `SocialAccount.refreshToken`).
 *
 * These are bearer credentials: a leaked access token lets anyone post as the
 * customer, and a leaked refresh token lets them keep doing it after the access
 * token expires. A database dump, a backup copied to a laptop, or a `SELECT *`
 * in a log aggregator is therefore an account-takeover event, not just a data
 * exposure. The columns stay `String?` in Prisma so no migration is needed;
 * the value stored in them is AES-256-GCM ciphertext with a version prefix.
 *
 * Format: `enc:v1:<base64 iv>.<base64 authTag>.<base64 ciphertext>`
 *
 * The prefix doubles as the migration marker. Rows written before this module
 * existed have no prefix, so `decryptSecret` passes them through untouched and
 * the backfill script (scripts/encrypt-social-tokens.ts) can find and upgrade
 * them without a schema change. Values that already carry the prefix are
 * returned unchanged by `encryptSecret`, which makes writes idempotent and
 * makes retrying a half-finished backfill safe.
 *
 * Key handling is LAZY on purpose. `next build` imports this module while
 * collecting page data in an environment that may not have runtime secrets —
 * throwing at import time would break the build instead of the request. The
 * first encrypt/decrypt in production without a key throws a clear error
 * instead.
 */

export const TOKEN_CIPHER_PREFIX = "enc:v1:";

const CIPHER = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12; // GCM standard nonce length
const AUTH_TAG_BYTES = 16;

/** Used only outside production when no signing secret is configured at all. */
const DEV_FALLBACK_SECRET = "ai-marketing-os-dev-token-key";

/**
 * Fixed HKDF info string. Changing it changes every derived key, so don't.
 * It namespaces the derived key to this purpose, so a dev secret shared with
 * OAuth state signing does not produce the same bytes for both uses.
 */
const HKDF_INFO = "ai-marketing-os/social-account-token/v1";

const MISSING_KEY_MESSAGE =
  "TOKEN_ENCRYPTION_KEY is required in production: social account tokens cannot be encrypted or decrypted without it. " +
  'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Accept the key as 64 hex characters or standard base64 decoding to exactly
 * 32 bytes. Base64 is validated canonically (re-encoded and compared) because
 * `Buffer.from(..., "base64")` silently drops invalid characters, which would
 * turn a typo into a shorter, valid-looking key.
 */
function decodeConfiguredKey(raw: string): Buffer {
  const trimmed = raw.trim();

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  const unpadded = trimmed.replace(/=+$/, "");
  if (/^[A-Za-z0-9+/]+$/.test(unpadded)) {
    const padded = unpadded + "=".repeat((4 - (unpadded.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64");
    if (decoded.length === KEY_BYTES && decoded.toString("base64").replace(/=+$/, "") === unpadded) {
      return decoded;
    }
  }

  throw new Error(
    `TOKEN_ENCRYPTION_KEY must decode to exactly ${KEY_BYTES} bytes, as base64 or hex. ` +
      'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"',
  );
}

/**
 * Dev-only deterministic key: the same secret must produce the same key on the
 * next process start, otherwise every restart makes the local database
 * unreadable. HKDF with a fixed info/salt gives that determinism while keeping
 * the derived key distinct from other uses of the same secret.
 */
function deriveDevKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.alloc(0), Buffer.from(HKDF_INFO, "utf8"), KEY_BYTES),
  );
}

function resolveKey(): Buffer {
  const configured = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (configured) return decodeConfiguredKey(configured);

  if (process.env.NODE_ENV === "production") {
    throw new Error(MISSING_KEY_MESSAGE);
  }

  const secret = process.env.OAUTH_STATE_SECRET || process.env.NEXTAUTH_SECRET || DEV_FALLBACK_SECRET;
  return deriveDevKey(secret);
}

export function isEncryptedSecret(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith(TOKEN_CIPHER_PREFIX) &&
    value.length > TOKEN_CIPHER_PREFIX.length
  );
}

/**
 * Encrypt a credential for storage. Deliberately lenient about the input shape
 * so callers can hand it a nullable Prisma field without branching:
 *
 *   - null / undefined  → returned as null (column stays empty)
 *   - ""                → returned unchanged
 *   - whitespace only   → returned unchanged (never a usable token)
 *   - already prefixed  → returned unchanged (idempotent; no double encryption)
 */
export function encryptSecret(value: string | null | undefined): string | null {
  if (value == null) return null;
  if (value.trim() === "") return value;
  if (isEncryptedSecret(value)) return value;

  const key = resolveKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${TOKEN_CIPHER_PREFIX}${iv.toString("base64")}.${authTag.toString("base64")}.${ciphertext.toString("base64")}`;
}

function decryptError(detail: string): Error {
  return new Error(`token decrypt failed: ${detail}`);
}

function decodeSegment(segment: string, label: string): Buffer {
  if (segment.length === 0 || segment.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(segment)) {
    throw decryptError(`malformed ${label} segment`);
  }
  return Buffer.from(segment, "base64");
}

/**
 * Decrypt a stored credential.
 *
 *   - null / undefined / ""            → returned unchanged
 *   - no prefix (legacy plaintext row) → returned as-is, so pre-backfill rows
 *                                        keep working during rollout
 *   - prefixed but tampered/wrong key  → THROWS. Returning garbage would turn a
 *                                        corrupted ciphertext into an auth
 *                                        failure at the provider, which is much
 *                                        harder to diagnose than a local error.
 */
export function decryptSecret(value: string | null | undefined): string | null {
  if (value == null) return null;
  if (!isEncryptedSecret(value)) return value;

  // Resolve before parsing so a production deployment with no key fails with
  // the "TOKEN_ENCRYPTION_KEY is required" message rather than a format error.
  const key = resolveKey();

  const payload = value.slice(TOKEN_CIPHER_PREFIX.length);
  const parts = payload.split(".");
  if (parts.length !== 3) {
    throw decryptError("malformed ciphertext (expected iv.tag.ciphertext)");
  }

  const [ivPart, tagPart, ciphertextPart] = parts;
  const iv = decodeSegment(ivPart, "iv");
  const authTag = decodeSegment(tagPart, "auth tag");
  if (iv.length !== IV_BYTES) throw decryptError(`malformed iv (expected ${IV_BYTES} bytes)`);
  if (authTag.length !== AUTH_TAG_BYTES) throw decryptError(`malformed auth tag (expected ${AUTH_TAG_BYTES} bytes)`);

  const ciphertext = ciphertextPart === "" ? Buffer.alloc(0) : decodeSegment(ciphertextPart, "ciphertext");

  try {
    const decipher = createDecipheriv(CIPHER, key, iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (error) {
    throw decryptError(
      `ciphertext is corrupted or was encrypted with a different key (${errorMessage(error)})`,
    );
  }
}

/**
 * Diagnostics only — safe to call from health checks, logs, and startup
 * banners. Never throws; in particular it returns false rather than crashing
 * when a production process starts without TOKEN_ENCRYPTION_KEY.
 */
export function tokenCipherReady(): boolean {
  try {
    resolveKey();
    return true;
  } catch {
    return false;
  }
}
