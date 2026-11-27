import test from "node:test";
import assert from "node:assert/strict";

// â”€â”€â”€ pollinations-image.test.ts â€” keyed Pollinations.ai image provider â”€â”€â”€â”€â”€â”€â”€

const POLLINATIONS_KEY = "test-pollinations-key";

function installFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

test("builds the prompt URL with model + size and sends the API key via Bearer", async () => {
  let requestedUrl = "";
  let requestedAuth = "";
  const restore = installFetch(async (input, init) => {
    requestedUrl = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    requestedAuth = headers?.["Authorization"] ?? "";
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "Content-Type": "image/jpeg" },
    });
  });
  try {
    process.env.POLLINATIONS_API_KEY = POLLINATIONS_KEY;
    const { PollinationsImageGateway } = await import("./pollinations-image");
    const gateway = new PollinationsImageGateway();
    const result = await gateway.generate("hello world", {
      model: "black-forest-labs/flux.1-schnell",
      size: "1024x1024",
    });

    assert.equal(
      requestedUrl,
      "https://gen.pollinations.ai/image/hello%20world?model=black-forest-labs%2Fflux.1-schnell&width=1024&height=1024",
    );
    assert.equal(requestedAuth, `Bearer ${POLLINATIONS_KEY}`);
    assert.equal(result.url, "data:image/jpeg;base64,AQID");
    assert.equal(result.contentType, "image/jpeg");
    assert.deepEqual(result.metadata, {
      model: "black-forest-labs/flux.1-schnell",
      provider: "pollinations",
    });
    assert.equal(result.width, 1024);
    assert.equal(result.height, 1024);
  } finally {
    delete process.env.POLLINATIONS_API_KEY;
    restore();
  }
});

test("defaults to FLUX.1 Schnell and omits width/height when no size is given", async () => {
  let requestedUrl = "";
  const restore = installFetch(async (input) => {
    requestedUrl = String(input);
    return new Response(new Uint8Array([7]), {
      status: 200,
      headers: { "Content-Type": "image/png" },
    });
  });
  try {
    const { PollinationsImageGateway } = await import("./pollinations-image");
    const result = await new PollinationsImageGateway({
      apiKey: POLLINATIONS_KEY,
    }).generate("a cat");
    assert.equal(
      requestedUrl,
      "https://gen.pollinations.ai/image/a%20cat?model=black-forest-labs%2Fflux.1-schnell",
    );
    assert.equal(result.url, "data:image/png;base64,Bw==");
    assert.equal(result.metadata?.model, "black-forest-labs/flux.1-schnell");
  } finally {
    restore();
  }
});

test("non-ok response throws with the provider status", async () => {
  const restore = installFetch(async () => {
    return new Response("rate limited", { status: 429 });
  });
  try {
    const { PollinationsImageGateway } = await import("./pollinations-image");
    await assert.rejects(
      () =>
        new PollinationsImageGateway({ apiKey: POLLINATIONS_KEY }).generate(
          "a cat",
        ),
      /Pollinations image API error 429/,
    );
  } finally {
    restore();
  }
});

test("constructor throws without a POLLINATIONS_API_KEY", async () => {
  delete process.env.POLLINATIONS_API_KEY;
  const { PollinationsImageGateway } = await import("./pollinations-image");
  assert.throws(
    () => new PollinationsImageGateway(),
    /POLLINATIONS_API_KEY is not set/,
  );
});

test("image-to-image posts the reference photo to /v1/images/edits", async () => {
  let requestedUrl = "";
  let method = "";
  let requestedAuth = "";
  const restore = installFetch(async (input, init) => {
    requestedUrl = String(input);
    method = init?.method ?? "";
    const headers = init?.headers as Record<string, string> | undefined;
    requestedAuth = headers?.["Authorization"] ?? "";
    return new Response(
      JSON.stringify({
        created: 1,
        data: [{ b64_json: "AQI=" }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });
  try {
    const { PollinationsImageGateway } = await import("./pollinations-image");
    const result = await new PollinationsImageGateway({
      apiKey: POLLINATIONS_KEY,
    }).generate("make it a dark studio product shot", {
      model: "black-forest-labs/flux.1-schnell",
      size: "1024x1024",
      referenceImage: {
        data: Buffer.from([1, 2, 3]).toString("base64"),
        mimeType: "image/png",
      },
    });

    assert.equal(method, "POST");
    assert.equal(requestedUrl, "https://gen.pollinations.ai/v1/images/edits");
    assert.equal(requestedAuth, `Bearer ${POLLINATIONS_KEY}`);
    assert.equal(result.url, "data:image/png;base64,AQI=");
    assert.equal(result.metadata?.mode, "image-to-image");
  } finally {
    restore();
  }
});
