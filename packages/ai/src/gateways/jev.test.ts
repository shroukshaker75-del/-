import assert from "node:assert/strict";
import test from "node:test";
import {
  JEV_DEFAULT_TIMEOUT_MS,
  JEV_ENDPOINT,
  assertJevInputBudget,
  askJev,
  buildJevReviewState,
  defaultJevReviewQuestions,
  estimateJevInputTokens,
  formatJevResult,
  getExperientialKey,
  readJevAnswer,
  validateJevRequest,
  type JevQuestions,
  type JevResponse,
} from "./jev";

// Mocked transport first: no live call, no real key, single attempt each.
// Every live-path test injects fetchImpl and sets a throwaway EXPERIENTIAL_API_KEY.

const MOCK_OK: JevResponse = {
  model: "jev-1.13.0",
  answers: {
    review: {
      type: "choice",
      choice: "review",
      confidence: 0.62,
      probabilities: { accept: 0.38, review: 0.62 },
    },
    safe_to_land: { type: "noul", noul: 0.18 },
    risk: {
      type: "score",
      score: 1.4,
      confidence: 0.5,
      legend: { 0: "low", 1: "medium", 2: "high" },
      probabilities: { 0: 0.1, 1: 0.4, 2: 0.5 },
    },
  },
  usage: { input_tokens: 412, output_tokens: 38 },
};

async function withFakeKey<T>(fn: () => Promise<T>): Promise<T> {
  const prev = process.env.EXPERIENTIAL_API_KEY;
  process.env.EXPERIENTIAL_API_KEY = "test-key-not-a-secret";
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.EXPERIENTIAL_API_KEY;
    else process.env.EXPERIENTIAL_API_KEY = prev;
  }
}

function reviewState() {
  return buildJevReviewState({
    diff: "--- a/foo.ts\n+++ b/foo.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;",
    testSummary: "pnpm test: 12 passed, 0 failed.",
  });
}

test("missing EXPERIENTIAL_API_KEY stops before any fetch and never asks for a pasted key", async () => {
  const prev = process.env.EXPERIENTIAL_API_KEY;
  delete process.env.EXPERIENTIAL_API_KEY;
  try {
    assert.throws(() => getExperientialKey(), /EXPERIENTIAL_API_KEY is not set/);
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      throw new Error("must not be called");
    }) as unknown as typeof fetch;
    await assert.rejects(
      askJev(reviewState(), defaultJevReviewQuestions(), { fetchImpl }),
      /EXPERIENTIAL_API_KEY is not set/,
    );
    assert.equal(calls, 0, "no HTTP attempt without a locally-set key");
  } finally {
    if (prev !== undefined) process.env.EXPERIENTIAL_API_KEY = prev;
  }
});

test("posts once to the Experiential gateway with Bearer key, exact model, no Idempotency-Key", async () => {
  await withFakeKey(async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(MOCK_OK), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const res = await askJev(reviewState(), defaultJevReviewQuestions(), { fetchImpl });

    assert.equal(seen.length, 1, "single attempt: no automatic retries");
    assert.equal(seen[0]!.url, JEV_ENDPOINT);
    assert.equal(seen[0]!.url, "https://api.experientiallabs.ai/v1/systemone");
    assert.ok(!seen[0]!.url.includes("api.typesafe.ai"), "never calls the provider endpoint");
    assert.equal(seen[0]!.init.method, "POST");
    const headers = new Headers(seen[0]!.init.headers as HeadersInit);
    assert.equal(headers.get("Authorization"), "Bearer test-key-not-a-secret");
    assert.equal(headers.get("Content-Type"), "application/json");
    assert.equal(headers.get("Idempotency-Key"), null, "must not send Idempotency-Key");
    const body = JSON.parse(String(seen[0]!.init.body));
    assert.equal(body.model, "jev-latest", "model sent exactly");
    assert.ok(body.state, "state present");
    assert.ok(body.questions?.review, "questions keyed by caller IDs");
    assert.equal(res.model, "jev-1.13.0");
  });
});

test("preserves an explicit jev-latest:free spelling verbatim", async () => {
  await withFakeKey(async () => {
    let sentModel = "";
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sentModel = (JSON.parse(String(init.body)) as { model: string }).model;
      return new Response(JSON.stringify(MOCK_OK), { status: 200 });
    }) as unknown as typeof fetch;
    await askJev(reviewState(), defaultJevReviewQuestions(), { model: "jev-latest:free", fetchImpl });
    assert.equal(sentModel, "jev-latest:free");
  });
});

test("rejects a non-jev model id before any HTTP", async () => {
  await withFakeKey(async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await assert.rejects(
      askJev(reviewState(), defaultJevReviewQuestions(), { model: "gpt-4o", fetchImpl }),
      /must be "jev-latest" exactly/,
    );
    assert.equal(calls, 0);
  });
});

test("enforces gateway admission bounds without sending", () => {
  const state = reviewState();
  const tooMany: JevQuestions = Object.fromEntries(
    Array.from({ length: 33 }, (_, i) => [`q${i}`, { type: "noul", instructions: "Is this safe?" }]),
  );
  assert.throws(() => validateJevRequest("jev-latest", state, tooMany), /at most|limit is 32/);

  const tooManyOptions: JevQuestions = {
    pick: {
      type: "choice",
      instructions: "Pick one.",
      criteria: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`opt${i}`, `option ${i}`])),
    },
  };
  assert.throws(() => validateJevRequest("jev-latest", state, tooManyOptions), /64/);

  const oneLevel: JevQuestions = {
    s: { type: "score", instructions: "Rate it.", criteria: ["only one level"] },
  };
  assert.throws(() => validateJevRequest("jev-latest", state, oneLevel), /2-10 levels/);

  const elevenLevels: JevQuestions = {
    s: { type: "score", instructions: "Rate it.", criteria: Array.from({ length: 11 }, (_, i) => `level ${i}`) },
  };
  assert.throws(() => validateJevRequest("jev-latest", state, elevenLevels), /2-10 levels/);

  const missingInstructions: JevQuestions = {
    review: { type: "choice", instructions: "   ", criteria: { accept: "yes", review: "no" } },
  };
  assert.throws(() => validateJevRequest("jev-latest", state, missingInstructions), /instructions is required/);

  const badNoul: JevQuestions = {
    n: { type: "noul", instructions: "Is it safe?", criteria: { true: "yes" } as never },
  };
  assert.throws(() => validateJevRequest("jev-latest", state, badNoul), /true.*false/);
});

test("budget estimate flags an oversized state instead of sending it", async () => {
  const huge = "x".repeat(200_000);
  const questions = defaultJevReviewQuestions();
  assert.ok(estimateJevInputTokens(huge, questions) > 32_000);
  assert.throws(() => assertJevInputBudget(huge, questions), /shared budget/);
  await withFakeKey(async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await assert.rejects(askJev(huge, questions, { fetchImpl }), /shared budget/);
    assert.equal(calls, 0);
  });
});

test("review-state builder truncates to a concise payload, never the whole repo", () => {
  const built = buildJevReviewState({
    diff: "d".repeat(50_000),
    testSummary: "s".repeat(20_000),
    notes: "n".repeat(10_000),
  });
  const json = JSON.stringify(built);
  assert.ok(json.length < 50_000, "truncated far below the raw input size");
  assert.ok(estimateJevInputTokens(built, defaultJevReviewQuestions()) < 32_000);
});

test("HTTP errors surface status + body excerpt on the single attempt", async () => {
  await withFakeKey(async () => {
    const fetchImpl = (async () => new Response("gateway says no", { status: 429, statusText: "Too Many Requests" })) as unknown as typeof fetch;
    await assert.rejects(askJev(reviewState(), defaultJevReviewQuestions(), { fetchImpl }), /HTTP 429.*gateway says no/);
  });
});

test("transport errors and timeouts surface without retrying", async () => {
  await withFakeKey(async () => {
    let calls = 0;
    const failing = (async () => {
      calls += 1;
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    await assert.rejects(askJev(reviewState(), defaultJevReviewQuestions(), { fetchImpl: failing }), /transport error.*socket hang up/);
    assert.equal(calls, 1);
  });

  await withFakeKey(async () => {
    const aborting = ((async (_url: string, init: { signal?: AbortSignal }) => {
      init.signal?.throwIfAborted();
      const err = new Error("This operation was aborted");
      err.name = "AbortError";
      throw err;
    }) as unknown) as typeof fetch;
    await assert.rejects(
      askJev(reviewState(), defaultJevReviewQuestions(), { fetchImpl: aborting, timeoutMs: 5 }),
      /transport error/,
    );
  });
});

test("answers are read by question ID with reported usage; output states the non-guarantee", async () => {
  await withFakeKey(async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify(MOCK_OK), { status: 200 })) as unknown as typeof fetch;
    const res = await askJev(reviewState(), defaultJevReviewQuestions(), { fetchImpl });
    assert.equal(readJevAnswer(res, "review").type, "choice");
    assert.equal((readJevAnswer(res, "review") as { choice: string }).choice, "review");
    assert.equal((readJevAnswer(res, "safe_to_land") as { noul: number }).noul, 0.18);
    assert.throws(() => readJevAnswer(res, "missing-id"), /no answer for question ID/);

    const text = formatJevResult(res);
    assert.ok(text.includes("answers.review"));
    assert.ok(text.includes("usage: input_tokens=412 output_tokens=38"));
    assert.ok(text.includes("not guarantees"));
    assert.ok(text.includes("do not execute"));
  });
});

test("default timeout is bounded", () => {
  assert.ok(JEV_DEFAULT_TIMEOUT_MS > 0 && JEV_DEFAULT_TIMEOUT_MS <= 120_000);
});
