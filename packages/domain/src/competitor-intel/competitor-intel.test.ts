import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ContentTypesSchema,
  CompetitorSnapshotDataSchema,
  PostingFrequencySchema,
  tidySnapshot,
} from "./types";
import { BuildCompetitorAnalysisPrompt, isBareSnapshot } from "./scanner";

describe("Competitor snapshot type validation", () => {
  it("accepts a full valid snapshot", () => {
    const parsed = CompetitorSnapshotDataSchema.safeParse({
      platform: "website",
      postingFrequency: { postsPerWeek: 5, period: "weekly", source: "inferred" },
      contentTypes: [{ type: "educational", percentage: 70, examples: ["blog"] }],
      topPosts: [{ title: "Post", url: "https://x.test", type: "blog", engagement: 12, date: "2026-09-01" }],
      engagement: { followers: 1000, likes: 50, comments: 4, shares: 2, growthRate: 3.1 },
      products: [{ name: "SaaS", description: "d", priceRange: "$10/mo" }],
      pricing: { model: "subscription", range: "$5–$50", tiers: ["free", "pro"] },
      offers: [{ type: "free trial", description: "14 days", estimatedValue: "$20" }],
      messaging: { themes: ["simplicity"], tone: "friendly", keyMessages: ["Less"] },
      themes: { emerging: ["AI"], consistent: ["simple"], trending: ["case studies"] },
      aiInsight: { text: "Competitor A is posting 5x/week and 70% of their successful content is educational." },
      confidence: 0.8,
    });
    assert.equal(parsed.success, true);
  });

  it("accepts a bare intro-level snapshot (valid but empty)", () => {
    const parsed = CompetitorSnapshotDataSchema.safeParse({});
    assert.equal(parsed.success, true);
  });

  it("rejects percentage above 100", () => {
    const parsed = CompetitorSnapshotDataSchema.safeParse({
      contentTypes: [{ type: "x", percentage: 101 }],
    });
    assert.equal(parsed.success, false);
  });

  it("rejects aiInsight without text", () => {
    const parsed = CompetitorSnapshotDataSchema.safeParse({ aiInsight: {} });
    assert.equal(parsed.success, false);
  });
});

describe("PostingFrequency", () => {
  it("accepts a complete frequency", () => {
    assert.equal(PostingFrequencySchema.safeParse({ postsPerWeek: 5, period: "weekly", source: "site" }).success, true);
  });
  it("accepts nulls throughout", () => {
    assert.equal(PostingFrequencySchema.safeParse({ postsPerWeek: null, period: null, source: null }).success, true);
  });
});

describe("ContentTypesSchema", () => {
  it("requires type and percentage", () => {
    assert.equal(ContentTypesSchema.safeParse([{ type: "educational", percentage: 5 }]).success, true);
    assert.equal(ContentTypesSchema.safeParse([{ percentage: 5 }]).success, false);
  });
});

describe("tidySnapshot", () => {
  it("converts empty arrays to null", () => {
    const out = tidySnapshot({ contentTypes: [], postingFrequency: undefined });
    assert.equal(out.contentTypes, null);
    assert.equal(out.postingFrequency, undefined);
  });
  it("keeps a populated value", () => {
    const out = tidySnapshot({ products: [{ name: "x" }], postingFrequency: null });
    assert.equal(out.products?.length, 1);
    assert.equal(out.postingFrequency, null);
  });
});

describe("isBareSnapshot", () => {
  it("true for an empty snapshot", () => {
    assert.equal(isBareSnapshot({}), true);
  });
  it("false when aiInsight present", () => {
    assert.equal(isBareSnapshot({ aiInsight: { text: "something" } }), false);
  });
  it("false when products present", () => {
    assert.equal(isBareSnapshot({ products: [{ name: "x" }] }), false);
  });
});

describe("BuildCompetitorAnalysisPrompt", () => {
  it("includes competitor name, website, and scraped text", () => {
    const prompt = BuildCompetitorAnalysisPrompt({
      name: "Acme",
      websiteUrl: "https://acme.test",
      scrapedText: "We sell widgets",
    });
    assert.match(prompt, /Acme/);
    assert.match(prompt, /https:\/\/acme\.test/);
    assert.match(prompt, /We sell widgets/);
  });
  it("handles missing website and social cleanly", () => {
    const prompt = BuildCompetitorAnalysisPrompt({ name: "Acme", websiteUrl: null });
    assert.match(prompt, /none provided/);
    assert.match(prompt, /\(no page text\)/);
  });
  it("truncates overly long scraped text", () => {
    const long = "x".repeat(20_000);
    const prompt = BuildCompetitorAnalysisPrompt({ name: "A", websiteUrl: null, scrapedText: long });
    assert.ok(prompt.length < 10_000);
  });
  it("serializes social accounts and known products", () => {
    const prompt = BuildCompetitorAnalysisPrompt({
      name: "A",
      websiteUrl: null,
      socialAccounts: { instagram: "@acme" },
      knownProducts: [{ name: "widget" }],
    });
    assert.match(prompt, /instagram: @acme/);
    assert.match(prompt, /widget/);
  });
});