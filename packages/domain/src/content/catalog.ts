// ─── Content asset + tone catalogs (Features 12 + 13) ────────────────────────
// One catalog for both features: Feature 13's specialized generators are the
// primitives, Feature 12's factory is orchestration on top (one brief → N of
// these types). Enums are Zod-first so every API + prompt shares one source of
// truth; labels + guidance feed the UI dropdowns and the prompt builder.

import { z } from "zod";

// ─── Asset types (the 21 specialized generators) ─────────────────────────────

/** Every copy generator the content domain offers. */
export const ASSET_TYPES = [
  // Distribution formats (Feature 12's launch set)
  "TIKTOK_SCRIPT",
  "INSTAGRAM_REEL",
  "INSTAGRAM_CAROUSEL",
  "FACEBOOK_POST",
  "LINKEDIN_POST",
  "YOUTUBE_SHORT",
  "YOUTUBE_VIDEO",
  "EMAIL",
  "BLOG_POST",
  "AD_COPY",
  // Feature 18 repurpose outputs (added so the content factory covers X + newsletters)
  "X_POST",
  "NEWSLETTER",
  // Omnichannel Multiplier Engine (Content Repurposer recipes)
  "X_THREAD",
  "LINKEDIN_ARTICLE",
  "SEO_BLOG",
  "QUOTE_CARD",
  // Specialized copywriting generators (Feature 13)
  "CAPTION",
  "HOOK",
  "HEADLINE",
  "CTA",
  "PRODUCT_DESCRIPTION",
  "LANDING_PAGE",
  "SCRIPT",
  "UGC_SCRIPT",
  "TESTIMONIAL_REQUEST",
  "PUSH_NOTIFICATION",
  "SMS",
] as const;

export type AssetType = (typeof ASSET_TYPES)[number];

export const AssetTypeSchema = z.enum(ASSET_TYPES);

// ─── Tones ────────────────────────────────────────────────────────────────────

/** Voice register the requested tone shapes (brand-book voice is the base). */
export const ASSET_TONES = [
  "PROFESSIONAL",
  "FUNNY",
  "LUXURY",
  "FRIENDLY",
  "AGGRESSIVE",
  "EDUCATIONAL",
  "GEN_Z",
  "CORPORATE",
] as const;

export type AssetTone = (typeof ASSET_TONES)[number];

export const AssetToneSchema = z.enum(ASSET_TONES);

// ─── Display labels (UI) ──────────────────────────────────────────────────────

/** Human-readable label per asset type (dropdowns, badges, history). */
export const TYPE_LABELS: Record<AssetType, string> = {
  TIKTOK_SCRIPT: "TikTok Script",
  INSTAGRAM_REEL: "Instagram Reel",
  INSTAGRAM_CAROUSEL: "Instagram Carousel",
  FACEBOOK_POST: "Facebook Post",
  LINKEDIN_POST: "LinkedIn Post",
  YOUTUBE_SHORT: "YouTube Short",
  YOUTUBE_VIDEO: "YouTube Video",
  EMAIL: "Email",
  BLOG_POST: "Blog Post",
  AD_COPY: "Ad Copy",
  X_POST: "X / Twitter Post",
  NEWSLETTER: "Newsletter",
  X_THREAD: "X / Twitter Thread",
  LINKEDIN_ARTICLE: "LinkedIn Article",
  SEO_BLOG: "SEO Blog Post",
  QUOTE_CARD: "Quote Card",
  CAPTION: "Caption",
  HOOK: "Hook",
  HEADLINE: "Headline",
  CTA: "CTA",
  PRODUCT_DESCRIPTION: "Product Description",
  LANDING_PAGE: "Landing Page",
  SCRIPT: "Script",
  UGC_SCRIPT: "UGC Script",
  TESTIMONIAL_REQUEST: "Testimonial Request",
  PUSH_NOTIFICATION: "Push Notification",
  SMS: "SMS",
};

/** Human-readable label per tone (dropdowns, badges). */
export const TONE_LABELS: Record<AssetTone, string> = {
  PROFESSIONAL: "Professional",
  FUNNY: "Funny",
  LUXURY: "Luxury",
  FRIENDLY: "Friendly",
  AGGRESSIVE: "Aggressive",
  EDUCATIONAL: "Educational",
  GEN_Z: "Gen Z",
  CORPORATE: "Corporate",
};

// ─── Generation guidance (prompt builder) ────────────────────────────────────

/** One line per type: what the asset's body must contain to be usable. */
export const TYPE_GUIDANCE: Record<AssetType, string> = {
  TIKTOK_SCRIPT:
    "A 15-45s spoken script with scene beats, on-screen text cues and a CTA in the caption space",
  INSTAGRAM_REEL: "A 15-60s reel script with shot-by-shot beats, on-screen text and a caption with CTA",
  INSTAGRAM_CAROUSEL:
    "Slide-by-slide copy (6-8 slides): format EACH slide as '## Slide N: <headline>' on its own line followed by 1-2 body lines, then a '---' separator line; end slide is the CTA",
  FACEBOOK_POST:
    "A feed post of 3-6 short paragraphs with a strong opening line, value body and CTA",
  LINKEDIN_POST:
    "A professional post with a strong first line, insight-driven body, line breaks and a CTA question",
  YOUTUBE_SHORT: "A sub-60s vertical video script with spoken lines, visual directions and a final CTA",
  YOUTUBE_VIDEO: "A full video script: title options, hook, section-by-section beats, mid-roll CTA and outro",
  EMAIL: "Full email copy: subject line (in meta.subject), preview text, greeting, body, CTA and sign-off",
  BLOG_POST: "A structured blog post with an H1-style hook title, section headings, body paragraphs and a closing CTA",
  AD_COPY: "3-5 ad variants, each with a headline, primary text and CTA; keep each variant within ad-platform length limits",
  X_POST: "A single X/Twitter post within the 280-char limit: a sharp hook line, the value in 1-3 lines and a CTA; thread-style numbering if the idea needs more room",
  NEWSLETTER: "A newsletter: subject line (in meta.subject), preview text, a personal opening, 2-4 scannable value sections, and a sign-off CTA",
  X_THREAD:
    "A 5-8 post X/Twitter thread: format EACH post as 'N/M <text ≤280 chars>' on its own block separated by a '---' line; post 1 is the viral hook, posts 2-6 deliver one idea each, final post is the CTA + engagement poll question",
  LINKEDIN_ARTICLE:
    "A long-form LinkedIn thought-leadership article (600-900 words): format with markdown '## ' section headings (opener, 3-5 insight sections, closer), founder voice, closing CTA question",
  SEO_BLOG:
    "An SEO knowledge article (1200-1800 words): format with markdown '# ' title + '## ' H2 sections around the target keyword, intro/body/FAQ with '### ' subheads, 2-3 [internal link: <product>] placeholders, closing CTA",
  QUOTE_CARD:
    "3 stand-alone quote/stat cards: format EACH card as '> <quote or stat, ≤140 chars>' on its own line followed by '— <speaker attribution>' and a '---' separator; designed for 1:1 + 9:16 reuse",
  CAPTION: "A social caption (1-4 short lines) with a hook, value and a light CTA; hashtags in meta.hashtags",
  HOOK: "5-7 scroll-stopping first lines, one per line, each under 12 words",
  HEADLINE: "5-7 headline options, one per line, each under 10 words and specific to the offer",
  CTA: "3-5 CTA options, each a short imperative phrase pairing the action with the benefit",
  PRODUCT_DESCRIPTION: "An e-commerce-ready product description with a benefit-led opening, feature-to-benefit body and a buy CTA",
  LANDING_PAGE: "Full landing page copy: hero headline, subheadline, 3 benefit blocks, social-proof line and CTA button text",
  SCRIPT: "A 30-90s spoken script with a hook, 2-3 message beats and a CTA, marked with pacing beats",
  UGC_SCRIPT: "A natural, unpolished UGC script in first person: relatable opening, authentic experience, soft CTA",
  TESTIMONIAL_REQUEST:
    "A short outreach message asking a happy customer for a testimonial: personal opener, specific ask, easy next step",
  PUSH_NOTIFICATION: "Push copy: title under 30 chars and message under 90 chars, action-oriented",
  SMS: "SMS copy under 160 chars with an immediate hook and clear CTA; no emojis unless the brand voice uses them",
};

/** One line per tone: the voice directive the tone adds on top of the brand voice. */
export const TONE_GUIDANCE: Record<AssetTone, string> = {
  PROFESSIONAL: "Polished and competent — precise words, no slang, confident but never stiff",
  FUNNY: "Light and playful — wit that serves the message, never a joke at the product's expense",
  LUXURY: "Refined and aspirational — sensory detail, exclusivity, generous spacing between ideas",
  FRIENDLY: "Warm and conversational — talk like a helpful friend, contractions welcome",
  AGGRESSIVE: "Direct and high-energy — short punchy lines, strong verbs, urgency without hype",
  EDUCATIONAL: "Clear and teaching-first — one idea at a time, concrete examples, zero jargon",
  GEN_Z: "Fast, casual, current — lowercase energy where fitting, trendy phrasing that stays readable",
  CORPORATE: "Formal and measured — complete sentences, structured claims, credible and calm",
};

// ─── Factory preset (Feature 12's launch set) ────────────────────────────────

/** The 10 distribution types a product-launch batch defaults to in the Factory UI. */
export const FACTORY_PRESET_TYPES = [
  "TIKTOK_SCRIPT",
  "INSTAGRAM_REEL",
  "INSTAGRAM_CAROUSEL",
  "FACEBOOK_POST",
  "LINKEDIN_POST",
  "YOUTUBE_SHORT",
  "YOUTUBE_VIDEO",
  "EMAIL",
  "BLOG_POST",
  "AD_COPY",
] as const;

export type FactoryPresetType = (typeof FACTORY_PRESET_TYPES)[number];
