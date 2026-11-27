// ─── AI prompt input sanitization ────────────────────────────────────────────
// Every user/DB string that enters an AI prompt passes through these helpers:
// trim, cap length, drop empties. Prevents verbose users or stale rows from
// silently inflating prompt token counts.

/** Default cap for a single free-text field (chars ≈ 4 tokens each). */
const MAX_FIELD_CHARS = 600;

/** Max items kept from any string array fed to a prompt. */
const MAX_ARRAY_ITEMS = 6;

/** Max chars per item in a string array. */
const MAX_ITEM_CHARS = 160;

/** Trim, strip control chars, cap length. Returns null when effectively empty. */
export function sanitizePromptField(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = stripControls(value).trim();
  if (cleaned.length === 0) return null;
  return cleaned.length > MAX_FIELD_CHARS ? cleaned.slice(0, MAX_FIELD_CHARS) : cleaned;
}

/** Sanitize + cap a string array; empty items dropped. */
export function sanitizePromptArray(
  values: unknown,
  maxItems = MAX_ARRAY_ITEMS,
): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => (v.length > MAX_ITEM_CHARS ? v.slice(0, MAX_ITEM_CHARS) : v))
    .slice(0, maxItems);
}

/** Hard cap for long multi-paragraph text (research narratives, descriptions). */
export function capPromptText(value: string, maxChars: number): string {
  return value.length > maxChars ? value.slice(0, maxChars) : value;
}

function stripControls(value: string): string {
  let result = "", inControl = false;
  for (const char of value) {
    if (char.charCodeAt(0) < 32) { if (!inControl) result += " "; inControl = true; }
    else { result += char; inControl = false; }
  }
  return result;
}
