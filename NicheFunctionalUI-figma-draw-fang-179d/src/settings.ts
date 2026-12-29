export type Settings = {
  mode: "gpu" | "light";
  quality: "fast" | "best";
  midiAuto: boolean;
  /** Built-in synth backing (drums, bass, guitar, keys). Off by default. */
  midiPlayback: boolean;
  countIn: boolean;
  motion: "full" | "reduced";
};

const KEY = "practice-room-settings";
const DEF: Settings = { mode: "light", quality: "fast", midiAuto: false, midiPlayback: false, countIn: true, motion: "full" };
export const SETTINGS_EVENT = "practice-room:settings";

/** Only known keys with valid values survive; corrupted or old storage falls back to defaults. */
function sanitize(raw: unknown): Settings {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    mode: o.mode === "gpu" ? "gpu" : "light",
    quality: o.quality === "best" ? "best" : "fast",
    midiAuto: o.midiAuto === true,
    midiPlayback: o.midiPlayback === true,
    countIn: o.countIn !== false,
    motion: o.motion === "reduced" ? "reduced" : "full",
  };
}

let cached: Settings | null = null;

export const loadSettings = (): Settings => {
  if (cached) return { ...cached };
  try {
    cached = sanitize(JSON.parse(localStorage.getItem(KEY) || "{}"));
  } catch {
    cached = { ...DEF };
  }
  return { ...cached };
};

export const saveSettings = (s: Settings) => {
  cached = sanitize(s);
  try { localStorage.setItem(KEY, JSON.stringify(cached)); } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: cached }));
};

export const prefersReducedMotion = () =>
  loadSettings().motion === "reduced" ||
  (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
