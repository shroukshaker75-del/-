import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTikTokProvider } from "./tiktok";
import { classifyPublishResult } from "../outcome";

// Regression test for the Content Posting API v2 choreography. The old adapter
// called /video/publish/init/, /video/publish/upload/ and /post/publish/ — none
// of which exist — so every TikTok publish ended in a 404 from TikTok's edge.
// This fake server speaks the real contract:
//   POST /v2/post/publish/video/init/ (or /inbox/video/init/) → publish_id + upload_url
//   PUT  /upload                                              → 201
//   POST /v2/post/publish/status/fetch/                       → status

type Captured = {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

test("TikTok adapter follows the Content Posting API v2 flow", async () => {
  const captured: Captured[] = [];
  const mediaPath = join(tmpdir(), `tiktok-test-${Date.now()}.mp4`);
  const chunkSize = 5 * 1024 * 1024;
  const media = Buffer.alloc(chunkSize + 17, 7);
  await writeFile(mediaPath, media);

  let statusToReturn = "PUBLISH_COMPLETE";
  let initStatus = 200;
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
      const address = server.address() as { port: number };
      const base = `http://127.0.0.1:${address.port}`;
      if (
        req.url?.startsWith("/v2/post/publish/video/init/") ||
        req.url?.startsWith("/v2/post/publish/inbox/video/init/")
      ) {
        if (initStatus !== 200) {
          res.writeHead(initStatus, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: {
                code: "access_token_invalid",
                message: "The access token is invalid or has expired.",
              },
            }),
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: {
              publish_id: "pub-1",
              upload_url: `${base}/upload?upload_id=1&upload_token=t`,
            },
            error: { code: "ok", message: "" },
          }),
        );
        return;
      }
      if (req.url?.startsWith("/upload")) {
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url?.startsWith("/v2/post/publish/status/fetch/")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: {
              status: statusToReturn,
              publicaly_available_post_id: ["post-1"],
            },
            error: { code: "ok", message: "" },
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
  const apiBase = `http://127.0.0.1:${address.port}/v2`;

  try {
    const direct = createTikTokProvider({ apiBase, defaultPostMode: "DIRECT_POST" });
    const directResult = await direct.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: "token-1",
      media: { filePath: mediaPath, mimeType: "video/mp4" },
      caption: "Launch day",
      hashtags: ["coffee"],
      cta: "Try it",
    });
    assert.equal(directResult.ok, true);
    if (!directResult.ok) return;
    assert.equal(directResult.externalPostId, "post-1");
    // The default privacy is SELF_ONLY: a completed upload is NOT public.
    assert.equal(directResult.publiclyVisible, false);
    assert.equal(directResult.delivery, "PRIVATE");
    assert.match(directResult.note ?? "", /not to the public/i);
    assert.equal(classifyPublishResult(directResult).kind, "not_public");

    const init = captured.find(
      (entry) => entry.method === "POST" && entry.path.includes("video/init"),
    );
    assert.equal(init?.path, "/v2/post/publish/video/init/");
    const initBody = JSON.parse(init?.body ?? "{}");
    assert.equal(initBody.source_info.total_chunk_count, 2);
    assert.equal(initBody.source_info.chunk_size, chunkSize);
    assert.equal(initBody.source_info.video_size, media.byteLength);
    assert.match(initBody.post_info.title, /Launch day/);

    const puts = captured.filter((entry) => entry.method === "PUT");
    assert.equal(puts.length, 2);
    assert.equal(
      String(puts[0].headers["content-range"]),
      `bytes 0-${chunkSize - 1}/${media.byteLength}`,
    );
    assert.equal(
      String(puts[1].headers["content-range"]),
      `bytes ${chunkSize}-${media.byteLength - 1}/${media.byteLength}`,
    );
    assert.equal(puts[0].headers["content-type"], "video/mp4");

    captured.length = 0;
    statusToReturn = "SEND_TO_USER_INBOX";
    const draft = createTikTokProvider({ apiBase, defaultPostMode: "DRAFT" });
    const draftResult = await draft.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: "token-1",
      media: { filePath: mediaPath, mimeType: "video/mp4" },
      caption: "Draft",
    });
    assert.equal(draftResult.ok, true);
    if (!draftResult.ok) return;
    assert.match(draftResult.note ?? "", /inbox/i);
    assert.equal(draftResult.delivery, "DRAFT");
    assert.equal(draftResult.publiclyVisible, false);
    assert.match(draftResult.note ?? "", /not public/i);
    assert.equal(classifyPublishResult(draftResult).kind, "not_public");
    const draftInit = captured.find(
      (entry) => entry.method === "POST" && entry.path.includes("video/init"),
    );
    assert.equal(draftInit?.path, "/v2/post/publish/inbox/video/init/");

    // An audited app requesting a public privacy level is the ONLY case that
    // may be reported as a published, publicly visible post.
    captured.length = 0;
    statusToReturn = "PUBLISH_COMPLETE";
    const publicProvider = createTikTokProvider({
      apiBase,
      defaultPostMode: "DIRECT_POST",
      privacyLevel: "PUBLIC_TO_EVERYONE",
    });
    const publicResult = await publicProvider.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: "token-1",
      media: { filePath: mediaPath, mimeType: "video/mp4" },
      caption: "Public launch",
    });
    assert.equal(publicResult.ok, true);
    if (!publicResult.ok) return;
    assert.equal(publicResult.delivery, "PUBLIC");
    assert.equal(publicResult.publiclyVisible, true);
    assert.equal(classifyPublishResult(publicResult).kind, "published");
    const publicInit = captured.find(
      (entry) => entry.method === "POST" && entry.path.includes("video/init"),
    );
    const publicInitBody = JSON.parse(publicInit?.body ?? "{}");
    assert.equal(
      publicInitBody.post_info.privacy_level,
      "PUBLIC_TO_EVERYONE",
    );

    const imageResult = await direct.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: "token-1",
      media: { filePath: mediaPath, mimeType: "image/jpeg" },
      caption: "Not a video",
    });
    assert.equal(imageResult.ok, false);
    if (imageResult.ok) return;
    assert.equal(imageResult.error.code, "UNSUPPORTED");

    const noToken = await direct.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: null,
      media: { filePath: mediaPath, mimeType: "video/mp4" },
      caption: "No token",
    });
    assert.equal(noToken.ok, false);
    if (noToken.ok) return;
    assert.equal(noToken.error.code, "CREDENTIALS_MISSING");

    const privateUrl = await direct.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: "token-1",
      media: { url: "http://127.0.0.1:9/video.mp4", mimeType: "video/mp4" },
      caption: "SSRF",
    });
    assert.equal(privateUrl.ok, false);
    if (privateUrl.ok) return;
    assert.equal(privateUrl.error.code, "MEDIA_UNAVAILABLE");
    assert.match(privateUrl.error.message, /private address/i);

    initStatus = 401;
    const expired = await direct.publish({
      platform: "TIKTOK",
      accountId: "acct-1",
      accessToken: "expired-token",
      media: { filePath: mediaPath, mimeType: "video/mp4" },
      caption: "Expired token",
    });
    assert.equal(expired.ok, false);
    if (expired.ok) return;
    assert.equal(expired.error.code, "CREDENTIALS_MISSING");
    assert.match(expired.error.message, /reconnect/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(mediaPath, { force: true });
  }
});
