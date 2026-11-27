import bcrypt from "bcryptjs";

/**
 * Password hashing.
 *
 * The single place a password is turned into something storable, and the only
 * place one is compared. Everything routes through here so the cost factor, the
 * format and the error handling can never differ between the signup path and
 * the sign-in path — a mismatch there is how "one path hashes and the other
 * compares" bugs get in.
 *
 * Choice of algorithm: bcrypt via bcryptjs (pure JS, so no native build step).
 * bcrypt's cost factor is the knob — `COST` below is the one place to raise it.
 * 10 is bcrypt's library default and ~100ms on typical server hardware, which
 * is a good balance: fast enough that sign-in doesn't feel broken, slow enough
 * that an offline crack of a stolen table is not cheap. Raise it over time —
 * hashes stay valid, only new ones get the higher cost.
 */

const COST = 10;

/** bcrypt truncates at 72 bytes. Reject longer input rather than silently
 *  ignoring the tail, so a user cannot believe their long passphrase adds
 *  entropy that was actually thrown away. */
const MAX_PASSWORD_BYTES = 72;

/** Lower bound. NIST guidance: short passphrases beat complexity rules, but
 *  there still has to be a floor. 8 characters of a memorable passphrase is
 *  far stronger than 8 characters of "P@ssw0rd!". */
const MIN_PASSWORD_LENGTH = 8;

/** Why a password was rejected, or null when it is acceptable. The signup form
 *  surfaces this, so the copy lives next to the rule rather than in a page. */
export type PasswordProblem =
  | "too_short"
  | "too_long"
  | "not_a_string"
  | "empty";

/**
 * Validate a candidate password. Returns a problem code, or `null` when valid.
 *
 * Deliberately checks *type* before length: `password.length` on a non-string
 * is `undefined`, and `undefined < 8` is false, so a null or number would slip
 * past a length-only check and reach bcrypt, which would throw.
 */
export function checkPassword(password: unknown): PasswordProblem | null {
  if (typeof password !== "string") return "not_a_string";
  if (password.length === 0) return "empty";
  if (password.length < MIN_PASSWORD_LENGTH) return "too_short";
  // Measured in bytes, not characters, because that is bcrypt's unit. A short
  // string of multi-byte characters (emoji, accents) can exceed 72 bytes while
  // looking comfortably short.
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) return "too_long";
  return null;
}

/** Human-readable version of {@link checkPassword}, for form errors. */
export function describePasswordProblem(problem: PasswordProblem): string {
  switch (problem) {
    case "not_a_string":
      return "Password is required.";
    case "empty":
      return "Choose a password.";
    case "too_short":
      return `Password must be at least ${MIN_PASSWORD_LENGTH} characters. A short phrase you can remember beats a scrambled word.`;
    case "too_long":
      return `Password must be under ${MAX_PASSWORD_BYTES} bytes.`;
  }
}

/**
 * Hash a password for storage.
 *
 * Only ever call this on a password that passed {@link checkPassword}.
 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

/**
 * Compare a candidate against a stored hash. Never throws.
 *
 * Returns false (rather than propagating) for a malformed hash so that a
 * corrupt row denies access instead of 500-ing the sign-in page. bcryptjs
 * throws on a hash it cannot parse, so the throw is caught deliberately.
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

/**
 * Burn roughly the same time as a real verification.
 *
 * Called when no user matched the email, so that "no such account" and "wrong
 * password" take indistinguishable time. Without it the response time is a
 * reliable account-enumeration oracle: an attacker can discover which emails
 * are registered just by timing the sign-in form.
 *
 * Uses a throwaway hash — the point is the cost, not the result.
 */
const DECOY_HASH = "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

export async function equalizeTiming(): Promise<void> {
  await verifyPassword("decoy-password-never-matches", DECOY_HASH);
}

export const PASSWORD_RULES = {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_BYTES,
} as const;
