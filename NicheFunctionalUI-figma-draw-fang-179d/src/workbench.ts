import type { StemId } from "./audio";

export type NamedLoop = { id: number; name: string; a: number; b: number };
export type LeftTab = "songs" | "loops" | "analysis" | "controls";
export type DockTab = "keys" | "mixer";
export type StemState = Record<StemId, { vol: number; mute: boolean; solo: boolean }>;

export const STEMS: { id: StemId; label: string; note: string }[] = [
  { id: "drums", label: "Drums", note: "not transposed" },
  { id: "bass", label: "Bass", note: "mono bus" },
  { id: "guitar", label: "Guitar", note: "6-stem model" },
  { id: "keys", label: "Piano", note: "weakest stem" },
  { id: "vocals", label: "Vocals", note: "no preview synth" },
];

export const STAGES = [
  { id: "beats", label: "Beats & bars", tool: "Beat This!" },
  { id: "key", label: "Key", tool: "Chroma profiles" },
  { id: "chords", label: "Chords", tool: "BTC" },
  { id: "stems", label: "Split stems", tool: "Demucs" },
  { id: "notes", label: "Transcribe notes", tool: "Basic Pitch" },
  { id: "sections", label: "Label sections", tool: "All-In-One" },
  { id: "lyrics", label: "Lyrics", tool: "Whisper small" },
] as const;

export const BG_STAGES = ["stems", "notes", "sections", "lyrics"] as const;
export const BG_BASE_MS = { stems: 1600, notes: 1400, sections: 1200, lyrics: 1600 };
export const TICK = 250;

export const LO = 48; // C3
export const HI = 83; // B5
export const BLACK = new Set([1, 3, 6, 8, 10]);
export const ROOT_PC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
