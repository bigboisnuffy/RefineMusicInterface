export type Instrument = "piano" | "guitar" | "bass" | "ukulele" | "chords";

export type Settings = {
  mode: "gpu" | "light";
  quality: "fast" | "best";
  midiAuto: boolean;
  /** Built-in synth backing (drums, bass, guitar, keys). On by default. */
  midiPlayback: boolean;
  countIn: boolean;
  motion: "full" | "reduced";
  /** Harmony view: piano note names, guitar diagrams, bass note, or chord names only. */
  instrument: Instrument;
  /** Nashville number display: "off" | "on" | "both" (show number + chord) */
  nashvilleMode: "off" | "on" | "both";
  /** Count from relative major in minor keys (vs. from minor tonic) */
  nashvilleFromRelativeMajor: boolean;
};

const KEY = "practice-room-settings";
const DEF: Settings = { mode: "light", quality: "fast", midiAuto: false, midiPlayback: true, countIn: true, motion: "full", instrument: "guitar", nashvilleMode: "both", nashvilleFromRelativeMajor: false };
export const SETTINGS_EVENT = "practice-room:settings";

/** Only known keys with valid values survive; corrupted or old storage falls back to defaults. */
function sanitize(raw: unknown): Settings {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    mode: o.mode === "gpu" ? "gpu" : "light",
    quality: o.quality === "best" ? "best" : "fast",
    midiAuto: o.midiAuto === true,
    midiPlayback: o.midiPlayback !== false,
    countIn: o.countIn !== false,
    motion: o.motion === "reduced" ? "reduced" : "full",
    instrument: o.instrument === "piano" || o.instrument === "bass" || o.instrument === "ukulele" || o.instrument === "chords" ? o.instrument : "guitar",
    nashvilleMode: o.nashvilleMode === "on" || o.nashvilleMode === "both" ? o.nashvilleMode : "off",
    nashvilleFromRelativeMajor: o.nashvilleFromRelativeMajor === true,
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
