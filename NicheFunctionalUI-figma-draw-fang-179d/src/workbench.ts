import type { StemId } from "./audio";

export type NamedLoop = { id: number; name: string; a: number; b: number };
export type LeftTab = "songs" | "loops" | "sections" | "mixer" | "analysis" | "controls";
export type DockTab = "keys" | "analysis";
export type SplitTab = "roll" | "lyrics";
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

/* ---------- workspace layout (persisted) ---------- */

export type CentreTab = "chords" | "roll" | "lyrics";

export type LayoutPref = {
  sideW: number;
  inspW: number;
  leftTab: LeftTab | null;
  inspectorOpen: boolean;
  dockOpen: boolean;
  dockTab: DockTab;
  centreTab: CentreTab;
  split: boolean;
  splitTab: SplitTab;
  perRow: number;
  railOrder: LeftTab[];
  editMode: boolean;
};

export type PresetName = "practice" | "edit" | "perform";

const LAYOUT_KEY = "practice-room.layout.v1";

export const DEFAULT_LAYOUT: LayoutPref = {
  sideW: 288,
  inspW: 312,
  leftTab: "songs",
  inspectorOpen: true,
  dockOpen: false,
  dockTab: "keys",
  centreTab: "chords",
  split: false,
  splitTab: "roll",
  perRow: 4,
  railOrder: ["songs", "loops", "sections", "mixer", "analysis", "controls"],
  editMode: false,
};

export const LEFT_TABS: LeftTab[] = ["songs", "loops", "sections", "mixer", "analysis", "controls"];
const DOCK_TABS: DockTab[] = ["keys", "analysis"];
const CENTRE_TABS: CentreTab[] = ["chords", "roll", "lyrics"];
const SPLIT_TABS: SplitTab[] = ["roll", "lyrics"];

export function loadLayout(): Partial<LayoutPref> {
  try {
    const o = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}");
    if (!o || typeof o !== "object") return {};
    const out: Partial<LayoutPref> = {};
    if (typeof o.sideW === "number") out.sideW = clamp(Math.round(o.sideW), 200, 480);
    if (typeof o.inspW === "number") out.inspW = clamp(Math.round(o.inspW), 220, 560);
    if (o.leftTab === null || LEFT_TABS.includes(o.leftTab)) out.leftTab = o.leftTab;
    if (typeof o.inspectorOpen === "boolean") out.inspectorOpen = o.inspectorOpen;
    if (typeof o.dockOpen === "boolean") out.dockOpen = o.dockOpen;
    if (DOCK_TABS.includes(o.dockTab)) out.dockTab = o.dockTab;
    if (CENTRE_TABS.includes(o.centreTab)) out.centreTab = o.centreTab;
    if (typeof o.split === "boolean") out.split = o.split;
    if (SPLIT_TABS.includes(o.splitTab)) out.splitTab = o.splitTab;
    if (o.perRow === 2 || o.perRow === 4 || o.perRow === 8) out.perRow = o.perRow;
    if (Array.isArray(o.railOrder)) {
      const seen = new Set<LeftTab>();
      const order = o.railOrder.filter((t: LeftTab) => LEFT_TABS.includes(t) && !seen.has(t) && seen.add(t));
      for (const t of LEFT_TABS) if (!seen.has(t)) order.push(t);
      out.railOrder = order;
    }
    if (typeof o.editMode === "boolean") out.editMode = o.editMode;
    return out;
  } catch {
    return {};
  }
}

export function saveLayout(p: LayoutPref) {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
}

/** Named workspace arrangements. Everything is recoverable — presets only move panels and tabs. */
export const LAYOUT_PRESETS: Record<PresetName, Partial<LayoutPref>> = {
  practice: {
    leftTab: "songs", inspectorOpen: true, dockOpen: false,
    centreTab: "chords", split: false,
  },
  edit: {
    leftTab: "loops", inspectorOpen: true, dockOpen: true, dockTab: "analysis",
    centreTab: "chords", split: true, splitTab: "roll",
  },
  perform: {
    leftTab: null, inspectorOpen: false, dockOpen: true, dockTab: "keys",
    centreTab: "lyrics", split: false,
  },
};

/* ---------- custom layout presets ---------- */

export type CustomPreset = { id: string; name: string; pref: Partial<LayoutPref> };

const PRESETS_KEY = "practice-room.presets.v1";

export function loadCustomPresets(): CustomPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PRESETS_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.pref && typeof p.pref === "object")
      .map((p) => ({ id: p.id, name: String(p.name).slice(0, 40), pref: p.pref }));
  } catch { return []; }
}

export function saveCustomPreset(name: string, pref: Partial<LayoutPref>): CustomPreset[] {
  const list = [...loadCustomPresets(), { id: `p${Date.now().toString(36)}`, name: name.slice(0, 40) || "My layout", pref }];
  try { localStorage.setItem(PRESETS_KEY, JSON.stringify(list.slice(-12))); } catch { /* storage unavailable */ }
  return list.slice(-12);
}

export function deleteCustomPreset(id: string): CustomPreset[] {
  const list = loadCustomPresets().filter((p) => p.id !== id);
  try { localStorage.setItem(PRESETS_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
  return list;
}
