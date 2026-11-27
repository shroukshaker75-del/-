import { type LibraryTrack } from "../contracts/music";


const AUDIO_MIME_PRIORITY: Record<string, number> = {
  "audio/mpeg": 0,
  "audio/mp3": 0,
  "audio/ogg": 1,
  "audio/flac": 2,
  "audio/wav": 3,
  "audio/x-wav": 3,
};

function cleanTitle(fileTitle: string): string {
  return fileTitle
    .replace(/^File:/, "")
    .replace(/\.(mp3|ogg|wav|flac|m4a|opus)$/i, "")
    .replace(/_/g, " ")
    .replace(/\s*\(ISRC[^)]*\)/i, "")
    .trim()
    .slice(0, 80);
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .trim()
    .slice(0, 80) || "Unknown artist";
}

/** Search Commons for instrumental beds. Never throws — returns [] on failure. */
export async function searchLibraryMusic(query: string, limit = 12): Promise<LibraryTrack[]> {
  // Commons full-text search is flaky per request (identical queries
  // alternate between hits and nothing), so: retry the phrase, then back
  // off to shorter queries before giving up.
  const words = query.split(/\s+/).filter(Boolean);
  const attempts = [
    query,
    query,
    words.slice(0, 3).join(" "),
    words.find((w) => !["background", "music", "free"].includes(w.toLowerCase())) ?? query,
  ];
  for (const q of attempts) {
    const tracks = await searchOnce(q, limit);
    if (tracks.length > 0) return tracks;
    await new Promise((r) => setTimeout(r, 800));
  }
  return [];
}

async function searchOnce(query: string, limit: number): Promise<LibraryTrack[]> {
  try {
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      generator: "search",
      gsrsearch: `filetype:audio ${query}`,
      gsrnamespace: "6",
      gsrlimit: String(Math.min(30, Math.max(5, limit))),
      prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiextmetadatafilter: "LicenseShortName|AttributionRequired|Artist",
      origin: "*",
    });
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, {
      headers: { "User-Agent": "AI-Marketing-OS/1.0 (background-music-library)" },
    });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      query?: {
        pages?: {
          title?: string;
          imageinfo?: {
            url?: string;
            descriptionurl?: string;
            size?: number;
            mime?: string;
            extmetadata?: {
              LicenseShortName?: { value?: string };
              AttributionRequired?: { value?: string };
              Artist?: { value?: string };
            };
          }[];
        }[];
      };
    };
    const tracks: LibraryTrack[] = [];
    for (const page of body.query?.pages ?? []) {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info.mime?.startsWith("audio/")) continue;
      // Playable beds only: MIDI has no synth in the render engine.
      if (!/mp3|mpeg|ogg|opus|wav|flac|m4a|mp4|aac/i.test(info.mime)) continue;
      const sizeMB = (info.size ?? 0) / 1048576;
      if (sizeMB > 64) continue; // engine cap is 64MB; don't offer what it refuses
      tracks.push({
        title: cleanTitle(page.title ?? "Untitled track"),
        artist: info.extmetadata?.Artist ? stripHtml(info.extmetadata.Artist.value ?? "") : null,
        url: info.url.split("?")[0],
        pageUrl: info.descriptionurl ?? "",
        mime: info.mime,
        sizeMB: Math.round(sizeMB * 10) / 10,
        license: info.extmetadata?.LicenseShortName?.value?.trim() || "see page",
        attributionRequired: info.extmetadata?.AttributionRequired?.value === "true",
      });
    }
    // mp3 first (small, universal), then by size.
    tracks.sort(
      (a, b) =>
        (AUDIO_MIME_PRIORITY[a.mime] ?? 9) - (AUDIO_MIME_PRIORITY[b.mime] ?? 9) ||
        a.sizeMB - b.sizeMB,
    );
    return tracks.slice(0, limit);
  } catch {
    return [];
  }
}
