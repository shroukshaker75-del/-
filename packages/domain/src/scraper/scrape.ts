import { ScrapeResultSchema, type ScrapeResult } from "../scanner/types";
import { ScrapeError } from "./errors";
import { extractFromHtml, type PageContentDoc } from "./extract";
import { renderWithPlaywright } from "./playwright";
import { fetchPage, type FetchedPage } from "./http";
import { normalizeUrl } from "./normalize";
import { computeLinkStats, computeSiteSignals } from "./signals";

// ─── Orchestrator ─────────────────────────────────────────────────────────────
// Prefers a real headless render (Playwright), falling back to a plain HTTP
// fetch. Both paths produce the exact same typed ScrapeResult.

export interface ScrapeOptions {
  timeoutMs?: number;
  /** Force the direct fetch path (useful in constrained environments). */
  prefer?: "playwright" | "fetch";
}

function docToScrapeResult(
  url: string,
  source: { html: string; statusCode: number; finalUrl: string; loadTimeMs: number },
  strategy: ScrapeResult["strategy"],
): ScrapeResult {
  const doc: PageContentDoc = extractFromHtml(source.html);
  const signals = computeSiteSignals(doc);
  const linkStats = computeLinkStats(doc, source.finalUrl);

  const withAlt = doc.images.filter((image) => image.alt !== null && image.alt.length > 0).length;

  const result = {
    url,
    finalUrl: source.finalUrl,
    strategy,
    statusCode: source.statusCode,
    loadTimeMs: source.loadTimeMs,
    title: doc.title ?? "",
    metaDescription: doc.metaDescription,
    metaKeywords: doc.metaKeywords,
    ogTags: doc.ogTags,
    twitterTags: doc.twitterTags,
    headings: doc.headings,
    text: doc.text,
    links: linkStats,
    images: {
      count: doc.images.length,
      withAlt,
      withoutAlt: doc.images.length - withAlt,
    },
    hasCta: signals.hasCta,
    hasContact: signals.hasContact,
    hasSocialLinks: signals.hasSocialLinks,
    hasPricing: signals.hasPricing,
    productNames: signals.productNames,
  };

  const parsed = ScrapeResultSchema.safeParse(result);
  if (!parsed.success) {
    throw new ScrapeError(
      `Scraped data failed validation: ${parsed.error.message}`,
      "PARSE",
    );
  }

  return parsed.data;
}

/**
 * Scrape a website and return a typed, validated ScrapeResult.
 * Throws ScrapeError with a readable code on any failure.
 */
export async function scrapeSite(
  input: string,
  options: ScrapeOptions = {},
): Promise<ScrapeResult> {
  const url = normalizeUrl(input);
  const timeoutMs = options.timeoutMs;

  if (options.prefer !== "fetch") {
    const rendered = await renderWithPlaywright(url, timeoutMs ?? 20_000);
    if (rendered === null) {
      console.warn(
        `[web-scraper] Playwright unavailable or failed for ${url}; falling back to direct fetch.`,
      );
    } else {
      return docToScrapeResult(url, rendered, "playwright");
    }
  }

  const fetched = await fetchPage(url, timeoutMs ?? 15_000);
  return docToScrapeResult(url, fetched, "fetch");
}