import test from "node:test";
import assert from "node:assert/strict";
import { pickKeyMoments, ReelsError } from "./reels-engine";

// ─── reels-engine.test.ts — key-moment picker: success, repair, failure ──────

const TRANSCRIPT = [
  { index: 0, startMs: 0, endMs: 4000, text: "Welcome back to the channel." },
  { index: 1, startMs: 4000, endMs: 9000, text: "The one sentence your niche needed." },
  { index: 2, startMs: 9000, endMs: 14000, text: "Here is the exact three-step fix." },
  { index: 3, startMs: 14000, endMs: 20000, text: "Thanks for watching, see you next time." },
];

function okMoments() {
  return {
    segments: [
      { index: 0, startMs: 4000, endMs: 9000, title: "The core insight", hook: "This changes everything", caption: "The one sentence your niche needed." },
      { index: 1, startMs: 9000, endMs: 15000, title: "The fix", hook: "3 steps, no fluff", caption: "The exact steps." },
      { index: 2, startMs: 14000, endMs: 20000, title: "The close", hook: "One last thing", caption: "The parting hook." },
    ],
  };
}

async function stub(mode: "fixed" | "invalid-once" | "invalid-always") {
  let calls = 0;
  const generateStructuredOutput = async <T>(_prompt: string, _schema: unknown): Promise<T> => {
    calls += 1;
    if (mode === "fixed") return okMoments() as T;
    const broken = { segments: okMoments().segments.slice(0, 2) };
    if (mode === "invalid-once") {
      return (calls === 1 ? broken : okMoments()) as T;
    }
    return broken as T;
  };
  return { generateStructuredOutput, calls: () => calls };
}

const LAYERS = { videoTitle: "Test", transcript: TRANSCRIPT, durationMs: 20_000 };

test("pickKeyMoments returns segments on a valid first call", async () => {
  const { generateStructuredOutput, calls } = await stub("fixed");
  const result = await pickKeyMoments({ layers: LAYERS, generateStructuredOutput });
  assert.equal(result.segments.length, 3);
  assert.equal(calls(), 1);
});

test("pickKeyMoments repairs once when the first attempt is invalid", async () => {
  const { generateStructuredOutput, calls } = await stub("invalid-once");
  const result = await pickKeyMoments({ layers: LAYERS, generateStructuredOutput });
  assert.equal(result.segments.length, 3);
  assert.equal(calls(), 2);
});

test("pickKeyMoments throws ReelsError after a second invalid attempt", async () => {
  const { generateStructuredOutput, calls } = await stub("invalid-always");
  await assert.rejects(
    pickKeyMoments({ layers: LAYERS, generateStructuredOutput }),
    (error: unknown) => error instanceof ReelsError,
  );
  assert.equal(calls(), 2);
});

test("transcriptFromSegments parses persisted Json and rejects garbage", async () => {
  const { transcriptFromSegments } = await import("./reels-engine");
  const parsed = transcriptFromSegments(TRANSCRIPT);
  assert.equal(parsed?.length, 4);
  assert.equal(transcriptFromSegments("nope"), null);
  assert.equal(transcriptFromSegments([]), null);
});