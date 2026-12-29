export type Settings = { mode: "gpu" | "light"; quality: "fast" | "best"; midiAuto: boolean; countIn: boolean };
const KEY = "practice-room-settings";
const DEF: Settings = { mode: "light", quality: "fast", midiAuto: false, countIn: true };
export const loadSettings = (): Settings => {
  try { return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return DEF; }
};
export const saveSettings = (s: Settings) => localStorage.setItem(KEY, JSON.stringify(s));
