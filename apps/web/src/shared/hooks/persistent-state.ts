"use client";

import { useEffect, useRef, useState } from "react";

// ─── Persistent state ────────────────────────────────────────────────────────
// Small localStorage-backed useState replacement so a refresh (or an error
// overlay, or an accidental navigation) never wipes what the user asked for.
//
// Pattern used by every generation studio:
//   const [prompt, setPrompt] = usePersistentState("video-studio:prompt", "");
//
// Design notes:
// - Initial render uses `initial` so server prerender + first client render
//   match (no hydration mismatch). The stored value hydrates in an effect.
// - Writes are skipped until hydration finishes, so mounting never clobbers a
//   stored draft with the default.
// - All failures (private mode, quota, bad JSON) fall back to plain in-memory
//   state — the page keeps working, it just won't survive a refresh.

export function readStoredJSON<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStoredJSON(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode / quota — persistence just won't happen.
  }
}

export function clearStored(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function usePersistentState<T>(
  key: string,
  initial: T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(initial);
  const hydrated = useRef(false);

  useEffect(() => {
    let stored: T = initial;
    let hasStored = false;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw != null) {
        stored = JSON.parse(raw) as T;
        hasStored = true;
      }
    } catch {
      hasStored = false;
    }
    if (hasStored) setValue(stored);
    hydrated.current = true;
  }, [key]); // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.

  useEffect(() => {
    if (!hydrated.current) return;
    writeStoredJSON(key, value);
  }, [key, value]);

  return [value, setValue];
}
