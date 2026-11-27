import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectEngagementSpikes,
  detectRisingSegments,
  TREND_TTL_MS,
  MIN_DATA_POINTS,
  MIN_CONTENT_TYPE_LIFT_PCT,
} from "./scanner";
import type { TrendDataPoint } from "./types";

function dp(
  overrides: Partial<TrendDataPoint> & { publishTargetId: string },
): TrendDataPoint {
  return {
    platform: "INSTAGRAM",
    impressions: 1000,
    likes: 20,
    comments: 5,
    shares: 3,
    clicks: 10,
    snapshotDate: "2026-09-11T00:00:00.000Z",
    ...overrides,
  };
}

describe("Trend TTL", () => {
  it("defaults to 7 days", () => {
    assert.equal(TREND_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  });
});

describe("detectEngagementSpikes", () => {
  it("returns empty if fewer than MIN_DATA_POINTS", () => {
    const pts = Array.from({ length: MIN_DATA_POINTS - 1 }, (_, i) =>
      dp({ publishTargetId: `p${i}` }),
    );
    assert.deepEqual(detectEngagementSpikes(pts), []);
  });

  it("returns empty if no point is above 2× mean", () => {
    const pts = Array.from({ length: 10 }, (_, i) =>
      dp({ publishTargetId: `p${i}`, likes: 10, comments: 2, shares: 1 }),
    );
    assert.deepEqual(detectEngagementSpikes(pts), []);
  });

  it("detects a single spike", () => {
    const normal = { likes: 10, comments: 2, shares: 1, impressions: 1000 };
    const pts = [
      ...Array.from({ length: 9 }, (_, i) =>
        dp({ publishTargetId: `p${i}`, ...normal }),
      ),
      dp({
        publishTargetId: "spike-1",
        likes: 60,
        comments: 20,
        shares: 10,
        impressions: 1000,
      }),
    ];
    const spikes = detectEngagementSpikes(pts);
    assert.equal(spikes.length, 1);
    assert.equal(spikes[0].samplePostIds![0], "spike-1");
    assert.equal(spikes[0].category, "ENGAGEMENT_SPIKE");
    assert.ok(spikes[0].momentumScore > 0);
    assert.ok(new Date(spikes[0].expiresAt).getTime() > Date.now());
  });

  it("deduplicates by publishTargetId", () => {
    const pts = [
      ...Array.from({ length: 4 }, (_, i) =>
        dp({ publishTargetId: `normal-${i}`, likes: 10, comments: 2, shares: 1, impressions: 1000 }),
      ),
      dp({ publishTargetId: "same-1", likes: 80, comments: 30, shares: 10, impressions: 1000 }),
      dp({ publishTargetId: "same-1", likes: 80, comments: 30, shares: 10, impressions: 1000 }),
    ];
    const spikes = detectEngagementSpikes(pts);
    assert.equal(spikes.length, 1);
    assert.equal(spikes[0].samplePostIds!.length, 1);
  });

  it("returns empty if all impressions are zero (mean = 0)", () => {
    const pts = Array.from({ length: MIN_DATA_POINTS }, (_, i) =>
      dp({ publishTargetId: `p${i}`, impressions: 0, likes: 0, comments: 0, shares: 0 }),
    );
    assert.deepEqual(detectEngagementSpikes(pts), []);
  });
});

describe("detectRisingSegments", () => {
  function makeWindow(
    contentType: string,
    count: number,
    avgLikes: number,
  ): TrendDataPoint[] {
    return Array.from({ length: count }, (_, i) =>
      dp({
        publishTargetId: `${contentType}-${i}`,
        contentAssetType: contentType,
        likes: avgLikes,
        comments: 2,
        shares: 1,
        impressions: 1000,
      }),
    );
  }

  it("returns empty if windows have fewer than MIN_DATA_POINTS", () => {
    const current = makeWindow("REEL", MIN_DATA_POINTS - 1, 20);
    const prior = makeWindow("REEL", MIN_DATA_POINTS, 20);
    assert.deepEqual(detectRisingSegments(current, prior), []);
  });

  it("returns empty if lift is below threshold", () => {
    const current = makeWindow("REEL", MIN_DATA_POINTS, 20);
    const prior = makeWindow("REEL", MIN_DATA_POINTS, 20);
    assert.deepEqual(detectRisingSegments(current, prior), []);
  });

  it("detects a content type rise", () => {
    const current = makeWindow("REEL", 10, 40);
    const prior = makeWindow("REEL", 10, 15);
    const trends = detectRisingSegments(current, prior, { liftPct: 25 });
    assert.equal(trends.length, 1);
    assert.equal(trends[0].signal, "REEL");
    assert.equal(trends[0].category, "CONTENT_TYPE_RISE");
    assert.ok(trends[0].volumeDelta! > 25);
    assert.ok(trends[0].momentumScore > 0);
  });

  it("ignores content types present only in current window", () => {
    const current = makeWindow("REEL", 10, 40);
    const prior = makeWindow("CAROUSEL", 10, 15);
    const trends = detectRisingSegments(current, prior, { liftPct: 25 });
    assert.equal(trends.length, 0);
  });

  it("returns empty for empty windows", () => {
    assert.deepEqual(detectRisingSegments([], []), []);
  });

  it("returns empty when prior window mean is zero", () => {
    const current = makeWindow("REEL", MIN_DATA_POINTS, 20);
    const prior = Array.from({ length: MIN_DATA_POINTS }, (_, i) =>
      dp({
        publishTargetId: `REEL-${i}`,
        contentAssetType: "REEL",
        impressions: 1000,
        likes: 0,
        comments: 0,
        shares: 0,
      }),
    );
    assert.deepEqual(detectRisingSegments(current, prior), []);
  });

  it("uses custom groupFn", () => {
    const current = [
      ...makeWindow("REEL", 6, 50),
      ...Array.from({ length: 6 }, (_, i) =>
        dp({
          publishTargetId: `video-${i}`,
          contentAssetType: "REEL",
          platform: "LINKEDIN",
        }),
      ),
    ];
    const prior = [
      ...makeWindow("REEL", 6, 15),
      ...Array.from({ length: 6 }, (_, i) =>
        dp({
          publishTargetId: `video-prev-${i}`,
          contentAssetType: "REEL",
          platform: "LINKEDIN",
        }),
      ),
    ];
    const trends = detectRisingSegments(current, prior, {
      liftPct: 25,
      groupFn: (p) => p.platform ?? "UNKNOWN",
    });
    assert.equal(trends.length, 1);
    assert.equal(trends[0].signal, "INSTAGRAM");
  });
});
