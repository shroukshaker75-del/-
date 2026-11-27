import * as cheerio from "cheerio";

// ─── HTML parsing (cheerio) ───────────────────────────────────────────────────
// Pure functions: parse HTML into a plain document, and let scrape.ts decide
// what goes into the final ScrapeResult + signals.

export const MAX_TEXT_LENGTH = 50_000;

export interface PageContentDoc {
  title: string | null;
  metaDescription: string | null;
  metaKeywords: string | null;
  ogTags: { ogTitle: string | null; ogDescription: string | null; ogImage: string | null };
  twitterTags: {
    twitterTitle: string | null;
    twitterDescription: string | null;
    twitterImage: string | null;
  };
  headings: { level: number; text: string }[];
  text: string;
  anchors: { href: string | null; text: string; host: string | null }[];
  buttons: string[];
  images: { src: string | null; alt: string | null }[];
  jsonLdProductNames: string[];
}

const MAX_HEADINGS = 150;

function firstMetaContent($: cheerio.CheerioAPI, selectors: string[]): string | null {
  for (const selector of selectors) {
    const value = $(selector).first().attr("content");
    if (value && value.trim().length > 0) return value.trim();
  }
  return null;
}

function trimText(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function extractJsonLdProductNames($: cheerio.CheerioAPI): string[] {
  const names: string[] = [];

  $('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).text();
    if (!raw || raw.trim().length === 0) return;

    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return; // malformed JSON-LD — ignore
    }

    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node === null || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      const type = record["@type"];
      const typeMatchesProduct =
        typeof type === "string" && type.toUpperCase().includes("PRODUCT");
      const typeList = Array.isArray(type)
        ? type.some((t) => typeof t === "string" && t.toUpperCase().includes("PRODUCT"))
        : false;

      if ((typeMatchesProduct || typeList) && typeof record.name === "string") {
        const name = record.name.trim();
        if (name.length > 0) names.push(name);
      }

      for (const value of Object.values(record)) {
        walk(value);
      }
    };

    walk(data);
  });

  return names.slice(0, 20);
}

export function extractFromHtml(html: string): PageContentDoc {
  const $ = cheerio.load(html);

  const title = trimText($("head > title").first().text());

  const metaDescription = firstMetaContent($, [
    'meta[name="description"]',
    'meta[property="og:description"]',
  ]);
  const metaKeywords = firstMetaContent($, ['meta[name="keywords"]']);

  const ogTitle = firstMetaContent($, ['meta[property="og:title"]']);
  const ogDescription = firstMetaContent($, ['meta[property="og:description"]']);
  const ogImage = firstMetaContent($, ['meta[property="og:image"]']);

  const twitterTitle = firstMetaContent($, ['meta[name="twitter:title"]']);
  const twitterDescription = firstMetaContent($, ['meta[name="twitter:description"]']);
  const twitterImage = firstMetaContent($, ['meta[name="twitter:image"]']);

  const headings: { level: number; text: string }[] = [];
  for (let level = 1; level <= 6; level += 1) {
    $(`h${level}`).each((_, element) => {
      if (headings.length >= MAX_HEADINGS) return;
      const text = trimText($(element).text());
      if (text) headings.push({ level, text });
    });
  }

  let text = $.root()
    .find("body")
    .first()
    .text()
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > MAX_TEXT_LENGTH) {
    text = text.slice(0, MAX_TEXT_LENGTH);
  }

  const anchors: { href: string | null; text: string; host: string | null }[] = [];
  $("a[href]").each((_, element) => {
    const rawHref = $(element).attr("href");
    if (!rawHref) return;
    const href = rawHref.trim();
    if (href.length === 0 || href.startsWith("#") || href.startsWith("javascript:")) return;

    let host: string | null = null;
    try {
      host = new URL(href, "https://base.invalid").hostname;
    } catch {
      host = null;
    }

    anchors.push({ href, text: trimText($(element).text()) ?? "", host });
  });

  const buttons: string[] = [];
  $("button, [role='button'], input[type='submit']").each((_, element) => {
    const tag = element.tagName.toLowerCase();
    let text = "";
    if (tag === "input") {
      text = $(element).attr("value") ?? "";
    } else {
      text = $(element).text();
    }
    const cleaned = trimText(text);
    if (cleaned) buttons.push(cleaned);
  });

  const images: { src: string | null; alt: string | null }[] = [];
  $("img").each((_, element) => {
    const src = $(element).attr("src");
    const alt = trimText($(element).attr("alt"));
    images.push({ src: src?.trim() ?? null, alt });
  });

  const jsonLdProductNames = extractJsonLdProductNames($);

  return {
    title,
    metaDescription,
    metaKeywords,
    ogTags: { ogTitle, ogDescription, ogImage },
    twitterTags: { twitterTitle, twitterDescription, twitterImage },
    headings,
    text,
    anchors,
    buttons,
    images,
    jsonLdProductNames,
  };
}