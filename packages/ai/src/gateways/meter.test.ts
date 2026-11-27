import test from "node:test";
import assert from "node:assert/strict";
import { MeteredGateway, type MeterableGateway } from "./meter";
import type {
  AiCallRecord,
  AiUsageSink,
  LLMOptions,
  LLMResponse,
  StructuredOutputOptions,
} from "./types";

/**
 * Every failure below is a real response this app has actually received from a
 * live provider, not an invented one. The point of this file is that ANY of
 * them must advance the failover chain, so one dead provider in the middle of
 * the chain cannot end the request.
 */
const PROVIDER_FAILURES: Array<[label: string, message: string]> = [
  ["opencode free tier refusal", "APIError: OpenCode's free tier can only be used from within OpenCode (opencode)"],
  ["opencode paid model, no funds", "APIError: 402 Insufficient account funds (opencode)"],
  ["tokenrouter, zero gift balance", "AI_APICallError: You cannot use part of your gift balance as it is 0.000000 (tokenrouter)"],
  ["retired model id", "AI_APICallError: 404 No available channel for model z-ai/glm-5.3-free (tokenrouter)"],
  ["bare 404, empty body", "404 status code (no body)"],
  ["quota", "AI_APICallError: 429 You exceeded your current quota (gemini)"],
  ["capacity", "AI_APICallError: 503 The model is overloaded (gemini)"],
  ["gateway down", "AI_APICallError: 502 Bad Gateway (opencode)"],
];

function recordingSink(): { sink: AiUsageSink; records: AiCallRecord[] } {
  const records: AiCallRecord[] = [];
  return {
    records,
    sink: {
      record: (entry) => {
        records.push(entry);
      },
    },
  };
}

/** A provider that always fails with `message`, counting its own calls. */
function deadProvider(model: string, message: string) {
  const state = { calls: 0 };
  const gateway: MeterableGateway = {
    generateText: async () => {
      state.calls += 1;
      throw new Error(message);
    },
    generateStructuredOutput: async <T>() => {
      state.calls += 1;
      throw new Error(message);
    },
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => model,
  };
  return { gateway, state };
}

/** A provider that answers, counting its own calls. */
function liveProvider(model: string, text = "ok") {
  const state = { calls: 0 };
  const gateway: MeterableGateway = {
    generateText: async (): Promise<LLMResponse> => {
      state.calls += 1;
      return {
        text,
        model,
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
        finishReason: "stop",
      };
    },
    generateStructuredOutput: async <T>(_p: string, _s: unknown, _o?: StructuredOutputOptions) => {
      state.calls += 1;
      return { text } as T;
    },
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => model,
  };
  return { gateway, state };
}

/**
 * A failed fallback must be attributed to the fallback's model, not the
 * primary's. Getting this wrong logs a dead TokenRouter attempt as `gemini`
 * and destroys per-provider cost attribution.
 */
test("a failed fallback is metered under the fallback's model, not the primary's", async () => {
  const { records } = recordingSink();
  const primary = deadProvider("primary-model", PROVIDER_FAILURES[0]![1]);
  const backup = deadProvider("backup-model", PROVIDER_FAILURES[1]![1]);
  const second = liveProvider("second-model", "second served");

  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature", step: "generate" },
  )
    .withFallback(backup.gateway)
    .withFallback(second.gateway);

  await gw.generateText("hi");

  assert.deepEqual(
    records.map((r) => `${r.step}:${r.model}:${r.success}`),
    [
      "generate:primary-model:false",
      "generate-fallback:backup-model:false",
      "generate-fallback-2:second-model:true",
    ],
  );
});

test("a failed structured fallback is metered under the fallback's model", async () => {
  const { records } = recordingSink();
  const primary = deadProvider("primary-model", PROVIDER_FAILURES[0]![1]);
  const backup = deadProvider("backup-model", PROVIDER_FAILURES[0]![1]);
  const second: MeterableGateway = {
    generateText: async () => ({ text: "" }),
    generateStructuredOutput: async <T>() => ({ ok: true }) as T,
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => "second-model",
  };

  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature", step: "generate" },
  )
    .withFallback(backup.gateway)
    .withFallback(second);

  await gw.generateStructuredOutput("p", {});

  const failed = records.find((r) => r.model === "backup-model");
  assert.ok(failed, "the failed fallback must be recorded under its own model");
  assert.equal(failed?.success, false);
  assert.equal(
    records.filter((r) => r.model === "primary-model").length,
    1,
    "the primary failure is recorded exactly once",
  );
});

for (const [label, message] of PROVIDER_FAILURES) {
  test(`generateText fails over past: ${label}`, async () => {
    const { records } = recordingSink();
    const primary = deadProvider("primary-model", message);
    const backup = liveProvider("backup-model", "served by backup");

    const gw = new MeteredGateway(
      primary.gateway,
      { record: (e) => records.push(e) },
      { feature: "test/feature" },
    ).withFallback(backup.gateway);

    const response = await gw.generateText("hi");

    assert.equal(primary.state.calls, 1, "primary must be tried");
    assert.equal(backup.state.calls, 1, "fallback must be reached");
    assert.equal(response.text, "served by backup");
    assert.equal(response.model, "backup-model", "records the serving model");
    assert.equal(records.length, 2, "both attempts are metered");
    assert.equal(records[0]?.success, false);
    assert.equal(records[1]?.success, true);
  });
}

/**
 * The user's requirement: keep going until a provider answers. Here the first
 * THREE providers in the chain are dead for three different real reasons, and
 * only the fourth can serve the call.
 */
test("walks past every dead provider to reach a live one", async () => {
  const { records } = recordingSink();
  const a = deadProvider("a", PROVIDER_FAILURES[0]![1]);
  const b = deadProvider("b", PROVIDER_FAILURES[1]![1]);
  const c = deadProvider("c", PROVIDER_FAILURES[2]![1]);
  const d = liveProvider("d", "finally");

  const gw = new MeteredGateway(
    a.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature" },
  )
    .withFallback(b.gateway)
    .withFallback(c.gateway)
    .withFallback(d.gateway);

  const response = await gw.generateText("hi");

  assert.equal(response.text, "finally");
  assert.equal(records.length, 4, "all four attempts are metered");
  assert.deepEqual(
    records.map((r) => r.success),
    [false, false, false, true],
  );
});

/** "Never stop" must not become an infinite loop: each provider is tried once. */
test("tries each provider at most once, then surfaces the last error", async () => {
  const { records } = recordingSink();
  const a = deadProvider("a", PROVIDER_FAILURES[1]![1]);
  const b = deadProvider("b", PROVIDER_FAILURES[2]![1]);

  const gw = new MeteredGateway(
    a.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature" },
  ).withFallback(b.gateway);

  await assert.rejects(() => gw.generateText("hi"));

  assert.equal(a.state.calls, 1, "primary tried exactly once");
  assert.equal(b.state.calls, 1, "fallback tried exactly once, not repeatedly");
  assert.equal(records.length, 2);
});

/**
 * A 400 is the app sending a malformed request. Re-sending the identical bad
 * request to every provider only multiplies latency and cost, so the chain
 * stops on it.
 */
test("does not fail over on a 400 malformed request", async () => {
  const { records } = recordingSink();
  const primary = deadProvider("primary", "AI_APICallError: 400 Invalid JSON payload");
  const backup = liveProvider("backup");

  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature" },
  ).withFallback(backup.gateway);

  await assert.rejects(() => gw.generateText("hi"));

  assert.equal(primary.state.calls, 1);
  assert.equal(backup.state.calls, 0, "a bad request stays a bad request");
  assert.equal(records.length, 1);
});

test("generateStructuredOutput fails over and preserves per-feature maxTokens", async () => {
  const { records } = recordingSink();
  const seen: Array<StructuredOutputOptions | undefined> = [];

  const primary = deadProvider("primary", PROVIDER_FAILURES[0]![1]);
  const backup: MeterableGateway = {
    generateText: async () => ({ text: "" }),
    generateStructuredOutput: async <T>(_p: string, _s: unknown, o?: StructuredOutputOptions) => {
      seen.push(o);
      backup.lastStructuredUsage = { promptTokens: 5, completionTokens: 5, totalTokens: 10 };
      backup.lastStructuredFinishReason = "stop";
      return { ok: true } as T;
    },
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => "backup",
  };

  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature", defaultMaxTokens: 16384 },
  ).withFallback(backup);

  const value = await gw.generateStructuredOutput<{ ok: boolean }>("p", {});

  assert.deepEqual(value, { ok: true });
  assert.equal(seen[0]?.maxTokens, 16384, "the cap reaches the fallback provider");
  assert.equal(records.at(-1)?.finishReason, "stop");
  assert.equal(records.at(-1)?.success, true);
});

test("a call site's own maxTokens wins over the feature default", async () => {
  const seen: Array<StructuredOutputOptions | undefined> = [];
  const gw: MeterableGateway = {
    generateText: async () => ({ text: "" }),
    generateStructuredOutput: async <T>(_p: string, _s: unknown, o?: StructuredOutputOptions) => {
      seen.push(o);
      return {} as T;
    },
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => "m",
  };

  const meteredGw = new MeteredGateway(
    gw,
    { record: () => {} },
    { feature: "test/feature", defaultMaxTokens: 16384 },
  );

  await meteredGw.generateStructuredOutput("p", {}, { maxTokens: 512 });

  assert.equal(seen[0]?.maxTokens, 512);
});

// --- Truncation failover ------------------------------------------------------
//
// Measured live: a reasoning model burns the whole output budget thinking and
// returns cut-off JSON (finishReason `length`). The parse error text is not
// provider-busy, but the situation unambiguously is — another provider may
// answer in full — so structured calls walk the chain on truncation.

/** A provider whose structured call hits the output cap, then throws a parse error. */
function truncatingProvider(model: string, finishReason: string) {
  const state = { calls: 0 };
  const gateway: MeterableGateway = {
    generateText: async () => {
      state.calls += 1;
      throw new Error("unused");
    },
    generateStructuredOutput: async <T>() => {
      state.calls += 1;
      gateway.lastStructuredFinishReason = finishReason;
      throw new Error("LLM response did not contain a valid JSON object: {\"cut\": ...");
    },
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => model,
  };
  return { gateway, state };
}

test("structured truncation (finish=length) walks to the next provider", async () => {
  const { records } = recordingSink();
  const primary = truncatingProvider("thinker", "length");
  const backup = liveProvider("backup-model", "served");

  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature" },
  ).withFallback(backup.gateway);

  // generateText path is untouched by this change: use the structured entry.
  const value = await gw.generateStructuredOutput<{ text: string }>("p", {});

  assert.equal(primary.state.calls, 1);
  assert.equal(backup.state.calls, 1, "truncation must reach the fallback");
  assert.deepEqual(value, { text: "served" });
  assert.equal(records[0]?.finishReason, "length", "the truncation is metered as such");
});

test("a truncated fallback does not stop the walk", async () => {
  const { records } = recordingSink();
  const primary = deadProvider("primary-model", PROVIDER_FAILURES[5]![1]);
  const middle = truncatingProvider("middle", "MAX_TOKENS");
  const last = liveProvider("last-model", "served");

  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "test/feature" },
  )
    .withFallback(middle.gateway)
    .withFallback(last.gateway);

  const value = await gw.generateStructuredOutput<{ text: string }>("p", {});

  assert.deepEqual(value, { text: "served" });
  assert.equal(last.state.calls, 1, "the walk continues past a truncated fallback");
  assert.equal(records.length, 3);
});

test("a clean schema error still stops the walk (not a truncation)", async () => {
  const primary: MeterableGateway = {
    generateText: async () => ({ text: "" }),
    generateStructuredOutput: async <T>() => {
      throw new Error("LLM response did not contain a valid JSON object: {\"oops\"}");
    },
    setLiteModel: () => {},
    resetModel: () => {},
    getCurrentModel: () => "primary",
  };
  const backup = liveProvider("backup");

  const gw = new MeteredGateway(primary, { record: () => {} }, { feature: "test/feature" }).withFallback(
    backup.gateway,
  );

  await assert.rejects(() => gw.generateStructuredOutput("p", {}));
  assert.equal(backup.state.calls, 0, "a non-truncated parse error stays put");
});

// --- Tier propagation to the failover chain -----------------------------------
//
// The bug: `useLite()` only switched the primary, so every fallback kept its
// default model. A route marked `lite: true` (personas, autofill, interview
// parsing) therefore escalated to the *most expensive* model configured the
// moment it failed over. With `OPENCODE_MODEL=big-pickle` � a paid model � that
// produced 402 "Insufficient account funds" on work explicitly marked cheap,
// and the meter rethrows the last fallback's error, so the 402 is what the user
// saw. The free NVIDIA model was never the problem; leaving it was.

/** A provider that reports which model tier it is currently pointed at. */
function tierReportingProvider(defaultModel: string, liteModel: string) {
  const state = { model: defaultModel, setLiteCalls: 0, resetCalls: 0 };
  const gateway: MeterableGateway = {
    generateText: async () => ({ text: "" }),
    generateStructuredOutput: async <T>() => ({ ok: true } as T),
    setLiteModel: () => {
      state.setLiteCalls += 1;
      state.model = liteModel;
    },
    resetModel: () => {
      state.resetCalls += 1;
      state.model = defaultModel;
    },
    getCurrentModel: () => state.model,
  };
  return { gateway, state };
}

test("useLite switches the primary AND every fallback to the lite tier", () => {
  // The regression this file exists for. Before the fix the fallbacks stayed on
  // their full model and the chain silently got more expensive, not cheaper.
  const primary = tierReportingProvider("primary-full", "primary-lite");
  const backup = tierReportingProvider("backup-full", "backup-lite");
  const third = tierReportingProvider("third-full", "third-lite");

  new MeteredGateway(primary.gateway, { record: () => {} }, { feature: "t/lite" })
    .withFallback(backup.gateway)
    .withFallback(third.gateway)
    .useLite();

  assert.equal(primary.state.model, "primary-lite");
  assert.equal(backup.state.model, "backup-lite");
  assert.equal(third.state.model, "third-lite");
});

test("a fallback added after useLite still lands on the lite tier", () => {
  // `getMeteredGateway` adds fallbacks before calling `useLite`, but that
  // ordering is not guaranteed by every caller. Re-applying the tier on insert
  // is what makes the guarantee hold either way.
  const primary = tierReportingProvider("primary-full", "primary-lite");
  const late = tierReportingProvider("late-full", "late-lite");

  new MeteredGateway(primary.gateway, { record: () => {} }, { feature: "t/late" })
    .useLite()
    .withFallback(late.gateway);

  assert.equal(primary.state.model, "primary-lite");
  assert.equal(late.state.model, "late-lite", "a late fallback reverted to its full model");
});

test("useFull restores the full tier across the whole chain", () => {
  const primary = tierReportingProvider("primary-full", "primary-lite");
  const backup = tierReportingProvider("backup-full", "backup-lite");

  const gw = new MeteredGateway(primary.gateway, { record: () => {} }, { feature: "t/full" })
    .withFallback(backup.gateway)
    .useLite();

  assert.equal(backup.state.model, "backup-lite");

  gw.useFull();

  assert.equal(primary.state.model, "primary-full");
  assert.equal(backup.state.model, "backup-full");
});

test("a provider that throws on tier switch stays in the chain", async () => {
  // The whole point of the try/catch: losing a provider from failover because it
  // could not switch models would be a worse outcome than running it on its
  // default model. The primary must fail here, or the walk never reaches the
  // provider under test and the assertion would pass for the wrong reason.
  const primary = deadProvider("primary", PROVIDER_FAILURES[0]![1]);
  const stubborn: MeterableGateway = {
    generateText: async () => ({ text: "" }),
    generateStructuredOutput: async <T>() => {
      throw new Error("402 Insufficient account funds");
    },
    setLiteModel: () => {
      throw new Error("cannot switch tier");
    },
    resetModel: () => {},
    getCurrentModel: () => "stubborn",
  };

  const records: AiCallRecord[] = [];
  const gw = new MeteredGateway(
    primary.gateway,
    { record: (e) => records.push(e) },
    { feature: "t/stubborn" },
  )
    .withFallback(stubborn)
    .useLite();

  // It must still be attempted, and its own error must still surface.
  await assert.rejects(
    () => gw.generateStructuredOutput("p", {}),
    /Insufficient account funds/,
  );
  // The primary failure is recorded before the walk, so a dead fallback cannot
  // hide which provider actually broke.
  assert.ok(records.some((r) => r.success === false));
});
