import { Prisma, PrismaClient } from "@prisma/client";
import { decryptSecret, encryptSecret } from "./token-cipher";

/**
 * Transparent encryption for `SocialAccount.token` / `refreshToken`.
 *
 * Both apps import the shared client from `packages/db/src/index.ts`, so a
 * Prisma client extension on that singleton covers every reader and writer
 * without touching a single call site:
 *
 *   - writes encrypt `data.token` / `data.refreshToken` on create, update,
 *     upsert (both halves), updateMany and createMany
 *   - reads decrypt the same fields via a result extension, so callers still
 *     receive a usable bearer token and can keep comparing it to `""`, calling
 *     `.trim()`, and handing it to provider SDKs
 *
 * The database only ever sees `enc:v1:…`. Any code that bypasses this module
 * (raw SQL, another PrismaClient, `$queryRaw`) sees ciphertext and MUST NOT be
 * added without going through `token-cipher`.
 *
 * Deliberately dependency-free of app code: packages/db is imported by the
 * worker, the web app, and scripts, so this file may only depend on
 * `@prisma/client` and `node:crypto`.
 */

const TOKEN_FIELDS = ["token", "refreshToken"] as const;

/**
 * Encrypts the token fields present on one `data` object. Returns the same
 * reference when nothing changed (null/empty/whitespace/already-encrypted), so
 * callers can cheaply detect a no-op. Never mutates the input: Prisma args can
 * be reused by callers and mutation would be a surprising side effect.
 */
function encryptRecord<T>(record: T): T {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return record;

  const source = record as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;

  for (const field of TOKEN_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(source, field)) continue;

    const value = source[field];
    // Scalar filter/wrapper objects (`{ set: ... }`) are intentionally left
    // alone: only plain strings carry a credential.
    if (typeof value !== "string") continue;

    const encrypted = encryptSecret(value);
    if (encrypted === null || encrypted === value) continue;

    next ??= { ...source };
    next[field] = encrypted;
  }

  return (next ?? record) as T;
}

/** `createMany` / `updateMany` take an array of data objects. */
function encryptData<T>(data: T): T {
  if (!Array.isArray(data)) return encryptRecord(data);

  let changed = false;
  const encrypted = data.map((entry) => {
    const result = encryptRecord(entry);
    if (result !== entry) changed = true;
    return result;
  });

  return (changed ? encrypted : data) as T;
}

/**
 * Pure transform for SocialAccount write args.
 *
 * Handles the shapes used by this codebase:
 *   create({ data })
 *   update({ where, data })
 *   upsert({ where, create, update })
 *   createMany({ data: [...] })
 *   updateMany({ where, data })   // data may also be an array
 *
 * Safe to apply twice: `encryptSecret` returns already-prefixed values
 * unchanged, so a retried write or a double-applied extension cannot create
 * `enc:v1:enc:v1:…`.
 */
export function encryptSocialAccountWriteArgs<T>(args: T): T {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return args;

  const source = args as Record<string, unknown>;
  const next: Record<string, unknown> = { ...source };
  let changed = false;

  if (Object.prototype.hasOwnProperty.call(source, "data")) {
    const data = encryptData(source.data);
    if (data !== source.data) {
      next.data = data;
      changed = true;
    }
  }

  // upsert carries two complete data objects; encrypt both.
  if (Object.prototype.hasOwnProperty.call(source, "create")) {
    const create = encryptRecord(source.create);
    if (create !== source.create) {
      next.create = create;
      changed = true;
    }
  }

  if (Object.prototype.hasOwnProperty.call(source, "update")) {
    const update = encryptRecord(source.update);
    if (update !== source.update) {
      next.update = update;
      changed = true;
    }
  }

  return (changed ? next : args) as T;
}

/**
 * Prisma client extension. Read side uses `result` rather than `query` so
 * decryption happens lazily on field access (Prisma computes result fields on
 * access), is applied to nested results, and is skipped entirely for queries
 * that do not select the token columns.
 */
export const socialAccountTokenCryptoExtension = Prisma.defineExtension({
  name: "socialAccountTokenCrypto",
  query: {
    socialAccount: {
      create({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
      createMany({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
      createManyAndReturn({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
      update({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
      updateMany({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
      updateManyAndReturn({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
      upsert({ args, query }) {
        return query(encryptSocialAccountWriteArgs(args));
      },
    },
  },
  result: {
    socialAccount: {
      // Shadowing an existing scalar field is supported (Prisma ≥ 4.9): the
      // getter computes from the raw column and callers see plaintext.
      token: {
        needs: { token: true },
        compute({ token }) {
          return decryptSecret(token);
        },
      },
      refreshToken: {
        needs: { refreshToken: true },
        compute({ refreshToken }) {
          return decryptSecret(refreshToken);
        },
      },
    },
  },
});

/**
 * Wrap any Prisma client with the SocialAccount crypto extension. The shared
 * singleton in `./index.ts` is wrapped once; tests and one-off raw scripts can
 * opt in explicitly.
 */
export function withSocialAccountTokenCrypto<T extends PrismaClient>(client: T) {
  return client.$extends(socialAccountTokenCryptoExtension);
}
