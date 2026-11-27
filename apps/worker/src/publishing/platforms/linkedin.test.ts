import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLinkedInProvider, resolveLinkedInAuthor } from "./linkedin";

type Captured = {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

test("LinkedIn author selection, required headers, and honest 401/403 errors", async () => {
  const captured: Captured[] = [];
  let mode: "ok" | "401" | "403" = "ok";
  let listenBase = "";
  const mediaPath = join(tmpdir(), `linkedin-test-${Date.now()}.jpg`);
  await writeFile(mediaPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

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

      if (req.method === "PUT" && req.url?.startsWith("/binary")) {
        res.writeHead(201);
        res.end();
        return;
      }
      if (req.url?.startsWith("/rest/uploads")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            value: { uploadUrl: `${listenBase}/binary`, asset: "urn:li:image:1" },
          }),
        );
        return;
      }
      if (req.url?.startsWith("/rest/posts")) {
        if (mode === "401") {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: "Invalid access token" }));
          return;
        }
        if (mode === "403") {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: "Not enough permissions" }));
          return;
        }
        res.writeHead(201, { "x-restli-id": "urn:li:share:9001" });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  listenBase = `http://127.0.0.1:${address.port}`;
  const provider = createLinkedInProvider({
    apiBase: listenBase,
    uploadBase: listenBase,
  });

  try {
    const person = await provider.publish({
      platform: "LINKEDIN",
      accountId: "urn:li:person:abc",
      accountType: "Personal Profile",
      accessToken: "token-1",
      media: {},
      caption: "Member post",
    });
    assert.equal(person.ok, true);
    if (!person.ok) return;
    assert.equal(person.externalPostId, "urn:li:share:9001");

    const personPost = captured.find((entry) => entry.path === "/rest/posts");
    assert.equal(JSON.parse(personPost?.body ?? "{}").author, "urn:li:person:abc");
    assert.match(String(personPost?.headers["linkedin-version"]), /^\d{6}$/);
    assert.equal(
      personPost?.headers["x-restli-protocol-version"],
      "2.0.0",
    );

    const org = await provider.publish({
      platform: "LINKEDIN",
      accountId: "12345",
      accessToken: "token-1",
      media: {},
      caption: "Company post",
    });
    assert.equal(org.ok, true);
    const orgPost = captured.filter((entry) => entry.path === "/rest/posts").at(-1);
    assert.equal(
      JSON.parse(orgPost?.body ?? "{}").author,
      "urn:li:organization:12345",
    );

    mode = "401";
    const expired = await provider.publish({
      platform: "LINKEDIN",
      accountId: "urn:li:person:abc",
      accessToken: "expired",
      media: {},
      caption: "Expired",
    });
    assert.equal(expired.ok, false);
    if (expired.ok) return;
    assert.equal(expired.error.code, "CREDENTIALS_MISSING");
    assert.match(expired.error.message, /expired|revoked|reconnect/i);

    mode = "403";
    const forbidden = await provider.publish({
      platform: "LINKEDIN",
      accountId: "urn:li:organization:12345",
      accessToken: "token-1",
      media: {},
      caption: "Forbidden",
    });
    assert.equal(forbidden.ok, false);
    if (forbidden.ok) return;
    assert.equal(forbidden.error.code, "CREDENTIALS_MISSING");
    assert.match(forbidden.error.message, /w_organization_social|permission/i);

    // Local media must be uploaded (it used to be silently dropped).
    mode = "ok";
    const withMedia = await provider.publish({
      platform: "LINKEDIN",
      accountId: "urn:li:person:abc",
      accessToken: "token-1",
      media: { filePath: mediaPath, mimeType: "image/jpeg" },
      caption: "Photo post",
    });
    assert.equal(withMedia.ok, true);
    const register = captured.find((entry) => entry.path.startsWith("/rest/uploads"));
    assert.equal(
      JSON.parse(register?.body ?? "{}").initializeUploadRequest.owner,
      "urn:li:person:abc",
    );
    assert.equal(captured.filter((entry) => entry.method === "PUT").length, 1);
    const mediaPost = captured.filter((entry) => entry.path === "/rest/posts").at(-1);
    assert.equal(
      JSON.parse(mediaPost?.body ?? "{}").content.media.id,
      "urn:li:image:1",
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(mediaPath, { force: true });
  }
});

test("resolveLinkedInAuthor never double-prefixes or guesses a member as an org", () => {
  assert.deepEqual(resolveLinkedInAuthor("urn:li:organization:42"), {
    ok: true,
    urn: "urn:li:organization:42",
    kind: "organization",
  });
  assert.deepEqual(resolveLinkedInAuthor("urn:li:person:abc"), {
    ok: true,
    urn: "urn:li:person:abc",
    kind: "person",
  });
  assert.deepEqual(resolveLinkedInAuthor("42"), {
    ok: true,
    urn: "urn:li:organization:42",
    kind: "organization",
  });
  assert.deepEqual(resolveLinkedInAuthor("abc123", "Personal Profile"), {
    ok: true,
    urn: "urn:li:person:abc123",
    kind: "person",
  });
  assert.equal(resolveLinkedInAuthor("urn:li:group:1").ok, false);
  assert.equal(resolveLinkedInAuthor("  ").ok, false);
});
