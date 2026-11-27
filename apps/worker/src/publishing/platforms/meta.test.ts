import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMetaFacebookProvider,
  createMetaInstagramProvider,
} from "./meta";

type Captured = {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

test("Facebook uploads local media instead of silently publishing text-only", async () => {
  const captured: Captured[] = [];
  let igPollCount = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      captured.push({
        path: req.url ?? "",
        method: req.method ?? "",
        headers: req.headers,
        body: body.toString("utf8"),
      });
      const path = req.url ?? "";
      if (path.startsWith("/v19.0/page-1/photos")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "photo-1", post_id: "photo-1" }));
        return;
      }
      if (path.startsWith("/v19.0/page-1/feed")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "post-1" }));
        return;
      }
      if (path.startsWith("/v19.0/instagram-1/media_publish")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "ig-post-1" }));
        return;
      }
      if (path.startsWith("/v19.0/instagram-1/media")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "container-1" }));
        return;
      }
      if (path.startsWith("/v19.0/container-1?")) {
        igPollCount += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status_code: igPollCount >= 2 ? "FINISHED" : "IN_PROGRESS",
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const apiBase = `http://127.0.0.1:${address.port}/v19.0`;
  const mediaPath = join(tmpdir(), `meta-test-${Date.now()}.jpg`);
  await writeFile(mediaPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x01, 0x02]));

  try {
    const facebook = createMetaFacebookProvider({ apiBase });
    const local = await facebook.publish({
      platform: "FACEBOOK",
      accountId: "page-1",
      accessToken: "page-token",
      media: { filePath: mediaPath, mimeType: "image/jpeg" },
      caption: "Photo caption",
    });
    assert.equal(local.ok, true);
    if (!local.ok) return;
    assert.equal(local.externalPostId, "post-1");

    const photo = captured.find((entry) => entry.path.startsWith("/v19.0/page-1/photos"));
    assert.ok(photo, "Facebook /photos was not called for a local file");
    assert.match(
      String(photo?.headers["content-type"]),
      /^multipart\/form-data; boundary=/,
    );
    assert.match(photo?.body ?? "", /name="source"/);
    assert.match(photo?.body ?? "", /filename="meta-test-.*\.jpg"/);
    assert.doesNotMatch(photo?.body ?? "", /name="url"/);
    assert.ok(
      captured.some((entry) => entry.path.startsWith("/v19.0/page-1/feed")),
      "the uploaded photo was not attached to a feed post",
    );

    // Missing local file must fail BEFORE any HTTP call.
    const before = captured.length;
    const missing = await facebook.publish({
      platform: "FACEBOOK",
      accountId: "page-1",
      accessToken: "page-token",
      media: { filePath: join(tmpdir(), "definitely-missing-media.jpg"), mimeType: "image/jpeg" },
      caption: "Missing",
    });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.error.code, "MEDIA_UNAVAILABLE");
    assert.match(missing.error.message, /could not be read|definitely-missing-media/);
    assert.equal(captured.length, before, "no request may be sent when media is unreadable");

    const instagram = createMetaInstagramProvider({
      apiBase,
      pollIntervalMs: 0,
      maxPollAttempts: 5,
    });
    const igLocal = await instagram.publish({
      platform: "INSTAGRAM",
      accountId: "instagram-1",
      accessToken: "ig-token",
      media: { filePath: mediaPath, mimeType: "image/jpeg" },
      caption: "Local IG",
    });
    assert.equal(igLocal.ok, false);
    if (igLocal.ok) return;
    assert.equal(igLocal.error.code, "MEDIA_UNAVAILABLE");
    assert.match(igLocal.error.message, /public.*url|local file/i);

    const igRemote = await instagram.publish({
      platform: "INSTAGRAM",
      accountId: "instagram-1",
      accessToken: "ig-token",
      media: { url: "https://cdn.example.com/image.jpg", mimeType: "image/jpeg" },
      caption: "Remote IG",
    });
    assert.equal(igRemote.ok, true);
    if (!igRemote.ok) return;
    assert.equal(igRemote.externalPostId, "ig-post-1");
    assert.ok(igPollCount >= 2, "Instagram container was not polled until ready");
    const container = captured.find(
      (entry) =>
        entry.method === "POST" && entry.path.startsWith("/v19.0/instagram-1/media"),
    );
    assert.equal(
      JSON.parse(container?.body ?? "{}").image_url,
      "https://cdn.example.com/image.jpg",
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(mediaPath, { force: true });
  }
});
