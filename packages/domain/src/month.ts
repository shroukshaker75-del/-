import { z } from "zod";

// ─── Month helpers ("YYYY-MM" everywhere) ─────────────────────────────────────
// Shared by the content-calendar API validation and the UI (Unified Functions
// rule): one definition of a month, its full list of days, its display label
// and of pillar-share parsing. All date math is UTC to avoid off-by-one
// timezone drift between server and client.

/** A real calendar month, "YYYY-MM" (01-12 only — rejects "2026-13", "Sept"). */
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Must be YYYY-MM");

export type Month = z.infer<typeof MonthSchema>;

/** The current UTC month as "YYYY-MM". */
export function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

/** Every day of the month as "YYYY-MM-DD" (leap-year correct via Date). */
export function monthDays(month: string): string[] {
  const [year, monthIndex] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const days: string[] = [];
  for (let day = 1; day <= daysInMonth; day++) {
    days.push(`${month}-${String(day).padStart(2, "0")}`);
  }
  return days;
}

/** "2026-09" → "September 2026" (English month names, UTC-safe). */
export function formatMonthLabel(month: string): string {
  const [year, monthIndex] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthIndex - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Parses a pillar share string into a 0-100 number.
 * Handles "30%", "30 %", "30", "30.5%"; returns 0 for empty/invalid values.
 */
export function parseShareToNumber(share: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(share) ?? /^\s*(\d+(?:\.\d+)?)\s*$/.exec(share);
  if (!match) return 0;
  const value = Number(match[1]);
  if (Number.isNaN(value) || value < 0) return 0;
  return value > 100 ? 100 : value;
}
