import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCutArgs,
  buildProbeArgs,
  buildYtDlpArgs,
  toSeconds,
} from "./ffmpeg";

// ─── ffmpeg.test.ts — pure ffmpeg/yt-dlp command builders ───────────────────

test("buildCutArgs does accurate-seek + vertical scale/crop + h264/aac", () => {
  const args = buildCutArgs({ input: "in.mp4", output: "out.mp4", startMs: 12345, endMs: 28000 });
  assert.deepEqual(args.slice(0, 4), ["-y", "-ss", "12.345", "-i"]);
  assert.equal(args.indexOf("in.mp4"), 4);
  assert.equal(args.indexOf("-t"), 5);
  const t = args[6];
  assert.equal(Math.abs(parseFloat(t) - 15.655) < 0.001, true, `duration ${t}`);
  assert.ok(args.includes('-vf'));
  const vfIdx = args.indexOf("-vf");
  assert.match(args[vfIdx + 1], /force_original_aspect_ratio=increase/);
  assert.match(args[vfIdx + 1], /crop=/);
  assert.match(args[vfIdx + 1], /setsar=1/);
  assert.deepEqual(args.slice(-2), ["+faststart", "out.mp4"]);
  assert.ok(args.includes("libx264"));
  assert.ok(args.includes("aac"));
});

test("buildCutArgs defaults to 1080x1920 and honors custom dimensions", () => {
  const d = buildCutArgs({ input: "i.mp4", output: "o.mp4", startMs: 0, endMs: 2000, width: 720, height: 1280 });
  const vf = d[d.indexOf("-vf") + 1];
  assert.match(vf, /^scale=720:1280/);
});

test("buildCutArgs floors duration at 1 second for sub-second clips", () => {
  const args = buildCutArgs({ input: "i.mp4", output: "o.mp4", startMs: 1000, endMs: 1100 });
  assert.equal(args[6], "1.000");
});

test("buildProbeArgs reads duration with machine output", () => {
  assert.deepEqual(buildProbeArgs("clip.mp4"), ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", "clip.mp4"]);
});

test("buildYtDlpArgs requests best streams + mp4 merge + template", () => {
  const args = buildYtDlpArgs("https://youtu.be/abc", "tmp/%(id)s.%(ext)s");
  assert.equal(args[0], "-f");
  assert.equal(args[1], "bv*+ba/b");
  assert.equal(args[3], "mp4");
  assert.equal(args[args.indexOf("-o") + 1], "tmp/%(id)s.%(ext)s");
  assert.equal(args[args.length - 1], "https://youtu.be/abc");
});

test("toSeconds formats fixed 3-decimal seconds", () => {
  assert.equal(toSeconds(0), "0.000");
  assert.equal(toSeconds(12345), "12.345");
  assert.equal(toSeconds(15000), "15.000");
});