import test from "node:test";
import assert from "node:assert/strict";
import {
  ContentError,
  runContentAsset,
  runContentFactory,
  type ContentGenerateStructuredOutput,
} from "./engine";
import type { ContentAssetCore } from "./types";
import type { AssetType } from "./catalog";

// ─── engine.test.ts — repair pass and failure semantics ─────────────────────

const PILLARS = ["Education", "Product", "Social Proof"];

function validAsset(type: AssetType = "TIKTOK_SCRIPT"): ContentAssetCore {
  return {
    type,
    tone: "GEN_Z",
    hook: "This wallet slims your pocket, not your style",
    body: "A 15-45s spoken script with scene beats, on-screen text cues and a CTA in the caption space.",
    why: "Serves the Product pillar: persona pain of bulky wallets meets the slim leather design.",
    pillar: "Product",
  };
}

/** Stub gateway: returns each queued response in order (cast through unknown). */
function stubGateway(
  responses: unknown[],
): ContentGenerateStructuredOutput {
  let call = 0;
  return (<T>(_prompt: string, _schema: unknown): Promise<T> => {
    const response = responses[Math.min(call, responses.length - 1)];
    call += 1;
    return Promise.resolve(response as T);
  }) as ContentGenerateStructuredOutput;
}

/** Throwing-counting gateway: rejects until the given call index, then returns the queued responses. */
function rejectingThenValidGateway(
  rejectCalls: number,
  responses: unknown[],
): { gateway: ContentGenerateStructuredOutput; calls: () => number } {
  let call = 0;
  const gateway = (<T>(_prompt: string, _schema: unknown): Promise<T> => {
    const current = call;
    call += 1;
    if (current < rejectCalls) {
      return Promise.reject(new Error("gateway exploded"));
    }
    return Promise.resolve(responses[Math.min(current - rejectCalls, responses.length - 1)] as T);
  }) as ContentGenerateStructuredOutput;
  return { gateway, calls: () => call };
}

const SINGLE_LAYERS = {
  brief: "launch our new slim wallet",
  type: "TIKTOK_SCRIPT",
  tone: "GEN_Z",
  pillars: PILLARS,
};

const SINGLE_CONTEXT = { pillars: PILLARS, type: "TIKTOK_SCRIPT", tone: "GEN_Z" };

test("single: invalid first call is repaired by the second call", async () => {
  const result = await runContentAsset({
    layers: SINGLE_LAYERS,
    schemaContext: SINGLE_CONTEXT,
    generateStructuredOutput: stubGateway([
      { asset: "not-an-object" },
      { asset: validAsset() },
    ]),
  });

  assert.equal(result.asset.type, "TIKTOK_SCRIPT");
  assert.deepEqual(result.warnings, []);
});

test("single: first call throws, second call valid → repaired asset, exactly 2 calls", async () => {
  const { gateway, calls } = rejectingThenValidGateway(1, [{ asset: validAsset() }]);
  const result = await runContentAsset({
    layers: SINGLE_LAYERS,
    schemaContext: SINGLE_CONTEXT,
    generateStructuredOutput: gateway,
  });

  assert.equal(result.asset.type, "TIKTOK_SCRIPT");
  assert.equal(calls(), 2);
});

test("single: both calls throw → ContentError with generation-failed message", async () => {
  const { gateway } = rejectingThenValidGateway(2, []);
  await assert.rejects(
    runContentAsset({
      layers: SINGLE_LAYERS,
      schemaContext: SINGLE_CONTEXT,
      generateStructuredOutput: gateway,
    }),
    (error: unknown) => {
      assert.ok(error instanceof ContentError);
      assert.equal(error.name, "ContentError");
      assert.match(error.message, /generation failed/i);
      return true;
    },
  );
});

test("single: invalid output on both calls throws ContentError (after repair)", async () => {
  await assert.rejects(
    runContentAsset({
      layers: SINGLE_LAYERS,
      schemaContext: SINGLE_CONTEXT,
      generateStructuredOutput: stubGateway([
        { asset: "not-an-object" },
        { asset: "still-not-an-object" },
      ]),
    }),
    (error: unknown) => {
      assert.ok(error instanceof ContentError);
      assert.equal(error.name, "ContentError");
      assert.match(error.message, /after repair/);
      return true;
    },
  );
});

const FACTORY_TYPES: AssetType[] = ["TIKTOK_SCRIPT", "EMAIL", "AD_COPY"];

const FACTORY_LAYERS = {
  brief: "New product launch for the slim leather wallet",
  types: FACTORY_TYPES,
  tone: "PROFESSIONAL",
  pillars: PILLARS,
};

function validFactoryOutput() {
  return {
    assets: FACTORY_TYPES.map((type) => validAsset(type)),
  };
}

test("factory: invalid first call is repaired by the second call", async () => {
  const result = await runContentFactory({
    layers: FACTORY_LAYERS,
    schemaContext: { pillars: PILLARS, requestedTypes: FACTORY_TYPES },
    generateStructuredOutput: stubGateway([
      { assets: "not-an-array" },
      validFactoryOutput(),
    ]),
  });

  assert.equal(result.assets.length, 3);
  assert.deepEqual(result.warnings, []);
});

test("factory: first call throws, second call valid → repaired batch, exactly 2 calls", async () => {
  const { gateway, calls } = rejectingThenValidGateway(1, [validFactoryOutput()]);
  const result = await runContentFactory({
    layers: FACTORY_LAYERS,
    schemaContext: { pillars: PILLARS, requestedTypes: FACTORY_TYPES },
    generateStructuredOutput: gateway,
  });

  assert.equal(result.assets.length, 3);
  assert.equal(calls(), 2);
});

test("factory: invalid output on both calls throws ContentError (after repair)", async () => {
  await assert.rejects(
    runContentFactory({
      layers: FACTORY_LAYERS,
      schemaContext: { pillars: PILLARS, requestedTypes: FACTORY_TYPES },
      generateStructuredOutput: stubGateway([
        { assets: "not-an-array" },
        { assets: "still-not-an-array" },
      ]),
    }),
    (error: unknown) => {
      assert.ok(error instanceof ContentError);
      assert.equal(error.name, "ContentError");
      assert.match(error.message, /after repair/);
      return true;
    },
  );
});
