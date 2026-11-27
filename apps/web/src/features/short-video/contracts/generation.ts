

/** Aspect presets → pixel dimensions the Agnes video endpoint accepts. */
export const AGNES_ASPECT_PRESETS = [
  { id: "16:9", label: "16:9", width: 1152, height: 768 },
  { id: "9:16", label: "9:16", width: 768, height: 1152 },
  { id: "1:1", label: "1:1", width: 768, height: 768 },
] as const;
