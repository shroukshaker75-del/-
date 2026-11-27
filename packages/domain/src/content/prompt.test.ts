import test from "node:test";
import assert from "node:assert/strict";
import { TYPE_LABELS } from "./catalog";
import { buildContentFactoryPrompt, buildContentPrompt } from "./prompt";

// ─── prompt.test.ts — brief sanitization, labels, JSON shape, products ───────

const PILLARS = ["Education", "Product", "Social Proof"];

const SINGLE_LAYERS = {
  brief: "launch our new slim wallet",
  type: "TIKTOK_SCRIPT",
  tone: "GEN_Z",
  pillars: PILLARS,
};

test("single prompt contains THE BRIEF section with the brief text", () => {
  const prompt = buildContentPrompt(SINGLE_LAYERS);
  assert.ok(prompt.includes("=== THE BRIEF ==="));
  assert.ok(prompt.includes("launch our new slim wallet"));
});

test("single prompt sanitizes the brief (control chars stripped)", () => {
  const prompt = buildContentPrompt({
    ...SINGLE_LAYERS,
    brief: "launch our\u0000slim wallet",
  });
  assert.ok(prompt.includes("launch our slim wallet"));
});

test("single prompt uses the type label, not the raw enum token", () => {
  const prompt = buildContentPrompt(SINGLE_LAYERS);
  assert.ok(prompt.includes(TYPE_LABELS.TIKTOK_SCRIPT));
  assert.ok(
    !prompt.includes("Write one TIKTOK_SCRIPT asset"),
    "task line must use the human-readable label",
  );
});

test("single prompt states the JSON shape with optional meta", () => {
  const prompt = buildContentPrompt(SINGLE_LAYERS);
  assert.ok(prompt.includes("EXACTLY"));
  assert.ok(prompt.includes('"meta" optional'));
});

test("single prompt includes productName when set", () => {
  const prompt = buildContentPrompt({ ...SINGLE_LAYERS, productName: "Slim Wallet Pro" });
  assert.ok(prompt.includes('The product/service in focus is "Slim Wallet Pro".'));
  assert.ok(prompt.includes("Focus on the product: Slim Wallet Pro"));
});

const FACTORY_LAYERS = {
  brief: "New product launch for the slim leather wallet",
  types: ["TIKTOK_SCRIPT", "EMAIL", "AD_COPY"],
  tone: "PROFESSIONAL",
  pillars: PILLARS,
};

test("factory prompt lists each requested type with its label, numbered", () => {
  const prompt = buildContentFactoryPrompt(FACTORY_LAYERS);
  assert.ok(prompt.includes(`1. ${TYPE_LABELS.TIKTOK_SCRIPT}`));
  assert.ok(prompt.includes(`2. ${TYPE_LABELS.EMAIL}`));
  assert.ok(prompt.includes(`3. ${TYPE_LABELS.AD_COPY}`));
});

test("factory prompt includes the products section when products are provided", () => {
  const prompt = buildContentFactoryPrompt({
    ...FACTORY_LAYERS,
    products: [{ name: "Slim Wallet", description: "Full-grain leather, RFID-blocking." }],
  });
  assert.ok(prompt.includes("=== PRODUCTS / SERVICES"));
  assert.ok(prompt.includes("Slim Wallet"));
  assert.ok(prompt.includes("RFID-blocking"));
});

test("factory prompt omits the products section when absent", () => {
  const prompt = buildContentFactoryPrompt(FACTORY_LAYERS);
  assert.ok(!prompt.includes("=== PRODUCTS / SERVICES"));
});
