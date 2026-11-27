import test from "node:test";
import assert from "node:assert/strict";
import {
  PLATFORM_DAILY_CAPS,
  WARMUP_DURATION_DAYS,
  WarmupActionSchema,
  buildWarmupPlan,
  buildWarmupTaskRows,
  warmupDailyCap,
  warmupRampSummary,
} from "./warmup";

// ─── social/warmup.test.ts — per-platform 14-day plans, caps, actions ───────

const PLATFORMS = Object.keys(PLATFORM_DAILY_CAPS);

test("every platform gets a 14-day plan with its own cap ramp", () => {
  assert.equal(PLATFORMS.length, 8);
  for (const p of PLATFORMS) {
    const plan = buildWarmupPlan(p);
    assert.equal(plan.length, WARMUP_DURATION_DAYS, `plan length for ${p}`);
    const [early, mid, late] = PLATFORM_DAILY_CAPS[p];
    assert.equal(plan[0].maxPosts, early, `day-1 cap for ${p}`);
    assert.equal(plan[6].maxPosts, mid, `day-7 cap for ${p}`);
    assert.equal(plan[13].maxPosts, late, `day-14 cap for ${p}`);
    assert.equal(warmupDailyCap(1, p), early);
    assert.equal(warmupDailyCap(7, p), mid);
    assert.equal(warmupDailyCap(14, p), late);
  }
});

test("strict platforms ramp slower than reply-first platforms", () => {
  assert.ok(warmupDailyCap(5, "YOUTUBE") < warmupDailyCap(5, "X"));
  assert.ok(warmupDailyCap(5, "LINKEDIN") < warmupDailyCap(5, "THREADS"));
  assert.equal(warmupDailyCap(1), 1, "unknown platform falls back to 1/2/3");
  assert.equal(warmupDailyCap(10), 3);
});

test("day-1 tasks are platform-specific, not generic", () => {
  const day1 = new Map(PLATFORMS.map((p) => [p, buildWarmupPlan(p)[0].tasks.map((t) => t.taskKey)]));
  // Spot-check signature tasks per platform.
  assert.ok(day1.get("TIKTOK")!.includes("WATCH_FYP"));
  assert.ok(day1.get("FACEBOOK")!.includes("COMPLETE_PAGE"));
  assert.ok(day1.get("LINKEDIN")!.includes("COMPLETE_PAGE"));
  assert.ok(day1.get("X")!.includes("SCROLL_15"));
  assert.ok(day1.get("SNAPCHAT")!.includes("SPOTLIGHT_15"));
  assert.ok(day1.get("YOUTUBE")!.includes("COMPLETE_CHANNEL"));
  // At least TikTok vs LinkedIn day-1 sets differ.
  assert.notDeepEqual(day1.get("TIKTOK"), day1.get("LINKEDIN"));
});

test("post tasks match the daily cap and count as posts", () => {
  for (const p of PLATFORMS) {
    const plan = buildWarmupPlan(p);
    for (const day of plan) {
      const posts = day.tasks.filter((t) => t.countsAsPost);
      assert.equal(posts.length, day.maxPosts, `${p} day ${day.day}: posts == cap`);
    }
  }
  const rows = buildWarmupTaskRows("TIKTOK");
  assert.ok(rows.length > WARMUP_DURATION_DAYS);
  assert.ok(rows.every((r) => r.day >= 1 && r.day <= WARMUP_DURATION_DAYS));
});

test("ramp summary names each platform's limits", () => {
  assert.ok(warmupRampSummary("YOUTUBE").includes("1/day"));
  assert.ok(warmupRampSummary("X").includes("5/day"));
});

test("WarmupActionSchema accepts all actions and requires day+taskKey only at the route layer", () => {
  for (const action of [
    "enable",
    "disable",
    "start",
    "skip",
    "complete_task",
    "uncomplete_task",
    "reset",
    "advance_day",
  ] as const) {
    assert.equal(WarmupActionSchema.safeParse({ action }).success, true, action);
  }
  assert.equal(WarmupActionSchema.safeParse({ action: "dance" }).success, false);
});
