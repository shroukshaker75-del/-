import test from "node:test";
import assert from "node:assert/strict";

// ─── image-factory.test.ts — provider registry / config health ───────────────

const GEMINI_KEY = "test-gemini-key";
const POLLINATIONS_KEY = "test-pollinations-key";

test("provider enum, defaults and key envs are stable", async () => {
  const {
    IMAGE_PROVIDERS,
    DEFAULT_IMAGE_PROVIDER,
    DEFAULT_IMAGE_MODELS,
    IMAGE_PROVIDER_KEY_ENVS,
  } = await import("./image-factory");

  assert.deepEqual(IMAGE_PROVIDERS, ["gemini", "pollinations"]);
  assert.equal(DEFAULT_IMAGE_PROVIDER, "gemini");
  assert.match(DEFAULT_IMAGE_MODELS.gemini, /image/);
  assert.equal(
    DEFAULT_IMAGE_MODELS.pollinations,
    "black-forest-labs/flux.1-schnell",
  );
  assert.equal(IMAGE_PROVIDER_KEY_ENVS.gemini, "GEMINI_API_KEY");
  assert.equal(IMAGE_PROVIDER_KEY_ENVS.pollinations, "POLLINATIONS_API_KEY");
});

test("hasImageProviderConfigured tracks keys for both providers", async () => {
  const { hasImageProviderConfigured } = await import("./image-factory");

  process.env.GEMINI_API_KEY = GEMINI_KEY;
  process.env.POLLINATIONS_API_KEY = POLLINATIONS_KEY;
  assert.equal(hasImageProviderConfigured("gemini"), true);
  assert.equal(hasImageProviderConfigured("pollinations"), true);

  delete process.env.GEMINI_API_KEY;
  delete process.env.POLLINATIONS_API_KEY;
  assert.equal(hasImageProviderConfigured("gemini"), false);
  assert.equal(hasImageProviderConfigured("pollinations"), false);
});

test("getImageGateway resolves the right class per provider", async () => {
  const { getImageGateway } = await import("./image-factory");
  const { PollinationsImageGateway } = await import("./pollinations-image");

  process.env.POLLINATIONS_API_KEY = POLLINATIONS_KEY;
  assert.ok(
    getImageGateway({ provider: "pollinations" }) instanceof
      PollinationsImageGateway,
  );

  delete process.env.POLLINATIONS_API_KEY;
  assert.throws(
    () => getImageGateway({ provider: "pollinations" }),
    /POLLINATIONS_API_KEY is not set/,
  );
});

test("default provider (gemini) without a key throws a clear error", async () => {
  const { getImageGateway } = await import("./image-factory");
  delete process.env.GEMINI_API_KEY;
  assert.throws(() => getImageGateway(), /GEMINI_API_KEY is not set/);
});
