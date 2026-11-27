/**
 * `BusinessBrain.productsServices` is a JSON array of plain strings, while the
 * products/services pages read the `Product`/`Service` tables. Nothing bridged
 * the two, so a name typed during onboarding had to be retyped by hand to get a
 * price, a margin or an ad budget against it.
 *
 * These helpers are the single definition of "is this the same product?", used
 * by the onboarding promotion, the manual import endpoint and the backfill
 * script so no two paths can disagree about what counts as a duplicate.
 *
 * Deliberately free of Next.js and Prisma imports: the backfill script runs
 * under plain tsx, where `next/server` and the `@/` alias do not resolve.
 */

/** Longest name `ProductInputSchema` accepts; onboarding allows 300. */
export const MAX_PRODUCT_NAME = 200;

/**
 * Comparison key for a product name: trimmed, inner whitespace collapsed,
 * case-insensitive. "website builder service " and "Website  Builder Service"
 * are the same product — onboarding leaves trailing spaces and users retype
 * names in whatever casing they like.
 */
export function normalizeProductName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * The clean, de-duplicated, display-ready names from a brain's
 * `productsServices` JSON. Tolerates the field being null, or holding anything
 * other than strings, because two independent flows write it (the onboarding
 * form and the AI interviewer).
 */
export function extractBrainProductNames(productsServices: unknown): string[] {
  if (!Array.isArray(productsServices)) return [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of productsServices) {
    if (typeof item !== "string") continue;
    const name = item.trim().replace(/\s+/g, " ");
    if (name.length === 0) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/**
 * Onboarding names with no catalog row yet — what the import panel offers.
 * Matching is case- and whitespace-insensitive, so a reworded name correctly
 * shows up as new rather than silently matching an old row.
 */
export function missingBrainProductNames(
  productsServices: unknown,
  existingNames: readonly string[],
): string[] {
  const taken = new Set(existingNames.map(normalizeProductName));
  return extractBrainProductNames(productsServices).filter(
    (name) => !taken.has(normalizeProductName(name)),
  );
}

/**
 * Clamp a name to what the Product schema accepts. Onboarding permits 300
 * characters and Product permits 200; truncating beats dropping the row, since
 * a silently missing product is the exact failure this bridge exists to remove.
 */
export function clampProductName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  return clean.length > MAX_PRODUCT_NAME
    ? clean.slice(0, MAX_PRODUCT_NAME)
    : clean;
}
