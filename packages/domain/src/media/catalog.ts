// ─── Media catalogs (Features 14 + 15: Image Studio + Video Studio) ──────────
// Zod-first enums shared by API validation, prompts and the studio UIs; labels
// feed dropdowns/badges, guidance feeds the prompt builder, sizes/requires-
// source encode the per-type generation rules (aspect + source-image needs).

import { z } from "zod";

// ─── Image types (8 product photography + 7 social graphics) ─────────────────

/** Every image generator the Image Studio offers. */
export const IMAGE_TYPES = [
  // Product photography (reference upload required)
  "PHOTO_STUDIO_SHOT",
  "PHOTO_LIFESTYLE_SHOT",
  "PHOTO_PREMIUM_CAMPAIGN",
  "PHOTO_OUTDOOR_SCENE",
  "PHOTO_SOCIAL_POST",
  "PHOTO_ADVERTISEMENT",
  "PHOTO_PRODUCT_COMPARISON",
  "PHOTO_BEFORE_AFTER",
  // Social graphics (brief only, no reference)
  "GRAPHIC_INSTAGRAM_POST",
  "GRAPHIC_INSTAGRAM_STORY",
  "GRAPHIC_INSTAGRAM_CAROUSEL",
  "GRAPHIC_FACEBOOK_GRAPHIC",
  "GRAPHIC_PINTEREST_PIN",
  "GRAPHIC_AD_CREATIVE",
  "GRAPHIC_YOUTUBE_THUMBNAIL",
] as const;

export type ImageType = (typeof IMAGE_TYPES)[number];

export const ImageTypeSchema = z.enum(IMAGE_TYPES);

// ─── Video types (11) + formats ───────────────────────────────────────────────

/** Every video generator the Video Studio offers. */
export const VIDEO_TYPES = [
  "PRODUCT_DEMO",
  "UGC",
  "TALKING_HEAD",
  "FACELESS",
  "ADVERTISEMENT",
  "TESTIMONIAL",
  "EDUCATIONAL",
  "STORYTELLING",
  "BEFORE_AFTER",
  "LISTICLE",
  "TUTORIAL",
] as const;

export type VideoType = (typeof VIDEO_TYPES)[number];

export const VideoTypeSchema = z.enum(VIDEO_TYPES);

/** Short-form vertical (Reels/TikTok/Shorts) vs long-form horizontal. */
export const VIDEO_FORMATS = ["SHORT", "LONG"] as const;

export type VideoFormat = (typeof VIDEO_FORMATS)[number];

export const VideoFormatSchema = z.enum(VIDEO_FORMATS);

// ─── Display labels (UI) ──────────────────────────────────────────────────────

/** Human-readable label per image type (dropdowns, badges, history). */
export const IMAGE_TYPE_LABELS: Record<ImageType, string> = {
  PHOTO_STUDIO_SHOT: "Studio Shot",
  PHOTO_LIFESTYLE_SHOT: "Lifestyle Shot",
  PHOTO_PREMIUM_CAMPAIGN: "Premium Campaign Shot",
  PHOTO_OUTDOOR_SCENE: "Outdoor Scene",
  PHOTO_SOCIAL_POST: "Social Post Photo",
  PHOTO_ADVERTISEMENT: "Photo Advertisement",
  PHOTO_PRODUCT_COMPARISON: "Product Comparison",
  PHOTO_BEFORE_AFTER: "Before / After",
  GRAPHIC_INSTAGRAM_POST: "Instagram Post",
  GRAPHIC_INSTAGRAM_STORY: "Instagram Story",
  GRAPHIC_INSTAGRAM_CAROUSEL: "Instagram Carousel",
  GRAPHIC_FACEBOOK_GRAPHIC: "Facebook Graphic",
  GRAPHIC_PINTEREST_PIN: "Pinterest Pin",
  GRAPHIC_AD_CREATIVE: "Ad Creative",
  GRAPHIC_YOUTUBE_THUMBNAIL: "YouTube Thumbnail",
};

/** Human-readable label per video type (dropdowns, badges, history). */
export const VIDEO_TYPE_LABELS: Record<VideoType, string> = {
  PRODUCT_DEMO: "Product Demo",
  UGC: "UGC Style",
  TALKING_HEAD: "Talking Head",
  FACELESS: "Faceless",
  ADVERTISEMENT: "Video Advertisement",
  TESTIMONIAL: "Testimonial",
  EDUCATIONAL: "Educational / Explainer",
  STORYTELLING: "Storytelling",
  BEFORE_AFTER: "Before / After",
  LISTICLE: "Listicle",
  TUTORIAL: "Tutorial",
};

/** Human-readable label per video format. */
export const FORMAT_LABELS: Record<VideoFormat, string> = {
  SHORT: "Short-form (vertical)",
  LONG: "Long-form (horizontal)",
};

// ─── Generation guidance (prompt builder) ─────────────────────────────────────

/** Composition/aspect/duration rules per image type, prompt-facing. */
export const IMAGE_TYPE_GUIDANCE: Record<ImageType, string> = {
  PHOTO_STUDIO_SHOT:
    "clean seamless studio background, soft key light plus fill light, 45-degree hero angle, product centered, generous negative space, commercial product photography",
  PHOTO_LIFESTYLE_SHOT:
    "product in a real-life context (home, desk, hand, table), natural window light, shallow depth of field, candid composition, believable human scale",
  PHOTO_PREMIUM_CAMPAIGN:
    "high-end campaign aesthetic, dramatic directional lighting, rich shadows, luxurious props and surfaces, editorial magazine composition, aspirational mood",
  PHOTO_OUTDOOR_SCENE:
    "product in an outdoor setting (street, park, terrace), natural daylight, environmental context that fits the product's use case, authentic colors",
  PHOTO_SOCIAL_POST:
    "scroll-stopping social feed photo, bold contrast, tight crop on the product, vibrant but brand-consistent colors, thumb-stopping composition",
  PHOTO_ADVERTISEMENT:
    "ad-ready hero image, clear focal product, campaign-style lighting, space for headline copy at the top or side, polished commercial finish",
  PHOTO_PRODUCT_COMPARISON:
    "side-by-side split composition comparing two product states, versions or the product against the old way, clearly separated halves, consistent lighting across both sides",
  PHOTO_BEFORE_AFTER:
    "two-panel before-and-after composition, left panel showing the problem state and right panel the improved state with the product, identical camera angle in both panels",
  GRAPHIC_INSTAGRAM_POST:
    "feed-square graphic, bold focal visual, brand palette, balanced negative space, single clear message, no photographic texture unless it carries the message",
  GRAPHIC_INSTAGRAM_STORY:
    "full-bleed vertical story graphic, top and bottom safe margins kept clear (UI overlays), bold central visual, brand palette, vertical flow",
  GRAPHIC_INSTAGRAM_CAROUSEL:
    "carousel cover slide graphic, one hero message plus a clear visual hook that invites the swipe, consistent brand layout that repeats across slides",
  GRAPHIC_FACEBOOK_GRAPHIC:
    "feed-format graphic, strong focal point, readable at thumbnail size, generous copy space, brand palette, non-intrusive background",
  GRAPHIC_PINTEREST_PIN:
    "tall vertical pin graphic, strong top hook area, stacked visual flow, keyword-friendly clean layout, brand palette, high contrast",
  GRAPHIC_AD_CREATIVE:
    "performance-ad graphic, product hero on brand background, decisive visual hierarchy, clear copy zone for headline and CTA, thumb-stopping color contrast",
  GRAPHIC_YOUTUBE_THUMBNAIL:
    "high-contrast YouTube thumbnail composition, one dominant subject, exaggerated expression or focal element when a person is shown, bold readable title text of 3-6 words, click-worthy curiosity",
};

/** Composition/motion/duration rules per video type, prompt-facing. */
export const VIDEO_TYPE_GUIDANCE: Record<VideoType, string> = {
  PRODUCT_DEMO:
    "show the product in use, hands-on interaction, close-ups of key features, one clear problem-solution beat, steady confident camera",
  UGC:
    "self-shot handheld look, slightly imperfect framing, natural light, first-person voice-over or on-screen text, authentic creator energy, no polish",
  TALKING_HEAD:
    "single presenter speaking to camera, medium close-up, clean background, captions baked in, one clear message with a strong first sentence",
  FACELESS:
    "no person on camera: hands, objects, b-roll, screen recordings and text overlays carry the story, satisfying motion, ambient or voice-over audio",
  ADVERTISEMENT:
    "ad-style pacing: hook in the first two seconds, product hero shots, problem-solution arc, brand end-card with logo and CTA",
  TESTIMONIAL:
    "customer-style testimonial, believable real-person delivery, quote-driven structure, subtle product cutaways, emotional authenticity",
  EDUCATIONAL:
    "teach one concept clearly: hook the question, explain step by step with visuals, recap the takeaway, explainer-style motion graphics or demo footage",
  STORYTELLING:
    "narrative arc with beginning, tension and resolution, cinematic pacing, emotion-led music beats, product as the story's turning point",
  BEFORE_AFTER:
    "open on the frustrating 'before' state, transition beat, reveal the satisfying 'after' with the product, split-screen or cut comparison",
  LISTICLE:
    "counted list format (e.g. 3-5 items), fast cuts per item, on-screen numbers and labels, snappy payoff item last",
  TUTORIAL:
    "step-by-step how-to: number each step, show the action while naming it, close-ups on the critical moves, end with the finished result",
};

// ─── Per-type sizing rules ───────────────────────────────────────────────────

/** Aspect + pixel-size strings per image type (prompt + UI hints). */
export const IMAGE_TYPE_SIZES: Record<
  ImageType,
  { aspectRatio: string; size: string }
> = {
  PHOTO_STUDIO_SHOT: { aspectRatio: "1:1", size: "1024x1024" },
  PHOTO_LIFESTYLE_SHOT: { aspectRatio: "4:5", size: "1024x1280" },
  PHOTO_PREMIUM_CAMPAIGN: { aspectRatio: "4:5", size: "1024x1280" },
  PHOTO_OUTDOOR_SCENE: { aspectRatio: "1:1", size: "1024x1024" },
  PHOTO_SOCIAL_POST: { aspectRatio: "4:5", size: "1024x1280" },
  PHOTO_ADVERTISEMENT: { aspectRatio: "1:1", size: "1024x1024" },
  PHOTO_PRODUCT_COMPARISON: { aspectRatio: "1:1", size: "1024x1024" },
  PHOTO_BEFORE_AFTER: { aspectRatio: "1:1", size: "1024x1024" },
  GRAPHIC_INSTAGRAM_POST: { aspectRatio: "1:1", size: "1024x1024" },
  GRAPHIC_INSTAGRAM_STORY: { aspectRatio: "9:16", size: "1080x1920" },
  GRAPHIC_INSTAGRAM_CAROUSEL: { aspectRatio: "4:5", size: "1024x1280" },
  GRAPHIC_FACEBOOK_GRAPHIC: { aspectRatio: "1:1", size: "1024x1024" },
  GRAPHIC_PINTEREST_PIN: { aspectRatio: "2:3", size: "1000x1500" },
  GRAPHIC_AD_CREATIVE: { aspectRatio: "1:1", size: "1024x1024" },
  GRAPHIC_YOUTUBE_THUMBNAIL: { aspectRatio: "16:9", size: "1280x720" },
};

/** True when the type requires a source product image (image-to-image). */
export const REQUIRES_SOURCE: Record<ImageType, boolean> = {
  PHOTO_STUDIO_SHOT: true,
  PHOTO_LIFESTYLE_SHOT: true,
  PHOTO_PREMIUM_CAMPAIGN: true,
  PHOTO_OUTDOOR_SCENE: true,
  PHOTO_SOCIAL_POST: true,
  PHOTO_ADVERTISEMENT: true,
  PHOTO_PRODUCT_COMPARISON: true,
  PHOTO_BEFORE_AFTER: true,
  GRAPHIC_INSTAGRAM_POST: false,
  GRAPHIC_INSTAGRAM_STORY: false,
  GRAPHIC_INSTAGRAM_CAROUSEL: false,
  GRAPHIC_FACEBOOK_GRAPHIC: false,
  GRAPHIC_PINTEREST_PIN: false,
  GRAPHIC_AD_CREATIVE: false,
  GRAPHIC_YOUTUBE_THUMBNAIL: false,
};

/** Format-driven aspect + duration rules (Veo constraints: 8s short, 30s long). */
export const VIDEO_FORMAT_RULES: Record<
  VideoFormat,
  { aspectRatio: string; durationSeconds: number }
> = {
  SHORT: { aspectRatio: "9:16", durationSeconds: 8 },
  LONG: { aspectRatio: "16:9", durationSeconds: 30 },
};
