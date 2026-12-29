export type ControlCommand = {
  id: string;
  label: string;
  description?: string;
  group: string;
  run: () => void;
};

export type KeyBinds = Record<string, string>;
export type MidiBinds = Record<string, string>;

const BINDS_KEY = "practice-room.bindings";
const MIDI_KEY = "practice-room.midi-bindings";

export const DEFAULT_BINDS: KeyBinds = {
  "transport.play": "Space",
  "transport.restart": "Home",
  "transport.nextBar": "ArrowRight",
  "transport.prevBar": "ArrowLeft",
  "key.up": "ArrowUp",
  "key.down": "ArrowDown",
  "key.reset": "",
  "capo.up": ".",
  "capo.down": ",",
  "chords.simplify": "S",
  "speed.down": "[",
  "speed.up": "]",
  "speed.reset": "\\",
  "loop.toggle": "L",
  "loop.setA": "A",
  "loop.setB": "B",
  "loop.clear": "Shift+L",
  "click.toggle": "M",
  "countin.toggle": "C",
  "practice.free": "1",
  "practice.wait": "2",
  "practice.score": "3",
  "playback.midi": "",
  "edit.undo": "Mod+Z",
  "edit.redo": "Mod+Shift+Z",
  "view.follow": "F",
  "view.lyrics": "Y",
  "view.density": "D",
  "chord.chart": "G",
  "view.focus": "Mod+Shift+F",
  "panel.left": "Mod+B",
  "panel.dock": "Mod+J",
  "panel.inspector": "Mod+Shift+B",
  "palette.open": "Mod+K",
  "help.open": "?",
};

/** Accepts only a plain object whose values are strings, so corrupted storage can never crash spreads or Object.entries. */
function stringRecord(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

export function loadBinds(): KeyBinds {
  try {
    const stored = stringRecord(JSON.parse(localStorage.getItem(BINDS_KEY) || "{}"));
    return { ...DEFAULT_BINDS, ...stored };
  } catch {
    return { ...DEFAULT_BINDS };
  }
}

export function saveBinds(b: KeyBinds) {
  try { localStorage.setItem(BINDS_KEY, JSON.stringify(b)); } catch { /* storage unavailable */ }
}

export function loadMidiBinds(): MidiBinds {
  try {
    const stored = stringRecord(JSON.parse(localStorage.getItem(MIDI_KEY) || "{}"));
    const out: MidiBinds = {};
    for (const [k, v] of Object.entries(stored)) {
      if (/^(cc|note):\d+$/.test(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveMidiBinds(b: MidiBinds) {
  try { localStorage.setItem(MIDI_KEY, JSON.stringify(b)); } catch { /* storage unavailable */ }
}

export function comboOf(e: KeyboardEvent): string {
  const k = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey && (k.length > 1 || /[A-Z]/.test(k))) parts.push("Shift");
  parts.push(k);
  return parts.join("+");
}

export function prettyCombo(c: string): string {
  return c
    .replace("Mod", "⌘/Ctrl")
    .replace("Shift+", "⇧ ")
    .replace("Alt+", "⌥ ")
    .replace("ArrowRight", "→")
    .replace("ArrowLeft", "←")
    .replace("ArrowUp", "↑")
    .replace("ArrowDown", "↓")
    .replace(/\+/g, " ");
}

export function prettyMidi(c: string): string {
  const [kind, num] = c.split(":");
  return kind === "cc" ? `CC ${num}` : `Note ${num}`;
}

/** Stable, portable description of every action and its input links. Code can consume this JSON directly. */
export function buildControlManifest(commands: ControlCommand[], binds: KeyBinds, midiBinds: MidiBinds) {
  return {
    schema: "practice-room.controls/v1",
    app: "Practice Room",
    exportedAt: new Date().toISOString(),
    commands: commands.map((c) => ({
      id: c.id,
      label: c.label,
      description: c.description ?? "",
      group: c.group,
      defaultKey: DEFAULT_BINDS[c.id] ?? null,
    })),
    bindings: commands
      .map((c) => ({ command: c.id, key: binds[c.id] || null, midi: midiBinds[c.id] || null }))
      .filter((b) => b.key || b.midi),
  };
}

export function downloadText(filename: string, text: string, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
