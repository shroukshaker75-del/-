import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { mediaStorageDir, mediaWorkspaceRoot, resolveMediaFilePath, writeMediaFile } from "./storage";

// ─── storage.test.ts — dir resolution + file writes (no network) ────────────

test("mediaStorageDir honors MEDIA_STORAGE_DIR when set", () => {
  const previous = process.env.MEDIA_STORAGE_DIR;
  process.env.MEDIA_STORAGE_DIR = "E:\\custom\\media";
  try {
    assert.equal(mediaStorageDir(), "E:\\custom\\media");
  } finally {
    if (previous === undefined) delete process.env.MEDIA_STORAGE_DIR;
    else process.env.MEDIA_STORAGE_DIR = previous;
  }
});

test("mediaStorageDir defaults to <workspaceRoot>/storage/media when unset", () => {
  const previous = process.env.MEDIA_STORAGE_DIR;
  delete process.env.MEDIA_STORAGE_DIR;
  try {
    assert.equal(mediaStorageDir(), path.join(mediaWorkspaceRoot(), "storage", "media"));
  } finally {
    if (previous !== undefined) process.env.MEDIA_STORAGE_DIR = previous;
  }
});

test("mediaStorageDir resolves a repo-root-relative MEDIA_STORAGE_DIR", () => {
  const previous = process.env.MEDIA_STORAGE_DIR;
  process.env.MEDIA_STORAGE_DIR = "storage\\custom";
  try {
    assert.equal(mediaStorageDir(), path.join(mediaWorkspaceRoot(), "storage", "custom"));
  } finally {
    if (previous === undefined) delete process.env.MEDIA_STORAGE_DIR;
    else process.env.MEDIA_STORAGE_DIR = previous;
  }
});

test("resolveMediaFilePath nests the org folder with id + extension", () => {
  const previous = process.env.MEDIA_STORAGE_DIR;
  process.env.MEDIA_STORAGE_DIR = "C:\\tmp\\media-root";
  try {
    const resolved = resolveMediaFilePath("org_1", "asset_9", "mp4");
    assert.equal(resolved, path.join("C:\\tmp\\media-root", "org_1", "asset_9.mp4"));
  } finally {
    if (previous === undefined) delete process.env.MEDIA_STORAGE_DIR;
    else process.env.MEDIA_STORAGE_DIR = previous;
  }
});

test("writeMediaFile writes the bytes and returns the streaming url", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "media-test-"));
  const previous = process.env.MEDIA_STORAGE_DIR;
  process.env.MEDIA_STORAGE_DIR = dir;
  try {
    const bytes = Buffer.from("fake-image-bytes");
    const { filePath, url } = await writeMediaFile("org_1", "asset_1", "jpg", bytes);

    assert.equal(url, "/api/media/file/asset_1");
    assert.equal(filePath, path.join(dir, "org_1", "asset_1.jpg"));
    assert.deepEqual(await readFile(filePath), bytes);
  } finally {
    if (previous === undefined) delete process.env.MEDIA_STORAGE_DIR;
    else process.env.MEDIA_STORAGE_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
