/**
 * Public music library for the Edit Studio (Q6): Wikimedia Commons audio —
 * keyless, hotlinkable, license-tagged. Lets owners pick a background bed
 * without uploading their own mp3. Tracks that require attribution are
 * labeled, never hidden: "credit the artist" is the price of free.
 */

export interface LibraryTrack {
  title: string;
  artist: string | null;
  url: string;
  pageUrl: string;
  mime: string;
  sizeMB: number;
  /** Short license, e.g. "CC BY 4.0", "CC0", "Public domain". */
  license: string;
  /** True when the license requires crediting the artist. */
  attributionRequired: boolean;
}


/** Mood presets → Commons search phrases (instrumental beds, no vocals). */
export const MUSIC_MOODS: Record<string, { label: string; query: string }> = {
  calm: { label: "Calm", query: "calm ambient background music" },
  happy: { label: "Happy", query: "happy upbeat background music" },
  upbeat: { label: "Upbeat", query: "upbeat energetic background music" },
  cinematic: { label: "Cinematic", query: "cinematic epic background music" },
  corporate: { label: "Corporate", query: "corporate motivational background music" },
  funny: { label: "Playful", query: "funny playful background music" },
};
