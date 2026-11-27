import test from "node:test";
import assert from "node:assert/strict";
import { MonthSchema, formatMonthLabel, monthDays, parseShareToNumber } from "./month";

// ─── month.test.ts — MonthSchema, monthDays, label, share parsing ───────────

test("MonthSchema rejects invalid months", () => {
  assert.equal(MonthSchema.safeParse("2026-13").success, false);
  assert.equal(MonthSchema.safeParse("Sept").success, false);
  assert.equal(MonthSchema.safeParse("2026/09").success, false);
});

test("MonthSchema accepts a real month", () => {
  assert.equal(MonthSchema.safeParse("2026-09").success, true);
});

test("monthDays returns every day of the month (leap-year correct)", () => {
  const leap = monthDays("2028-02");
  assert.equal(leap.length, 29);
  assert.equal(leap[leap.length - 1], "2028-02-29");

  assert.equal(monthDays("2026-09").length, 30);
});

test("formatMonthLabel renders the English month name + year", () => {
  assert.equal(formatMonthLabel("2026-09"), "September 2026");
});

test("parseShareToNumber handles %, bare numbers, caps and garbage", () => {
  assert.equal(parseShareToNumber("40%"), 40);
  assert.equal(parseShareToNumber("30"), 30);
  assert.equal(parseShareToNumber("30.5 %"), 30.5);
  assert.equal(parseShareToNumber("150%"), 100);
  assert.equal(parseShareToNumber("abc"), 0);
  assert.equal(parseShareToNumber(""), 0);
});
