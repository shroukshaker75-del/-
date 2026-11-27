import { publicFetch } from "../server/public-fetch";
import "./http";

// ─── Playwright strategy ──────────────────────────────────────────────────────
// Primary path: real headless Chromium so JavaScript-heavy sites (SPAs, client
// side renders) produce the same DOM a human would see.
//
// Import is dynamic and the whole function is wrapped in try/catch: when the
// Playwright package or a browser binary is missing (e.g. a container without
// `npx playwright install`), this returns null and scrape.ts degrades to the
// plain fetch strategy with a warning instead of failing the request.

export interface RenderedPage {
  html: string;
  statusCode: number;
  finalUrl: string;
  loadTimeMs: number;
}

export async function renderWithPlaywright(
  url: string,
  timeoutMs = 20_000,
): Promise<RenderedPage | null> {
  try {
    const { chromium } = await import("playwright");

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await context.route("**/*", async route => {
        try {
          if (route.request().method() !== "GET") return await route.abort();
          const response = await publicFetch(route.request().url(), { method: "GET" });
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
        } catch { await route.abort(); }
      });
      const page = await context.newPage();
      await page.setViewportSize({ width: 1280, height: 900 });
      const startedAt = Date.now();
      const response = await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: timeoutMs,
      });

      // Give client-side rendered content a beat to paint before snapshotting.
      await page.waitForTimeout(1200);

      const html = await page.content();
      const statusCode = response?.status() ?? 200;
      if (statusCode >= 400) return null; // let the fetch strategy surface the true status

      return {
        html,
        statusCode,
        finalUrl: page.url(),
        loadTimeMs: Date.now() - startedAt,
      };
    } finally {
      await browser.close();
    }
  } catch {
    // Unavailable / unusable in this environment — caller falls back to fetch.
    return null;
  }
}