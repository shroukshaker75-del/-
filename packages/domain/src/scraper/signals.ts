import type { PageContentDoc } from "./extract";

// ─── Marketing signal detection ───────────────────────────────────────────────
// Best-effort heuristics over the parsed document. Deliberately conservative —
// an audit scored on over-detection would mislead. Kept obvious and documented.

export interface SiteSignals {
  hasCta: boolean;
  hasContact: boolean;
  hasSocialLinks: boolean;
  hasPricing: boolean;
  productNames: string[];
}

const CTA_PATTERN =
  /^(buy|shop|order|get started|start free|start now|try now|try free|free trial|sign up|signup|sign in|book|book now|book a|request a demo|request a quote|get a quote|get quote|contact|contact us|learn more|register|join now|subscribe|get a demo|schedule|call now|download|claim)\b/i;

const CONTACT_EMAIL_PATTERN = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i;
const CONTACT_PHONE_PATTERN = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,4}[\s.-]?\d{4}/;
const CONTACT_ADDRESS_PATTERN =
  /\b(address|street|road|avenue|ave|boulevard|suite|floor|office|headquarters|head office)\b/i;

const PRICE_PATTERN = /[$€£]\s?\d/;
const PRICE_WORD_PATTERN =
  /\b(price|pricing|prices|monthly|per month|one-time|one time|starter plan|pro plan|basic plan|premium plan)\b/i;

const SOCIAL_LINK_HOSTS = [
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "fb.com",
  "x.com",
  "twitter.com",
  "youtube.com",
  "youtu.be",
  "linkedin.com",
  "pinterest.com",
  "snapchat.com",
  "threads.net",
  "wa.me",
  "whatsapp.com",
  "telegram.me",
  "t.me",
];

// Words that show up as h1/h2/h3 on almost any site but are rarely products.
const GENERIC_HEADING_WORDS = new Set([
  "home",
  "about",
  "about us",
  "our story",
  "contact",
  "contact us",
  "services",
  "products",
  "our products",
  "our services",
  "blog",
  "news",
  "faq",
  "faqs",
  "terms",
  "privacy",
  "privacy policy",
  "terms of service",
  "shop",
  "shop now",
  "categories",
  "collections",
  "login",
  "sign in",
  "register",
  "cart",
  "checkout",
  "testimonials",
  "reviews",
  "gallery",
  "videos",
  "podcast",
  "careers",
  "press",
  "media",
  "resources",
  "support",
  "help",
  "get started",
  "learn more",
  "our team",
  "team",
  "partners",
  "clients",
  "portfolio",
  "projects",
  "featured",
  "new arrivals",
  "best sellers",
  "instagram",
  "facebook",
  "twitter",
  "linkedin",
  "youtube",
  "tiktok",
  "search",
  "menu",
  "open menu",
  "close",
  "loading",
]);

/** Detect call-to-action buttons/links ("Buy now", "Get started", "Book a demo", ...). */
export function detectCta(doc: PageContentDoc): boolean {
  for (const text of doc.buttons) {
    if (CTA_PATTERN.test(text.trim())) return true;
  }
  for (const anchor of doc.anchors) {
    if (anchor.text && CTA_PATTERN.test(anchor.text.trim())) return true;
  }
  return false;
}

/** Detect contact signals: email, phone, address keywords, mailto:/tel: links. */
export function detectContact(doc: PageContentDoc): boolean {
  if (CONTACT_EMAIL_PATTERN.test(doc.text)) return true;
  if (CONTACT_ADDRESS_PATTERN.test(doc.text)) return true;
  if (CONTACT_PHONE_PATTERN.test(doc.text)) return true;

  for (const anchor of doc.anchors) {
    if (anchor.href?.startsWith("mailto:")) return true;
    if (anchor.href?.startsWith("tel:")) return true;
    if (anchor.href?.startsWith("whatsapp:")) return true;
    if (/whatsapp|wa\.me/i.test(anchor.href ?? "")) return true;
  }

  return false;
}

/** Detect links to known social networks. */
export function detectSocialLinks(doc: PageContentDoc): boolean {
  for (const anchor of doc.anchors) {
    const host = anchor.host;
    if (host) {
      for (const socialHost of SOCIAL_LINK_HOSTS) {
        if (host === socialHost || host.endsWith(`.${socialHost}`)) return true;
      }
    }
  }
  return false;
}

/** Detect pricing signals: currency symbol + digits, or pricing wording. */
export function detectPricing(doc: PageContentDoc): boolean {
  if (PRICE_PATTERN.test(doc.text)) return true;
  if (PRICE_WORD_PATTERN.test(doc.text) && /\d/.test(doc.text)) return true;
  return false;
}

/**
 * Best-effort product/service name extraction from h1-h3 headings (excluding
 * generic nav language) plus schema.org Product JSON-LD. Max 12 names.
 */
export function extractProductNames(doc: PageContentDoc): string[] {
  const names: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string): void => {
    const name = raw.replace(/\s+/g, " ").trim();
    if (name.length < 2 || name.length > 80) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const words = name.split(" ");
    if (words.length === 1 && GENERIC_HEADING_WORDS.has(words[0]!.toLowerCase())) return;
    if (GENERIC_HEADING_WORDS.has(name.toLowerCase())) return;

    names.push(name);
  };

  for (const heading of doc.headings) {
    if (heading.level > 3) continue;
    push(heading.text);
    if (names.length >= 12) break;
  }

  for (const name of doc.jsonLdProductNames) {
    push(name);
    if (names.length >= 12) break;
  }

  return names.slice(0, 12);
}

export interface LinkStats {
  count: number;
  internal: number;
  external: number;
  topInternal: string[];
  topExternal: string[];
}

const MAX_TOP_LINKS = 5;

/** Split anchors into internal (same domain as final URL) and external. */
export function computeLinkStats(doc: PageContentDoc, finalUrl: string): LinkStats {
  let finalHost: string | null = null;
  try {
    finalHost = new URL(finalUrl).hostname;
  } catch {
    finalHost = null;
  }

  const normalizedHost = (host: string | null): string | null =>
    host ? host.replace(/^www\./, "").toLowerCase() : null;

  const normalizedFinal = normalizedHost(finalHost);

  let internal = 0;
  let external = 0;
  const internalUrls: string[] = [];
  const externalUrls: string[] = [];
  const seenInternal = new Set<string>();
  const seenExternal = new Set<string>();

  for (const anchor of doc.anchors) {
    const href = anchor.href;
    if (href === null) continue;

    const host = normalizedHost(anchor.host);
    if (!host) continue;

    const isInternal = normalizedFinal === host;
    if (isInternal) {
      internal += 1;
      if (!seenInternal.has(href)) {
        seenInternal.add(href);
        internalUrls.push(href);
      }
    } else {
      external += 1;
      if (!seenExternal.has(href)) {
        seenExternal.add(href);
        externalUrls.push(href);
      }
    }
  }

  return {
    count: doc.anchors.length,
    internal,
    external,
    topInternal: internalUrls.slice(0, MAX_TOP_LINKS),
    topExternal: externalUrls.slice(0, MAX_TOP_LINKS),
  };
}

export function computeSiteSignals(doc: PageContentDoc): SiteSignals {
  return {
    hasCta: detectCta(doc),
    hasContact: detectContact(doc),
    hasSocialLinks: detectSocialLinks(doc),
    hasPricing: detectPricing(doc),
    productNames: extractProductNames(doc),
  };
}