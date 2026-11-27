import assert from "node:assert/strict";
import test from "node:test";
import {
  LITE_LLM_MODELS,
  getConfiguredProvider,
  resolveModel,
  resolveTierModel,
} from "./models";

// A provider's model id is meaningless to every other provider, so the resolver
// has to keep one provider's answer from becoming another's request.

const SAVED = { ...process.env };

function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const k of ["AI_LITE_MODEL", "AI_MODEL", "AI_PROVIDER", "GEMINI_LITE_MODEL", "GEMINI_MODEL"]) {
      if (SAVED[k] === undefined) delete process.env[k];
      else process.env[k] = SAVED[k];
    }
  }
}

test("a provider-scoped lite model wins over the global one", () => {
  withEnv(
    { AI_LITE_MODEL: "oc/deepseek-v4-flash-free", GEMINI_LITE_MODEL: "gemini-3.5-flash-lite" },
    () => {
      assert.equal(resolveTierModel("gemini", "lite"), "gemini-3.5-flash-lite");
    },
  );
});

test("the global lite model is still honoured when no scoped var exists", () => {
  withEnv({ AI_LITE_MODEL: "oc/deepseek-v4-flash-free", GEMINI_LITE_MODEL: undefined }, () => {
    // Documented footgun rather than a fixed bug: discarding a value someone
    // deliberately exported would be worse than the confusion. The protection
    // is GEMINI_LITE_MODEL, pinned by the test above.
    assert.equal(resolveTierModel("gemini", "lite"), "oc/deepseek-v4-flash-free");
  });
});

test("falls back to the tier default per provider", () => {
  withEnv({ AI_LITE_MODEL: undefined, GEMINI_LITE_MODEL: undefined }, () => {
    for (const provider of ["gemini", "tokenrouter", "openai", "anthropic", "opencode", "nvidia", "pollinations"] as const) {
      assert.equal(resolveTierModel(provider, "lite"), LITE_LLM_MODELS[provider]);
    }
  });
});

test("an explicit option beats every env var", () => {
  withEnv({ AI_LITE_MODEL: "global", GEMINI_LITE_MODEL: "scoped" }, () => {
    assert.equal(resolveTierModel("gemini", "lite", "explicit"), "explicit");
  });
});

test("the full tier still resolves through AI_MODEL then the provider default", () => {
  withEnv({ AI_MODEL: "gemini-3.8-flash", GEMINI_MODEL: undefined }, () => {
    assert.equal(resolveTierModel("gemini", "full"), "gemini-3.8-flash");
  });
  withEnv({ AI_MODEL: undefined, GEMINI_MODEL: undefined }, () => {
    assert.equal(resolveModel("gemini"), "gemini-3.8-flash");
  });
});

test("getConfiguredProvider reads AI_PROVIDER case-insensitively", () => {
  withEnv({ AI_PROVIDER: "Gemini" }, () => assert.equal(getConfiguredProvider(), "gemini"));
  withEnv({ AI_PROVIDER: "tokenrouter" }, () => assert.equal(getConfiguredProvider(), "tokenrouter"));
});
