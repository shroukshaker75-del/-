import { PrismaClient } from "@prisma/client";
import { socialAccountTokenCryptoExtension } from "./social-account-crypto";

/**
 * The client is extended so `SocialAccount.token` / `refreshToken` are
 * encrypted at rest and decrypted on read without any call-site changes. See
 * `social-account-crypto.ts` for the write/read coverage and
 * `token-cipher.ts` for the key handling. Raw scripts that need to see the
 * stored bytes must construct their own `PrismaClient` (the backfill script
 * does exactly that).
 *
 * The result is asserted back to `PrismaClient`: `$extends` returns Prisma's
 * dynamic client type, which omits `$on` (the runtime object does not expose it
 * either). NextAuth's `PrismaAdapter(prisma)` accepts the plain `PrismaClient`
 * type, and nothing in apps/web or apps/worker uses `$on`/`$use`. The extension
 * shadows fields with their existing schema types (`token: string | null`), so
 * the assertion gives up no model typing.
 */
function createPrismaClient(): PrismaClient {
  return new PrismaClient().$extends(socialAccountTokenCryptoExtension) as unknown as PrismaClient;
}

type AppPrismaClient = ReturnType<typeof createPrismaClient>;

const globalForPrisma = globalThis as unknown as {
  prisma: AppPrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export * from "@prisma/client";

/**
 * The only projection of `User` that is allowed to carry the password hash.
 *
 * `User.passwordHash` exists, so any code that spreads a row — a `findUnique`
 * whose result is serialized into a JSON response, a `include: { user: true }`
 * fed straight to `NextResponse.json` — can leak it. That is a whole-account
 * compromise from one careless query, and nothing in the type system stops it,
 * because Prisma's row type happily contains the field.
 *
 * So credential verification is funnelled through `findCredentialsUser`, which
 * returns a narrow shape that is awkward to serialize by accident and has no
 * property spreading of its own. Every other read of `User` should omit the
 * column; `selectPasswordHash` exists to make that omission deliberate rather
 * than incidental.
 */
export const selectPasswordHash = { passwordHash: true } as const;

export interface CredentialsUser {
  id: string;
  email: string;
  passwordHash: string;
  role: string;
  suspendedAt: Date | null;
}

/**
 * Look up a user for password verification. The ONLY place `passwordHash` is
 * read. Returns `null` for a missing user, and for an account that has no
 * password set (Google-only sign-in) so callers cannot fall through to a
 * "no password means anything goes" path.
 *
 * Email is matched case-insensitively by normalising both sides, because the
 * signup form lowercases but a hand-typed address on the Google path may not
 * have been.
 */
export async function findCredentialsUser(email: string): Promise<CredentialsUser | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;

  const row = await prisma.user.findUnique({
    where: { email: normalized },
    select: { id: true, email: true, passwordHash: true, role: true, suspendedAt: true },
  });

  // `email` and `passwordHash` are nullable in the schema, but `findUnique` on a
  // unique email can only match a row where they are set. Checked field by
  // field rather than via a spread, so the narrowing survives into the return
  // type instead of silently widening back to `string | null`.
  if (!row || !row.email || !row.passwordHash) return null;

  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    role: row.role,
    suspendedAt: row.suspendedAt,
  };
}
