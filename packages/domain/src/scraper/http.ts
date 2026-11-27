import { publicFetch } from "../server/public-fetch";
import { ScrapeError } from "./errors";

// ─── Direct fetch strategy ────────────────────────────────────────────────────
// Fallback path used when Playwright is unavailable, fails to launch, or the
// page throws a non-HTML response. No browser, just plain HTTP.

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB cap before we stop reading

export interface FetchedPage {
  html: string;
  statusCode: number;
  finalUrl: string;
  loadTimeMs: number;
}

export async function fetchPage(url: string, timeoutMs = 15_000): Promise<FetchedPage> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await publicFetch(url, {


      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9," +
          "image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Upgrade-Insecure-Requests": "1",
      },
    });

    if (response.status === 403 || response.status === 429) {
      throw new ScrapeError(
        `The site blocked the scraper (HTTP ${response.status}).`,
        "BLOCKED",
      );
    }
    if (response.status >= 400) {
      throw new ScrapeError(
        `Failed to scrape ${url}: HTTP ${response.status}.`,
        "HTTP",
      );
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.length > 0 && !/text\/html|text\/plain|application\/xhtml\+xml/i.test(contentType)) {
      throw new ScrapeError(
        `The URL returned ${contentType.split(";")[0]} instead of a web page.`,
        "PARSE",
      );
    }

    const buffer = new Uint8Array(await response.arrayBuffer());
    const html = new TextDecoder()
      .decode(buffer.subarray(0, Math.min(buffer.byteLength, MAX_BODY_BYTES)))
      .substring(0, MAX_BODY_BYTES);

    return {
      html,
      statusCode: response.status,
      finalUrl: response.url || url,
      loadTimeMs: Date.now() - startedAt,
    };
  } catch (error) {
    if (error instanceof ScrapeError) throw error;

    if (error instanceof Error && error.name === "AbortError") {
      throw new ScrapeError(`Timed out while fetching ${url}.`, "TIMEOUT");
    }

    const message = error instanceof Error ? error.message : String(error);
    const code = /getaddrinfo|ENOTFOUND|EAI_AGAIN|DNS/i.test(message) ? "DNS" : "NETWORK";
    throw new ScrapeError(`Could not fetch ${url}: ${message}`, code);
  } finally {
    clearTimeout(timer);
  }
}