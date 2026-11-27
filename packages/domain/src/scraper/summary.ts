import { ScrapeSummarySchema, type ScrapeResult, type ScrapeSummary } from "../scanner/types";

// ─── Lightweight summary for API responses ───────────────────────────────────
// Keeps the network payload small while still showing the interesting parts of
// a scrape in the UI, without ever sending the full page text.

export function buildScrapeSummary(scraped: ScrapeResult): ScrapeSummary {
  const summary = {
    url: scraped.url,
    finalUrl: scraped.finalUrl,
    strategy: scraped.strategy,
    statusCode: scraped.statusCode,
    loadTimeMs: scraped.loadTimeMs,
    title: scraped.title,
    metaDescription: scraped.metaDescription,
    headingCount: scraped.headings.length,
    linksCount: scraped.links.count,
    internalLinks: scraped.links.internal,
    externalLinks: scraped.links.external,
    imagesCount: scraped.images.count,
    imagesWithAlt: scraped.images.withAlt,
    hasCta: scraped.hasCta,
    hasContact: scraped.hasContact,
    hasSocialLinks: scraped.hasSocialLinks,
    hasPricing: scraped.hasPricing,
    productNames: scraped.productNames,
  };

  const parsed = ScrapeSummarySchema.safeParse(summary);
  if (!parsed.success) {
    throw new Error(`Failed to build scrape summary: ${parsed.error.message}`);
  }

  return parsed.data;
}