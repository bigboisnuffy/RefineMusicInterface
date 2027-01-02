import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { loadSettings, prefersReducedMotion, saveSettings } from "./settings";
import { applyCustomizationToRoot, loadCustomization, saveCustomization, type UiCustomization } from "./customize";
import { db, useTrack, type Track } from "./db";
import { analyseTrack, cancelTrack, importBusy as importInProgress, retryTrack, useImportState, useServerInfo } from "./importer";
import ImportStage from "./ImportStage";
import { Engine, type StemId } from "./audio";
import { StretchEngine } from "./stretch";
import * as Tone from "tone";
import { ToneTransport } from "./ToneTransport";
import { SECTION_TONE, SONG, type Bar, type Section } from "./song";
import {
  chordBass, chordRoot, chordTones, chordToNashville, isValidChord, noteName, pcOf, prefersFlats, simplifyChord, transposeChord,
} from "./theory";
import {
  DEFAULT_BINDS, buildControlManifest, comboOf, downloadText, loadBinds, loadMidiBinds, prettyCombo,
  saveBinds, saveMidiBinds, type ControlCommand, type KeyBinds, type MidiBinds,
} from "./controls";
import { Icon, Segmented, type IconName } from "./ui";
import { Switch } from "./components/ui/switch";
import { Card } from "./components/ui/card";
import {
  DEFAULT_LAYOUT, LAYOUT_PRESETS, STEMS, clamp, deleteCustomPreset, fmt, HI, LO, loadCustomPresets,
  ROOT_PC_NAMES, saveCustomPreset,
  loadLayout, saveLayout,
  type CentreTab, type CustomPreset, type DockTab, type LayoutPref, type LeftTab, type NamedLoop, type PresetName,
  type Ramp, type SplitTab, type StemState,
} from "./workbench";
import {
  barsFromAnalysis, V2_RULES, barsToEvents, beatAtSecGrid, bpmAtBeat, chordMatch, keyAtBeat, keyLabel, REAL_STEPS, secAtBeatGrid,
  timeSignatureLabel,
  type NoteEvent, type RealStepId, type SongAnalysis, type TimeSignature,
} from "./analysis";
import { buildChartMidi, downloadBlob } from "./midi";
import SidePanel from "./SidePanel";
import Dock, { type LogEntry } from "./Dock";
import SeekBar from "./SeekBar";
import { LyricsPane, PianoRoll } from "./centre";
import Inspector from "./Inspector";
import PlayerControls from "./PlayerControls";
import ControlLinker from "./ControlLinker";
import ChordChart, { type ChordEntry } from "./ChordChart";
import { InstrumentDiagram } from "./InstrumentDiagram";
import CustomizeSheet from "./CustomizeSheet";

export type Start = { loop?: { a: number; b: number }; speed?: number };

const STEM_DEFAULTS: StemState = {
  drums: { vol: 0.8, mute: false, solo: false },
  bass: { vol: 0.8, mute: false, solo: false },
  guitar: { vol: 0.8, mute: false, solo: false },
  keys: { vol: 0.8, mute: false, solo: false },
  vocals: { vol: 0.8, mute: false, solo: false },
  other: { vol: 0.8, mute: false, solo: false },
};

const REAL_STEM_ITEMS = [
  { id: "drums" as StemId, label: "Drums", note: "Demucs stem" },
  { id: "bass" as StemId, label: "Bass", note: "Demucs stem" },
  { id: "other" as StemId, label: "Other", note: "guitars, keys, pads" },
  { id: "vocals" as StemId, label: "Vocals", note: "Demucs stem" },
];

function ChordLabel({ name }: { name: string }) {
  const m = /^([A-G][#b]?)(.*)$/.exec(name);
  if (!m) return <>{name}</>;
  return <><b>{m[1]}</b><span>{m[2]}</span></>;
}

function useMediaQuery(q: string) {
  const get = () => (typeof window !== "undefined" ? window.matchMedia(q).matches : false);
  const [hit, setHit] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setHit(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return hit;
}

// ---- per-song persistence: chart edits and named loops survive reloads
const chartKey = (title: string) => `practice-room.chart.${title}`;
const loopsKey = (title: string) => `practice-room.loops.${title}`;

const readJSON = <T,>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
};
const writeJSON = (key: string, v: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ }
};

const loadChart = (key: string, fallback: Bar[]): Bar[] => {
  const p = readJSON<Bar[]>(key);
  const ok = Array.isArray(p) && p.length > 0 &&
    p.every((b) => b && Array.isArray(b.cells) && b.cells.every((c) => c && typeof c.name === "string" && typeof c.beat === "number"));
  return ok ? p : fallback;
};
// Carry hand edits over from charts saved by earlier pipelines.
const loadAnalysedChart = (sa: SongAnalysis, derived: Bar[]): Bar[] => {
  const key = (v: string) => chartKey(`file:${sa.audioName}:${sa.jobId}:${sa.beatsPerBar}:${v}${sa.notes ? "n" : ""}${sa.verification?.amended ?? 0}`);
  const edited = ([["v2:", barsFromAnalysis(sa, V2_RULES)], ["", sa.bars]] as const)
    .map(([v, auto]) => ({ saved: loadChart(key(v), []), auto }))
    .find((o) => o.saved.length > 0 && JSON.stringify(o.saved) !== JSON.stringify(o.auto));
  return loadChart(chartKeyFor(sa), edited ? edited.saved : derived);
};
// Blank scaffold for imported songs — the real chart arrives from analysis
// ("N.C." means no chord is sounding yet, so nothing plays until then).
const blankBars = (n = 8): Bar[] => Array.from({ length: n }, () => ({ cells: [{ beat: 0, name: "N.C." }] }));
// Chart edits are keyed on the analysis they belong to. The signature includes
// the pipeline version, the meter and the note-verification pass, so an extra
// pass (Basic Pitch cross-check) or a chart-pipeline change refreshes the
// chart instead of keeping results frozen at import time.
const CHART_PIPELINE = 3; // v2: ghost-chord reduction + exact-beat change cells
const analysisKey = (sa: SongAnalysis) =>
  `file:${sa.audioName}:${sa.jobId}:${sa.beatsPerBar}:v${CHART_PIPELINE}:${sa.notes ? "n" : ""}${sa.verification?.amended ?? 0}`;
const chartKeyFor = (sa: SongAnalysis) => chartKey(analysisKey(sa));
const DEFAULT_TS: TimeSignature = { numerator: 4, denominator: 4, beatsPerBar: 4 };

// One chart block = one chord occurrence on the beat timeline. Continuation
// bars (cells with `hold`) merge into the block that started earlier, so a
// chord lasting several bars is one block (one sustained MIDI note, one
// timeline marker, one verification span).
type ChartBlock = {
  key: string;
  start: number; end: number;
  name: string;
  bar: number; cell: number;
  startBar: number; endBar: number;
};
const chartBlocksFromBars = (bars: Bar[], bpb: number): ChartBlock[] => {
  const out: ChartBlock[] = [];
  bars.forEach((b, bi) => b.cells.forEach((c, ci) => {
    const start = bi * bpb + c.beat;
    const next = b.cells[ci + 1];
    const end = next ? bi * bpb + next.beat : (bi + 1) * bpb;
    const prev = out[out.length - 1];
    if (c.hold && prev && prev.name === c.name && Math.abs(prev.end - start) < 0.002) {
      prev.end = end;
      prev.endBar = Math.max(prev.endBar, bi);
      return;
    }
    out.push({
      key: `${bi}:${ci}:${c.name}`, start, end, name: c.name,
      bar: bi, cell: ci, startBar: bi, endBar: bi,
    });
  }));
  return out.filter((b) => b.end > b.start + 1e-4);
};

// Visual units for the chord chart: a chord held across complete bars becomes
// one long unit spanning that many columns; every other bar stays a normal
// card (which may hold several chords inside the bar).
type ChartCellRef = { bar: number; cell: number };
type ChartUnit =
  | { kind: "bar"; bar: number; span: 1; endBar: number; cells: Bar["cells"]; origins: ChartCellRef[] }
  | { kind: "long"; bar: number; span: number; endBar: number; cells: Bar["cells"]; origins: ChartCellRef[] };
type ChartRow = { units: ChartUnit[]; cols: number };
const chartUnitsFromBars = (bars: Bar[]): ChartUnit[] => {
  const units: ChartUnit[] = [];
  // A bar that is nothing but a continuation of `name` from the previous bar.
  // The name check matters: a chord that changed mid-bar leaves the next bar
  // opening on a hold of a *different* chord, and absorbing that would chain
  // blocks across chord changes until the whole song is one giant card.
  const pureHold = (b: Bar | undefined, name: string) =>
    !!b && b.cells.length === 1 && !!b.cells[0].hold && b.cells[0].name === name && Math.abs(b.cells[0].beat) < 1e-3;
  let i = 0;
  while (i < bars.length) {
    const first = bars[i];
    const c0 = first.cells[0];
    // A chord that starts at the top of this bar and is still held in the
    // next one: one long block spanning every bar it holds.
    if (c0 && !c0.hold && first.cells.length === 1 && Math.abs(c0.beat) < 1e-3 && pureHold(bars[i + 1], c0.name)) {
      let j = i;
      while (pureHold(bars[j + 1], c0.name)) j++;
      units.push({ kind: "long", bar: i, span: j - i + 1, endBar: j, cells: [{ beat: 0, name: c0.name }], origins: [{ bar: i, cell: 0 }] });
      i = j + 1;
      continue;
    }
    // Bars that all continue a chord which started mid-bar earlier merge too,
    // showing that chord across the full bars it holds. The bar where the
    // chord actually changed stays a normal multi-chord card. A lone held bar
    // is not worth a block of its own — it renders as a plain card.
    if (c0 && pureHold(first, c0.name)) {
      let j = i;
      while (pureHold(bars[j + 1], first.cells[0].name)) j++;
      if (j > i) {
        units.push({ kind: "long", bar: i, span: j - i + 1, endBar: j, cells: [{ beat: 0, name: first.cells[0].name }], origins: [{ bar: i, cell: 0 }] });
        i = j + 1;
        continue;
      }
    }
    units.push({
      kind: "bar", bar: i, span: 1, endBar: i,
      cells: first.cells, origins: first.cells.map((_, ci) => ({ bar: i, cell: ci })),
    });
    i++;
  }
  return units;
};
const chartRowsFromUnits = (units: ChartUnit[], perRow: number): ChartRow[] => {
  const rows: ChartRow[] = [];
  let cur: ChartUnit[] = [];
  let span = 0;
  const flush = () => {
    if (!cur.length) return;
    rows.push({ units: cur, cols: Math.max(perRow, span) });
    cur = [];
    span = 0;
  };
  for (const u of units) {
    if (cur.length && span + u.span > perRow) flush();
    cur.push(u);
    span += u.span;
    if (u.span > perRow) flush();
  }
  flush();
  return rows;
};
// Downsample an AudioBuffer to `n` peak amplitudes laid out on the beat grid
// (columns are sampled at beat positions so the waveform lines up with bars,
// not just with the raw audio duration).
const peaksFromBuffer = (buf: AudioBuffer, n: number, beatTimes?: number[] | null, bpm?: number, totalBeats?: number): number[] => {
  const ch = buf.getChannelData(0);
  const out = new Array<number>(n).fill(0);
  const sr = buf.sampleRate;
  const dur = buf.duration;
  const span = totalBeats && totalBeats > 0 ? totalBeats : n;
  const grid = beatTimes && beatTimes.length > 1 ? beatTimes : null;
  const secAtBeat = (beat: number) => {
    if (!grid) return (beat / span) * dur;
    const i = Math.min(grid.length - 1, Math.max(0, Math.floor(beat)));
    const j = Math.min(grid.length - 1, i + 1);
    const a = grid[i], c = grid[j];
    return a + (c - a) * Math.min(1, Math.max(0, beat - i));
  };
  for (let i = 0; i < n; i++) {
    const s0 = Math.max(0, Math.min(ch.length - 1, Math.floor(secAtBeat((i / n) * span) * sr)));
    const s1 = Math.max(s0 + 1, Math.min(ch.length, Math.ceil(secAtBeat(((i + 1) / n) * span) * sr)));
    const block = s1 - s0;
    const step = Math.max(1, Math.floor(block / 64));
    let peak = 0, sum = 0, count = 0;
    for (let j = s0; j < s1; j += step) {
      const v = Math.abs(ch[j] ?? 0);
      if (v > peak) peak = v;
      sum += v * v;
      count++;
    }
    // Blend peak and RMS so the shape reads as a waveform, not just spikes.
    out[i] = peak * 0.62 + Math.sqrt(sum / Math.max(1, count)) * 0.9;
  }
  const mx = Math.max(...out, 1e-4);
  return out.map((v) => v / mx);
};

const loadNamedLoops = (key: string): NamedLoop[] | null => {
  const p = readJSON<NamedLoop[]>(key);
  return Array.isArray(p) && p.every((n) => n && typeof n.name === "string" && Number.isFinite(n.a) && Number.isFinite(n.b)) ? p : null;
};

export default function Project({ trackId, initial, backLabel = "Back", onBack, start, onRemove }: {
  trackId: number;
  /** The track as it was when opened — seeds the first render before the live record arrives. */
  initial: Track; backLabel?: string; onBack: () => void; start?: Start;
  /** Remove this song from the library (offered when its analysis cannot be retried). */
  onRemove?: () => void;
}) {
  // The live track record: analysis, progress and practice state arrive from
  // the app-wide importer through Dexie, whichever screen is open.
  const track = useTrack(trackId) ?? initial;
  const imp = useImportState(trackId);
  const server = useServerInfo();
  const title = track.title;
  const artist = track.artist;
  const [prefs, setPrefs] = useState(loadSettings);
  const engineRef = useRef<Engine | null>(null);
  if (!engineRef.current) engineRef.current = new Engine();
  const engine = engineRef.current;
  // Real-audio playback goes through Signalsmith Stretch nodes: speed keeps pitch,
  // transpose re-pitches without changing speed, drums never transpose.
  const stretchRef = useRef<StretchEngine | null>(null);
  if (!stretchRef.current) stretchRef.current = new StretchEngine();
  const stretch = stretchRef.current;
  const [stretchErr, setStretchErr] = useState<string | null>(null);

  // Tone.js transport (shared AudioContext with stretch engine)
  const toneRef = useRef<ToneTransport | null>(null);
  if (!toneRef.current) toneRef.current = new ToneTransport();
  const tone = toneRef.current;
  // "Resume loop" starts on the first bar of the saved loop, not at the top of the song.
  const startBar = start?.loop?.a ?? 0;

  // ---- song & edit history
  const cKey = chartKey(title);
  const lKey = loopsKey(title);
  const [bars, setBars] = useState<Bar[]>(() => {
    // An analysed song reopens on the chart the analysis produced (with any
    // edits). The bars are re-derived from the cleaned chord segments, so the
    // current chart pipeline applies even to songs imported earlier.
    const sa = track.analysis;
    const derived = barsFromAnalysis(sa);
    if (sa && derived?.length) return loadAnalysedChart(sa, derived);
    return loadChart(cKey, track.demo ? SONG.bars : blankBars());
  });
  const bpb = track.analysis?.beatsPerBar ?? 4;
  const total = bars.length * bpb;
  const [past, setPast] = useState<Bar[][]>([]);
  const [future, setFuture] = useState<Bar[][]>([]);
  const [editing, setEditing] = useState<{ bar: number; cell: number } | null>(null);
  const [editVal, setEditVal] = useState("");
  const [editErr, setEditErr] = useState(false);

  // ---- transport
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(startBar * bpb);
  const [countIn, setCountIn] = useState(0);
  // Where the player was left last time (speed, transpose, loop…) is restored
  // unless the song was opened with an explicit start (e.g. "Resume loop").
  const saved = track.practice ?? null;
  const [speed, setSpeed] = useState(start?.speed ?? saved?.speed ?? 100);
  const [semis, setSemis] = useState(saved?.semis ?? 0);
  const [capo, setCapo] = useState(saved?.capo ?? 0);
  const [simple, setSimple] = useState(saved?.simple ?? false);
  const [metro, setMetro] = useState(saved?.metro ?? false);
  const [countOn, setCountOn] = useState(prefs.countIn);
  const [midiPlayback, setMidiPlayback] = useState(prefs.midiPlayback);
  const [sheetOpen, setSheetOpen] = useState(false);

  // ---- loops. Only the bundled demo starts with a placeholder range; an
  // imported song gets one when the user draws it (or when it was saved).
  const [loop, setLoop] = useState<{ a: number; b: number } | null>(start?.loop ?? saved?.loop ?? (track.demo ? { a: 12, b: 19 } : null));
  const [loopOn, setLoopOn] = useState(!!start?.loop || (!!saved?.loop && saved.loopOn));
  const [ramp, setRamp] = useState<Ramp>({ on: false, step: 5, max: 100 });
  const [repeats, setRepeats] = useState(0);
  const [named, setNamed] = useState<NamedLoop[]>(() => loadNamedLoops(lKey) ?? (track.demo ? [
    { id: 1, name: "Chorus", a: 12, b: 19 },
    { id: 2, name: "Verse 1 turnaround", a: 10, b: 11 },
  ] : []));
  const [loopName, setLoopName] = useState("");

  const compact = useMediaQuery("(max-width: 1000px)");
  const tight = useMediaQuery("(max-width: 1240px)");

  // New UI state
  const [songSwitcherOpen, setSongSwitcherOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);

  // ---- workbench layout & view (persisted; narrow windows start with panels tucked away)
  const [layout, setLayout] = useState<LayoutPref>(() => {
    const saved = loadLayout();
    const narrow = window.innerWidth <= 1000;
    const tightWin = window.innerWidth <= 1240;
    return {
      ...DEFAULT_LAYOUT, ...saved,
      // Small windows always start collapsed, even if a wider session left panels open.
      leftTab: narrow ? null : (saved.leftTab ?? null),
      inspectorOpen: false,
      controlsOpen: false,
    };
  });
  const { leftTab, inspectorOpen, controlsOpen, dockOpen, dockTab, centreTab, split, splitTab, sideW, inspW, perRow, railOrder, editMode } = layout;
  const setL = useCallback((patch: Partial<LayoutPref> | ((l: LayoutPref) => Partial<LayoutPref>)) =>
    setLayout((l) => ({ ...l, ...(typeof patch === "function" ? patch(l) : patch) })), []);
  const setLeftTab = useCallback((v: LeftTab | null | ((t: LeftTab | null) => LeftTab | null)) =>
    setL((l) => ({ leftTab: typeof v === "function" ? v(l.leftTab) : v })), [setL]);
  const setInspectorOpen = useCallback((v: boolean | ((x: boolean) => boolean)) =>
    setL((l) => ({ inspectorOpen: typeof v === "function" ? v(l.inspectorOpen) : v })), [setL]);
  const setDockOpen = useCallback((v: boolean | ((x: boolean) => boolean)) =>
    setL((l) => ({ dockOpen: typeof v === "function" ? v(l.dockOpen) : v })), [setL]);
  const setDockTab = useCallback((v: DockTab) => setL({ dockTab: v }), [setL]);
  useEffect(() => { saveLayout(layout); }, [layout]);
  const [closedSecs, setClosedSecs] = useState<Record<string, boolean>>({});
  const setPerRow = useCallback((v: number | ((x: number) => number)) =>
    setL((l) => ({ perRow: typeof v === "function" ? v(l.perRow) : v })), [setL]);
  const [follow, setFollow] = useState(true);
  const [showLyrics, setShowLyrics] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [ui, setUi] = useState<UiCustomization>(loadCustomization);
  // Keep the customization sheet's width controls and the resizable workbench
  // layout in sync — the workbench layout is the live source of truth.
  const updateUi = useCallback((next: UiCustomization) => {
    setUi(next);
    setLayout((l) => {
      const patch: Partial<LayoutPref> = {};
      if (next.sideWidth !== l.sideW) patch.sideW = next.sideWidth;
      if (next.inspectorWidth !== l.inspW) patch.inspW = next.inspectorWidth;
      return Object.keys(patch).length ? { ...l, ...patch } : l;
    });
  }, []);
  useEffect(() => {
    setUi((u) => (u.sideWidth === sideW && u.inspectorWidth === inspW ? u : { ...u, sideWidth: sideW, inspectorWidth: inspW }));
  }, [sideW, inspW]);
  const [customOpen, setCustomOpen] = useState(false);
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(loadCustomPresets);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [linkerOpen, setLinkerOpen] = useState(false);
  const [binds, setBinds] = useState<KeyBinds>(loadBinds);
  const [midiBinds, setMidiBinds] = useState<MidiBinds>(loadMidiBinds);
  const [listening, setListening] = useState<string | null>(null);
  const [midiLearning, setMidiLearning] = useState<string | null>(null);
  const focusPrev = useRef<{ leftTab: LeftTab | null; dockOpen: boolean; inspectorOpen: boolean } | null>(null);
  const uiRef = useRef({ paletteOpen, linkerOpen, sheetOpen, helpOpen });
  uiRef.current = { paletteOpen, linkerOpen, sheetOpen, helpOpen };

  // ---- stems
  const [stems, setStems] = useState<StemState>(STEM_DEFAULTS);

  // ---- analysis event log (bottom dock)
  const [log, setLog] = useState<LogEntry[]>(() => [{
    t: 0,
    msg: track.analysis ? `Loaded ${track.analysis.audioName} from your library` : track.demo ? "Project opened — demo chart" : "Project opened — analysis queued",
    kind: "info",
  }]);
  const t0Ref = useRef(Date.now());

  // ---- real analysis. The results live on the track record (written by the
  // importer); this screen only loads the audio for the player.
  const analysis: SongAnalysis | null = track.analysis ?? null;
  const [audioState, setAudioState] = useState<"none" | "loading" | "ready" | "error">("none");
  const [wave, setWave] = useState<number[] | null>(null);
  const [keyMode, setKeyMode] = useState<"major" | "minor">("major");
  const instrument = prefs.instrument;

  // ---- MIDI input (free-play keys & control links)
  const [midiStatus, setMidiStatus] = useState("No MIDI keyboard connected · use the keys on screen");

  // ---- derived
  // Merged chord blocks (one per chord occurrence, sustained across bars).
  const blocks = useMemo(() => chartBlocksFromBars(bars, bpb), [bars, bpb]);
  const events = useMemo(
    () => blocks.map((b) => ({ start: b.start, end: b.end, name: b.name, bar: b.bar, cell: b.cell })),
    [blocks],
  );
  // Chart layout: units grouped into rows, with multi-bar chords as single long blocks.
  const narrowChart = useMediaQuery("(max-width: 640px)");
  const chartPerRow = narrowChart ? Math.min(2, perRow) : perRow;
  const chartUnits = useMemo(() => chartUnitsFromBars(bars), [bars]);
  const chartRows = useMemo(() => chartRowsFromUnits(chartUnits, chartPerRow), [chartUnits, chartPerRow]);

  const songKeyPc = analysis?.key ? Math.max(0, pcOf(analysis.key.key)) : SONG.keyPc;
  const keyPc = (songKeyPc + semis + 120) % 12;
  const bpm = analysis?.bpm ?? SONG.bpm;
  // Spell accidentals the way the key signature does: a minor key goes by its
  // relative major's signature, so D minor reads Bb, not A#.
  const flats = prefersFlats(analysis?.key?.mode === "minor" ? (keyPc + 3) % 12 : keyPc);
  const disp = useCallback(
    (name: string) => transposeChord(simple ? simplifyChord(name) : name, semis, flats),
    [simple, semis, flats],
  );
  // Every chord in the chart, once per unique shape (capo-relative when a capo is set).
  // Counted per chord block, so a chord held over four bars counts once and
  // lists every bar it covers.
  const chordEntries = useMemo<ChordEntry[]>(() => {
    const map = new Map<string, ChordEntry>();
    for (const blk of blocks) {
      const sounding = transposeChord(simple ? simplifyChord(blk.name) : blk.name, semis, flats);
      const shape = capo > 0 ? transposeChord(sounding, -capo, flats) : sounding;
      const hit = map.get(shape);
      if (hit) { hit.count++; for (let bi = blk.startBar; bi <= blk.endBar; bi++) if (!hit.bars.includes(bi)) hit.bars.push(bi); }
      else map.set(shape, { shape, sounding, count: 1, bars: Array.from({ length: blk.endBar - blk.startBar + 1 }, (_, i) => blk.startBar + i) });
    }
    for (const v of map.values()) v.bars.sort((a, b) => a - b);
    return [...map.values()].sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));
  }, [blocks, semis, capo, simple, flats]);
  // Synth stems are always available on the demo song; real stems need Demucs.
  const stemsReady = analysis ? analysis.hasStems : true;
  const stemsPct = stemsReady ? 100 : 0;
  // Chord-change markers for the timeline: one tick wherever the sounding chord name changes.
  const chordMarks = useMemo(() => {
    const out: { beat: number; name: string }[] = [];
    let prev = "";
    events.forEach((e) => {
      const n = disp(e.name);
      if (n !== prev) { out.push({ beat: e.start, name: n }); prev = n; }
    });
    return out;
  }, [events, disp]);

  // Note verification: for every chord block in the chart, what fraction of its
  // pitch classes were actually heard while it played? Averaged over every
  // occurrence, keyed by the displayed (sounding) chord name. Long chords are
  // scored across their whole sustained span.
  const verifyScores = useMemo(() => {
    const out: Record<string, number> = {};
    const notes: NoteEvent[] | null | undefined = analysis?.notes;
    const grid = analysis?.beats;
    if (!notes?.length || !grid?.length) return out;
    const bpmF = analysis?.bpm ?? SONG.bpm;
    const acc = new Map<string, { sum: number; n: number }>();
    for (const blk of blocks) {
      // Score the *detected* chord against the *detected* notes (neither is
      // transposed), but key the result by the displayed name so the chart
      // lookup matches.
      const score = chordMatch(notes, blk.name, secAtBeatGrid(blk.start, grid, bpmF), secAtBeatGrid(blk.end, grid, bpmF));
      if (score === null) continue;
      const name = disp(blk.name);
      const a = acc.get(name) ?? { sum: 0, n: 0 };
      a.sum += score;
      a.n += 1;
      acc.set(name, a);
    }
    acc.forEach((a, name) => { out[name] = a.sum / a.n; });
    return out;
  }, [blocks, analysis, disp]); // eslint-disable-line react-hooks/exhaustive-deps
  const anySolo = Object.values(stems).some((s) => s.solo);
  const gainOf = (id: StemId) => {
    const s = stems[id];
    return !s.mute && (!anySolo || s.solo) ? s.vol : 0;
  };
  const syncGains = () => (Object.keys(stems) as StemId[]).forEach((id) => engine.setStem(id, gainOf(id)));

  // A song with no analysis yet is still being imported: the centre pane shows
  // the import stage instead of a chart, play is locked, and nothing sounds —
  // no clicks, no synth backing, no half-loaded song. Extra passes on an
  // analysed song (stems, notes) never count: playback keeps working.
  const pending = !track.demo && !analysis;
  const importBusy = pending;

  // ---- live mirrors for imperative / long-lived handlers
  // The block under the playhead, and the chart unit (card) covering the
  // current bar — the playhead head spans just that card (a long merged block
  // can cover several bars, so its width is the block's). A long unit whose
  // chord started mid-bar sits after the block's start bar, so the unit is
  // found by the bar, not by the block's origin.
  const curBlock = blocks.find((b) => b.start <= pos + 1e-6 && pos < b.end - 1e-6) ?? blocks[0];
  const curBarIdx = clamp(Math.floor(pos / bpb), 0, Math.max(0, bars.length - 1));
  const curUnit = chartUnits.find((u) => u.bar <= curBarIdx && curBarIdx <= u.endBar);
  const headStart = curUnit ? curUnit.bar * bpb : 0;
  const headEnd = curUnit ? (curUnit.endBar + 1) * bpb : bpb;
  // The block a chart cell belongs to. Hold cells continue the block that
  // started in an earlier bar, so fall back to the block containing the cell.
  const cellBlockOf = useCallback(
    (org: ChartCellRef, name: string) =>
      blocks.find((b) => b.bar === org.bar && b.cell === org.cell)
      ?? blocks.find((b) => b.startBar <= org.bar && org.bar <= b.endBar && b.name === name),
    [blocks],
  );
  const live = useRef({} as any);
  live.current = { events, speed, loop, loopOn, ramp, metro, countOn, semis, simple, flats, disp, syncGains, midiPlayback, bpm, bpb, total, realAudio: audioState === "ready", beatTimes: analysis?.beats ?? null, importBusy, synthetic: !analysis, headStart, headEnd };
  const posRef = useRef(startBar * bpb);

  const countRef = useRef({ n: 0, acc: 0, active: false, t0: 0, spb: 0.5, shown: 0 });
  const countTimers = useRef<number[]>([]);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const anchor = useRef(startBar);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const chartRef = useRef<HTMLDivElement | null>(null);
  const shownBeat = useRef(startBar * bpb);
  const headRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef<HTMLElement | null>(null);
  const paletteListRef = useRef<HTMLUListElement | null>(null);
  const cmdRef = useRef<ControlCommand[]>([]);
  const bindsRef = useRef(binds);
  bindsRef.current = binds;
  const midiBindsRef = useRef(midiBinds);
  midiBindsRef.current = midiBinds;
  const listenRef = useRef<string | null>(null);
  listenRef.current = listening;
  const midiLearnRef = useRef<string | null>(null);
  midiLearnRef.current = midiLearning;
  const midiAccessRef = useRef<any>(null);

  // Per-frame visuals are written straight to the DOM (transform only) so React never re-renders at 60fps.
  const paint = (p: number) => {
    if (timeRef.current) timeRef.current.textContent = fmt((p * 60) / live.current.bpm);
    const L = live.current;
    const hs = Number.isFinite(L.headStart) ? L.headStart : 0;
    const he = Number.isFinite(L.headEnd) && L.headEnd > hs ? L.headEnd : L.bpb;
    const frac = clamp((p - hs) / (he - hs), 0, 1);
    if (headRef.current) headRef.current.style.transform = `translate3d(${(frac * 100).toFixed(2)}cqw,0,0)`;
  };

  // ---- UI customization (theme, accent, layout tokens)
  useEffect(() => {
    applyCustomizationToRoot(ui);
    saveCustomization(ui);
  }, [ui]);

  // push stem gains to the engine
  useEffect(() => {
    (Object.keys(stems) as StemId[]).forEach((id) => engine.setStem(id, gainOf(id)));
  }, [stems, anySolo, engine]);

  // Speed/transpose/loop changes retime or re-pitch the stretch nodes live
  // (speed keeps pitch, transpose keeps speed; drums never transpose).
  // syncStretch is a hoisted function declaration defined further down.
  useEffect(() => { if (playingRef.current) { syncStretch(); tone.setSpeed(speed); } else tone.setSpeed(speed); }, [speed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { tone.setBpm(bpm); }, [bpm, tone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (playingRef.current) syncStretch(); }, [semis]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (playingRef.current) syncStretch(); }, [loop, loopOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-init stretch engine when quality setting changes (reloads audio into new nodes)
  useEffect(() => {
    if (!engine.ctx || stretch.status !== "ready" || !stretch.hasAudio()) return;
    const ctx = engine.ctx;
    const wasPlaying = playingRef.current;
    if (wasPlaying) { stopRealAudio(); setPlaying(false); }
    stretch.init(ctx, { quality: ui.stretchQuality, blockMs: 60, splitComputation: true }).then(() => {
      if (stretch.status === "ready") {
        // Reload buffers into new nodes
        const mix = engine.mixBuf;
        if (engine.hasStemBuffers() && mix) {
          for (const id of Object.keys(engine.stemBufs) as StemId[]) {
            stretch.setBuffer(id, engine.stemBufs[id]!, engine.buses[id]);
          }
        } else if (mix) {
          stretch.setBuffer("mix", mix, engine.master);
        }
        stretch.setUpdateInterval(0.1);
        if (wasPlaying) { setPlaying(true); }
      }
    });
  }, [ui.stretchQuality]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { engine.dispose(); stretch.dispose(); tone.dispose(); }, [engine, stretch, tone]);

  // Detach MIDI listeners on unmount so a closed project can never trigger the old engine.
  useEffect(() => () => {
    const a = midiAccessRef.current;
    if (!a) return;
    try {
      for (const input of a.inputs.values()) input.onmidimessage = null;
      a.onstatechange = null;
    } catch { /* access already gone */ }
  }, []);

  // ---- real analysis. The importer (src/importer.ts) owns the server job and
  // writes the results onto the track record; this screen only reacts to them.
  // Mirror the importer's log tail into the bottom dock as it grows.
  const jobLogRef = useRef({ n: 0 });
  useEffect(() => {
    if (!imp?.log.length) return;
    if (imp.log.length < jobLogRef.current.n) jobLogRef.current.n = 0; // server trimmed its tail: start over
    const fresh = imp.log.slice(jobLogRef.current.n);
    jobLogRef.current.n = imp.log.length;
    if (!fresh.length) return;
    const t = (Date.now() - t0Ref.current) / 1000;
    setLog((l) => [...l.slice(-199), ...fresh.map((msg) => ({
      t, msg, kind: /error|failed|traceback/i.test(msg) ? ("err" as const) : /---/.test(msg) ? ("ok" as const) : ("info" as const),
    }))]);
  }, [imp?.log.length]);

  // Load the audio for whatever analysis the track carries: when an import
  // finishes, when a song is reopened from the library, and again when an extra
  // pass adds stems. A later pass on the same job only adds audio — it never
  // resets the chart or the playhead under the player.
  const appliedRef = useRef("");
  const lastJobRef = useRef("");
  const firstApplyRef = useRef(true);
  // Keyed on a signature, not the analysis object: the live query hands back a
  // new object on every unrelated write to the track (a practice-state save,
  // say), and re-running this effect would kill the load in flight.
  const analysisSig = analysis ? `${analysis.jobId}:${analysis.hasStems ? "stems" : "mix"}:${analysis.notes ? "notes" : ""}` : "";
  const analysisRef = useRef(analysis);
  analysisRef.current = analysis;
  useEffect(() => {
    const sa = analysisRef.current;
    if (!sa) return;
    const sig = analysisSig;
    if (appliedRef.current === sig) return;
    appliedRef.current = sig;
    let dead = false;
    (async () => {
      const sameJob = lastJobRef.current === sa.jobId;
      lastJobRef.current = sa.jobId;
      setKeyMode(sa.key?.mode === "minor" ? "minor" : "major");
      stopRealAudio();
      setStretchErr(null);
      if (!sameJob) {
        setPast([]); setFuture([]);
        // Edits from last time this analysis was open survive a re-open. A new
        // analysis run is a new job, so it starts from fresh results.
        const saBpb = Math.max(1, Math.round(sa.beatsPerBar ?? 4));
        const ck = chartKeyFor(sa);
        const derived = barsFromAnalysis(sa);
        const detected = derived?.length ? loadAnalysedChart(sa, derived) : blankBars();
        setBars(detected);
        writeJSON(ck, detected);
        // Where to put the playhead: an explicit start ("Resume loop") wins;
        // otherwise a reopened song goes back to where it was left, never right
        // at the very end. Placed directly rather than through seekBeat, whose
        // clamp still sees the previous bar count on this render.
        const restore = start ? startBar * saBpb : firstApplyRef.current ? (track.practice?.pos ?? 0) : 0;
        firstApplyRef.current = false;
        const beat = clamp(restore, 0, Math.max(0, detected.length * saBpb - saBpb * 2));
        posRef.current = beat;
        anchor.current = Math.floor(beat / saBpb);
        shownBeat.current = beat;
        paint(beat);
        setPos(beat);
      }
      if (sa.beats && sa.beats.length > 1) tone.setBeatTimes(sa.beats, sa.bpm ?? SONG.bpm);
      setAudioState("loading");
      try {
        engine.init();
        const ctx = engine.ctx!;
        tone.init(ctx);
        const decodeUrl = async (url: string) => {
          const r = await fetch(url);
          if (!r.ok) throw new Error(`${r.status}`);
          return ctx.decodeAudioData(await r.arrayBuffer());
        };
        // The mix comes from the copy kept in the library (IndexedDB), so a
        // song reopens with sound even when the analysis server is not running;
        // the server's copy is the fallback. Stems are served by the server.
        let mix: AudioBuffer | null = null;
        const rec = await db.audio.get(trackId).catch(() => null);
        if (rec) {
          try { mix = await ctx.decodeAudioData(await rec.blob.arrayBuffer()); } catch { mix = null; }
        }
        if (!mix) mix = await decodeUrl(sa.sourceUrl);
        if (dead) return;
        engine.setMixBuffer(mix);
        void db.tracks.update(trackId, { duration: Math.round(mix.duration) }).catch(() => { /* storage unavailable */ });
        const gridBeats = (sa.bars?.length ?? bars.length) * Math.max(1, Math.round(sa.beatsPerBar ?? 4));
        setWave(peaksFromBuffer(mix, 480, sa.beats, sa.bpm ?? SONG.bpm, gridBeats));
        engine.stemBufs = {};
        for (const [id, url] of Object.entries(sa.stemUrls)) {
          try { engine.setStemBuffer(id as StemId, await decodeUrl(url)); } catch { /* skip undecodable stem */ }
        }
        if (dead) return;
        // Load the mix (or each stem) into its stretch node. If the stretch
        // engine fails here, real-audio playback is disabled and a visible error
        // is shown — never a silent speed=pitch change.
        try {
          await stretch.clearAll();
          await stretch.init(ctx, { quality: ui.stretchQuality, blockMs: 60, splitComputation: true });
          if (stretch.status !== "ready") throw new Error(stretch.error ?? "unknown error");
          if (engine.hasStemBuffers()) {
            for (const id of Object.keys(engine.stemBufs) as StemId[]) {
              await stretch.setBuffer(id, engine.stemBufs[id]!, engine.buses[id]);
            }
          } else {
            await stretch.setBuffer("mix", mix, engine.master);
          }
          await stretch.setUpdateInterval(0.1);
          if (dead) return;
          setAudioState("ready");
          const t = (Date.now() - t0Ref.current) / 1000;
          setLog((l) => [...l.slice(-199), { t, msg: `Audio loaded — ${sa.audioName}${sa.hasStems ? " (stems ready)" : " (mix only)"} · time-stretch active`, kind: "ok" }]);
        } catch (e) {
          if (dead) return;
          setAudioState("error");
          setStretchErr(e instanceof Error ? e.message : String(e));
          const t = (Date.now() - t0Ref.current) / 1000;
          setLog((l) => [...l.slice(-199), { t, msg: `Time-stretch engine failed to load — real-audio playback disabled (${e instanceof Error ? e.message : e}). Chords, key and tempo still work.`, kind: "err" }]);
        }
      } catch (e) {
        if (dead) return;
        setAudioState("error");
        setStretchErr("The audio file could not be decoded");
        const t = (Date.now() - t0Ref.current) / 1000;
        setLog((l) => [...l.slice(-199), { t, msg: `Audio could not be decoded (${e instanceof Error ? e.message : e}) — the chart, key and tempo work but there is no sound. Re-add the file if this keeps happening.`, kind: "err" }]);
      }
    })();
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisSig, trackId]);

  // ---- remember where the player was, so "Continue practising" means something
  const practiceLive = useRef({ speed, semis, capo, simple, metro, loop, loopOn });
  practiceLive.current = { speed, semis, capo, simple, metro, loop, loopOn };
  const savePractice = () => {
    if (track.demo) return;
    void db.tracks.update(trackId, {
      practice: { pos: posRef.current, at: Date.now(), ...practiceLive.current },
    }).catch(() => { /* storage unavailable */ });
  };
  // Settings changes are debounced; the position is written on pause and close.
  useEffect(() => {
    const t = window.setTimeout(savePractice, 1500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speed, semis, capo, simple, metro, loop, loopOn, trackId]);
  useEffect(() => {
    if (playing) return;
    savePractice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, trackId]);
  useEffect(() => () => savePractice(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // The one import control: the ticked steps run on this song's audio (the
  // importer finds or reuses its server job). Retry is the quick pass again.
  const runSteps = useCallback((steps: RealStepId[]) => {
    const t = (Date.now() - t0Ref.current) / 1000;
    const extra = !!track.analysis;
    setLog((l) => [...l.slice(-199), { t, msg: extra
      ? `Running ${steps.join(", ")} — playback keeps going; the new tracks join when it finishes.`
      : `Analysis queued (${steps.join(", ")}).`, kind: "info" }]);
    void analyseTrack(trackId, steps);
  }, [trackId, track.analysis]);
  const retry = useCallback(() => {
    const t = (Date.now() - t0Ref.current) / 1000;
    setLog((l) => [...l.slice(-199), { t, msg: "Retrying analysis…", kind: "info" }]);
    void retryTrack(trackId);
  }, [trackId]);
  const cancel = useCallback(() => cancelTrack(trackId), [trackId]);

  // ---- editing
  // Analysed songs keep their own chart; the demo song uses the title key.
  const saveKey = analysis ? chartKeyFor(analysis) : cKey;
  const commit = (next: Bar[]) => {
    setPast((p) => [...p.slice(-49), bars]);
    setFuture([]);
    setBars(next);
    writeJSON(saveKey, next);
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [bars, ...f]);
    const prev = past[past.length - 1];
    setBars(prev);
    setPast(past.slice(0, -1));
    writeJSON(saveKey, prev);
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, bars]);
    const next = future[0];
    setBars(next);
    setFuture(future.slice(1));
    writeJSON(saveKey, next);
  };
  const startEdit = (bar: number, cell: number) => {
    if (simple) return;
    setEditing({ bar, cell });
    setEditVal(disp(bars[bar].cells[cell].name));
    setEditErr(false);
  };
  const finishEdit = () => {
    if (!editing) return;
    const v = editVal.trim();
    if (!isValidChord(v)) return setEditErr(true);
    const base = transposeChord(v, -semis, false);
    const oldName = bars[editing.bar]?.cells[editing.cell]?.name;
    if (oldName !== undefined && base !== oldName) {
      // A long (held) chord is one block: renaming it renames the block's start
      // cell and every continuation cell, so the block stays merged instead of
      // splitting at the edit. A hold cell continues a block that started in an
      // earlier bar (mid-bar chord change), so fall back to the containing block.
      const blk = blocks.find((b) => b.bar === editing.bar && b.cell === editing.cell)
        ?? blocks.find((b) => b.startBar <= editing.bar && editing.bar <= b.endBar && b.name === oldName);
      const startBar = blk ? blk.bar : editing.bar;
      const startCell = blk ? blk.cell : editing.cell;
      const endBar = blk ? blk.endBar : editing.bar;
      commit(bars.map((b, i) => {
        if (i === startBar) {
          return { ...b, cells: b.cells.map((c, j) => (j === startCell ? { ...c, name: base } : c)) };
        }
        if (i > startBar && i <= endBar) {
          return { ...b, cells: b.cells.map((c) => (c.hold && c.name === oldName ? { ...c, name: base } : c)) };
        }
        return b;
      }));
    }
    setEditing(null);
  };
  const toggleSplit = (bi: number) => {
    const unit = chartUnits.find((u) => u.bar === bi);
    if (!unit || unit.kind === "long") return; // a held long chord cannot be split per-bar
    const b = bars[bi];
    const cells = b.cells.length === 1 ? [b.cells[0], { beat: bpb / 2, name: b.cells[0].name }] : [b.cells[0]];
    commit(bars.map((x, i) => (i === bi ? { ...x, cells } : x)));
  };

  // ---- audio per beat, scheduled at an absolute AudioContext time so the
  // metronome and demo backing keep running while the window is hidden.
  // `dur` is the wall-clock length of this beat (it varies with the tempo map).
  const onBeatAt = (b: number, t: number, dur: number) => {
    const L = live.current;
    // A song still being imported: total silence — no click, no backing.
    if (L.importBusy) return;
    if (L.metro) engine.click(b % L.bpb === 0, t);
    // The synth backing belongs to the demo chart only. On an analysed song
    // the real audio is the backing (even during the moment it reloads after
    // an extra pass), so the synth must never blip in for it.
    if (!L.synthetic || !L.midiPlayback || !engine.ctx) return;
    const ev = L.events.find((e: any) => e.start <= b && b < e.end);
    if (!ev) return;
    const bd = dur;
    const name = L.disp(ev.name);
    const pcs = chordTones(name);
    const near = (pc: number, base: number) => base + ((pc - (base % 12) + 12) % 12);
    const beatInBar = ((b % L.bpb) + L.bpb) % L.bpb;
    if (beatInBar % 2 === 0) engine.drum("kick", t);
    else engine.drum("snare", t);
    engine.drum("hat", t);
    if (b % 2 === 0) engine.tone(engine.buses.bass, near(chordBass(name), 36), bd * 1.8, "sine", 0.7, 0, t);
    if (b === ev.start || beatInBar === 0)
      pcs.forEach((pc) => engine.tone(engine.buses.keys, near(pc, 55), (ev.end - b) * bd, "triangle", 0.12, 0, t));
    pcs.forEach((pc, i) => engine.tone(engine.buses.guitar, near(pc, 52), bd * 0.8, "sawtooth", 0.035, i * 0.012, t));
  };

  // Lookahead scheduler: rAF stops in hidden tabs, so beats are queued ~1.2 s
  // ahead on the audio clock from both the frame loop and a backup interval.
  // Beat times come from the tempo map (secAtBeat), so on an analysed song the
  // click lands on the detected beats even when the tempo drifts.
  const schedRef = useRef({ nextBeat: 0, nextT: 0 });
  const LOOKAHEAD_S = 1.2;
  // Wall-clock time from beat `a` to beat `b` (b > a, no loop wrap between).
  const beatsSpan = (a: number, b: number) => (secAtBeat(b) - secAtBeat(a)) / (live.current.speed / 100);

  const pumpScheduler = () => {
    const ctx = engine.ctx;
    if (!ctx || ctx.state !== "running" || !playingRef.current) return;
    const L = live.current;
    let { nextBeat: bi, nextT: t } = schedRef.current;
    const loop = L.loopOn && L.loop ? L.loop : null;
    // Fast-forward past beats whose slot was missed (e.g. after a resume) so
    // nothing bursts — the playhead position is authoritative anyway.
    for (let guard = 0; bi < L.total && t < ctx.currentTime - 0.05 && guard < 4096; guard++) {
      t += beatsSpan(bi, bi + 1);
      bi += 1;
      if (loop && bi >= (loop.b + 1) * L.bpb) bi = loop.a * L.bpb;
    }
    for (let guard = 0; guard < 1024; guard++) {
      if (loop && bi >= (loop.b + 1) * L.bpb) bi = loop.a * L.bpb;
      if (bi >= L.total || t >= ctx.currentTime + LOOKAHEAD_S) break;
      const span = beatsSpan(bi, bi + 1);
      onBeatAt(bi, t, span);
      t += span;
      bi += 1;
    }
    schedRef.current = { nextBeat: bi, nextT: t };
    ensureAudio();
  };

  // Re-anchor the scheduler (seeks, play start, drift corrections). `at` is
  // the context time of the current position: play start passes the
  // transport's exact start time so the first beats are queued on the audio
  // clock instead of depending on a timer firing. Voices already queued from
  // the old anchor are dropped first.
  const resyncScheduler = (at?: number) => {
    const ctx = engine.ctx;
    if (!ctx) return;
    engine.cancelScheduled();
    const p = posRef.current;
    const bi = Math.min(Math.ceil(p - 1e-6), live.current.total);
    schedRef.current = { nextBeat: bi, nextT: (at ?? ctx.currentTime) + Math.max(0, beatsSpan(p, bi)) };
  };

  /* ---- decoded audio playback (Signalsmith Stretch) ----
     One persistent stretch node per stem (or the mix) holds the decoded audio.
     Transport state is pushed to the nodes as schedule entries: the node
     compensates its own latency, so `output` times are plain AudioContext
     times. The beat clock stays the master for the playhead/metronome; a
     watchdog re-anchors it to the node's reported inputTime if the two ever
     drift apart. Speed keeps pitch; transpose keeps speed; drums never
     transpose (their node always gets semitones 0). */
  const audioPlanRef = useRef<{ anchored: boolean }>({ anchored: false });
  const resetAudioPlan = () => { audioPlanRef.current.anchored = false; };
  const stretchAnchor = useRef<{ input: number; output: number; rate: number; loopStart: number; loopEnd: number; cal?: number; pending?: number } | null>(null);

  // Song seconds at a (fractional) beat index, interpolating detected beat times.
  const secAtBeat = (b: number): number => {
    const A = live.current.beatTimes as number[] | null;
    if (!A || A.length < 2) return (b * 60) / live.current.bpm;
    const i = clamp(Math.floor(b), 0, A.length - 1);
    const f = clamp(b - i, 0, 1);
    const a = A[i], c = A[Math.min(i + 1, A.length - 1)];
    return a + (c - a) * f;
  };
  // Inverse of secAtBeat: the (fractional) beat a song position falls on. The
  // playhead is read through this, so it follows the beats the detector found
  // in the audio rather than a constant tempo.
  const beatAtSec = (s: number): number => {
    const A = live.current.beatTimes as number[] | null;
    if (!A || A.length < 2) return (s * live.current.bpm) / 60;
    if (s <= A[0]) return 0; // lead-in before the first detected beat
    if (s >= A[A.length - 1]) return A.length - 1;
    let lo = 0, hi = A.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (A[mid] <= s) lo = mid; else hi = mid;
    }
    return lo + (s - A[lo]) / Math.max(1e-6, A[hi] - A[lo]);
  };

  /** (Re)schedule every loaded stretch voice from the current transport state.
      Returns true if a schedule was actually issued. `at` pins the start to a
      context time (play start with a count-in); otherwise it starts now. */
  function syncStretch(opts?: { immediate?: boolean; at?: number }): boolean {
    const ctx = engine.ctx;
    const L = live.current;
    // `at` is only passed at play start, before the count-in flag is raised.
    if (!ctx || !playingRef.current || (countRef.current.active && !opts?.at) || !L.realAudio) return false;
    if (stretch.status !== "ready" || !stretch.hasAudio()) return false;
    const rate = L.speed / 100;
    const loop = L.loopOn && L.loop ? L.loop : null;
    const now = ctx.currentTime;
    const lead = opts?.immediate ? 0 : Math.min(0.05, stretch.latencySec || 0);
    const output = opts?.at ?? now + lead;
    // The node starts sounding at `output`, so feed it the song position the
    // beat clock has reached by then. Anchoring to the last frame's position
    // made real audio run a lead + a frame behind the click for the whole song.
    let input = opts?.at !== undefined
      ? secAtBeat(posRef.current)
      : tone.getPositionSec() + Math.max(0, output - now) * rate;
    let ls = 0, le = 0;
    if (loop) {
      ls = secAtBeat(loop.a * L.bpb);
      le = secAtBeat((loop.b + 1) * L.bpb);
      const len = Math.max(0.01, le - ls);
      // Wrap into the loop region the same way the beat clock does.
      if (input >= le) input = ls + ((input - ls) % len);
    }
    void stretch.scheduleAll({
      active: true,
      output,
      input,
      rate,
      semitones: L.semis,
      loopStart: ls,
      loopEnd: le,
    });
    stretchAnchor.current = { input, output, rate, loopStart: ls, loopEnd: le };
    return true;
  }

  /** Silence real audio and drop the anchor (pause, stop, song switch). */
  function stopRealAudio() {
    const ctx = engine.ctx;
    resetAudioPlan();
    stretchAnchor.current = null;
    if (ctx && stretch.status === "ready") void stretch.stopAll(ctx.currentTime);
  }

  /** Anchor real-audio playback once playback (and any count-in) is under way. */
  function ensureAudio() {
    const ctx = engine.ctx;
    if (!ctx || !playingRef.current || countRef.current.active || !live.current.realAudio) return;
    if (audioPlanRef.current.anchored) return;
    audioPlanRef.current.anchored = syncStretch();
  }

  /**
   * Watchdog: the beat clock and the stretch nodes both advance from the
   * AudioContext clock, so they should not drift. If the node's reported
   * inputTime says otherwise (confirmed twice, >80 ms), re-anchor the beat
   * clock to the audio — the audio is the source of truth.
   */
  function checkStretchDrift(now: number) {
    const a = stretchAnchor.current;
    // Nothing to compare until the scheduled audio is actually running.
    if (!a || now < a.output + 0.05) return;
    const reported = stretch.primaryInputTime();
    if (reported <= 0) return;
    const expected = a.input + (now - a.output) * a.rate;
    let diff = reported - expected;
    const len = a.loopEnd > a.loopStart ? a.loopEnd - a.loopStart : 0;
    if (len > 0) diff = (((diff % len) + len + len / 2) % len) - len / 2;
    if (a.cal === undefined) { a.cal = diff; a.pending = 0; return; }
    const drift = diff - a.cal;
    if (Math.abs(drift) > 0.08) {
      a.pending = (a.pending ?? 0) + 1;
      if (a.pending >= 2) {
        posRef.current = beatAtSec(secAtBeat(posRef.current) + drift);
        resyncScheduler();
        a.cal = diff;
        a.pending = 0;
      }
    } else a.pending = 0;
  }

  // ---- MIDI input & control links
  const noteOn = useCallback((m: number) => {
    const fresh = !engine.ctx;
    engine.piano(m);
    if (fresh) live.current.syncGains?.();
  }, [engine]);

  function handleMidiMessage(e: any) {
    const [status = 0, d1 = 0, d2 = 0] = e.data ?? [];
    const type = status & 0xf0;
    if (type === 0xb0) {
      const learning = midiLearnRef.current;
      if (learning) {
        setMidiBinds((prev) => {
          const n = { ...prev, [learning]: `cc:${d1}` };
          saveMidiBinds(n);
          return n;
        });
        setMidiLearning(null);
        setMidiStatus(`Linked ${learning} to CC ${d1}.`);
        return;
      }
      const hit = Object.entries(midiBindsRef.current).find(([, v]) => v === `cc:${d1}`);
      if (hit) cmdRef.current.find((c) => c.id === hit[0])?.run();
      return;
    }
    if (type === 0x90 && d2 > 0) {
      if (midiLearnRef.current) return;
      const hit = Object.entries(midiBindsRef.current).find(([, v]) => v === `note:${d1}`);
      if (hit) { cmdRef.current.find((c) => c.id === hit[0])?.run(); return; }
      if (d1 >= LO && d1 <= HI) noteOn(d1);
    }
  }

  async function connectMidi(quiet = false): Promise<boolean> {
    const report = (a: any, prefix: string) => {
      const inputs = [...a.inputs.values()] as any[];
      inputs.forEach((input) => { input.onmidimessage = handleMidiMessage; });
      if (!inputs.length) {
        setMidiStatus("No MIDI input found · plug one in and retry");
        return false;
      }
      setMidiStatus(`${prefix}: ${inputs.map((i) => i.name || "MIDI input").join(", ")}`);
      return true;
    };
    let access = midiAccessRef.current;
    if (!access) {
      if (!("requestMIDIAccess" in navigator)) {
        setMidiStatus("Web MIDI is not available here · click the keys on screen");
        return false;
      }
      try {
        access = await (navigator as any).requestMIDIAccess();
        midiAccessRef.current = access;
        // Hot-plug: attach to controllers connected after permission was granted.
        access.onstatechange = () => { report(access, "MIDI"); };
      } catch {
        setMidiStatus("MIDI access was denied · click the keys on screen");
        return false;
      }
    }
    return report(access, quiet ? "MIDI ready" : "Listening");
  }

  const startMidiLearn = (id: string | null) => {
    if (id === null || midiLearning === id) {
      setMidiLearning(null);
      if (midiLearnRef.current) setMidiStatus("MIDI learn cancelled");
      return;
    }
    setListening(null);
    setMidiLearning(id);
    void connectMidi(true).then((ok) => {
      if (ok) setMidiStatus("MIDI learn · move a knob or fader on your controller");
      else setMidiLearning(null);
    });
  };
  const clearMidi = (id: string) => {
    setMidiBinds((prev) => {
      const n = { ...prev };
      delete n[id];
      saveMidiBinds(n);
      return n;
    });
  };
  const startListening = (id: string | null) => {
    setListening(id);
    if (id) setMidiLearning(null);
  };

  useEffect(() => {
    if (prefs.midiAuto) void connectMidi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- animation loop: one rAF, DOM writes only, React renders at most once per beat
  // Position comes from Tone.Transport (audio thread) for sample-accurate timing.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const iv = window.setInterval(pumpScheduler, 300);
    let frames = 0;
    const frame = () => {
      const L = live.current;
      raf = requestAnimationFrame(frame);
      pumpScheduler();
      // Watchdog: keep stretch nodes glued to Tone.Transport
      if (L.realAudio && ++frames % 30 === 0) {
        const now = engine.ctx?.currentTime ?? 0;
        checkStretchDrift(now);
      }

      const c = countRef.current;
      if (c.active) {
        const nowT = engine.ctx!.currentTime;
        const countBeats = Math.max(1, Math.round(L.bpb));
        if (nowT < c.t0 + countBeats * c.spb) {
          // Count-in numbers follow the audio clock so they turn with the clicks.
          const n = Math.min(countBeats, Math.floor((nowT - c.t0) / c.spb) + 1);
          if (n !== c.shown) { c.shown = n; flushSync(() => setCountIn(n)); }
          return;
        }
        // The song's first beat is on the clock now: leave the count-in here,
        // on the audio clock, not when a timer happens to fire.
        c.active = false;
        flushSync(() => setCountIn(0));
      }

      // Song position from Tone.Transport, mapped onto the detected beats.
      let p = beatAtSec(tone.getPositionSec());

      if (L.loopOn && L.loop) {
        const start = L.loop.a * L.bpb, end = (L.loop.b + 1) * L.bpb, len = end - start;
        if (p >= end) {
          p = start + ((p - end) % len);
        }
      }

      if (p >= L.total) {
        p = 0;
        setPlaying(false);
        stopRealAudio();
        tone.stop();
        posRef.current = 0;
        shownBeat.current = 0;
        paint(0);
        setPos(0);
        return;
      }

      posRef.current = p;
      paint(p);
      const sb = Math.floor(p);
      if (sb !== shownBeat.current) {
        shownBeat.current = sb;
        // Render in this frame: a deferred render would land a frame after the beat.
        flushSync(() => setPos(p));
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, tone]);

  // Move the running transport to a beat. During a count-in the pending start
  // is moved (a plain seek would be overwritten when the transport kicks in);
  // otherwise the transport is seeked in place. The beat schedule and the real
  // audio are re-anchored on the audio clock either way.
  const moveTransport = (b: number) => {
    const c = countRef.current;
    const countBeats = Math.max(1, Math.round(live.current.bpb));
    const at = c.active ? c.t0 + countBeats * c.spb : undefined;
    if (at !== undefined) void tone.start(secAtBeat(b), at); else tone.seek(secAtBeat(b));
    resyncScheduler(at);
    // The re-anchor dropped queued voices: put back the count-in clicks still to come.
    if (at !== undefined) {
      const now = engine.ctx!.currentTime;
      for (let i = 0; i < countBeats; i++) if (c.t0 + i * c.spb > now) engine.click(i === 0, c.t0 + i * c.spb);
    }
    syncStretch({ immediate: at === undefined, at });
  };

  const seek = useCallback((bar: number) => {
    const b = bar * live.current.bpb;
    posRef.current = b;
    anchor.current = bar;
    shownBeat.current = b;
    paint(b);
    setPos(b);
    if (playingRef.current) moveTransport(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, tone]);

  // Fine-grained seek for the timeline (fractional beats keep scrubbing smooth;
  // bar granularity is kept for the chart).
  const seekBeat = useCallback((beat: number) => {
    const b = clamp(beat, 0, live.current.total - 0.01);
    posRef.current = b;
    anchor.current = Math.floor(b / live.current.bpb);
    shownBeat.current = b;
    paint(b);
    setPos(b);
    if (playingRef.current) moveTransport(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, tone]);

  // Dragging a loop handle on the timeline moves that edge (bar-snapped).
  const loopDrag = useCallback((end: "a" | "b", bar: number) => {
    setLoop((l) => {
      const n = l ? { ...l, [end]: clamp(bar, 0, bars.length - 1) } : { a: bar, b: bar };
      if (n.a > n.b) n[end === "a" ? "b" : "a"] = n[end];
      return n;
    });
    setLoopOn(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars.length]);

  // Dragging across the timeline lane creates a loop (bar-snapped).
  const loopCreate = (a: number, b: number) => {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    if (hi - lo < 1) { seekBeat((lo + 1) * live.current.bpb); return; }
    setLoop({ a: lo, b: hi }); setLoopOn(true); seekBeat(lo * live.current.bpb);
  };

  const togglePlay = useCallback(async () => {
    engine.init();
    live.current.syncGains?.();
    if (playingRef.current) {
      const inCount = countRef.current.active;
      countRef.current.active = false;
      countTimers.current.forEach(window.clearTimeout);
      setCountIn(0);
      engine.cancelScheduled();
      stopRealAudio();
      // A transport still waiting on its count-in start must be dropped, or
      // it would start by itself later on.
      if (inCount) tone.cancelStart(); else tone.pause();
      setPlaying(false);
      return;
    }
    const L = live.current;
    const ctx = engine.ctx!;
    if (ctx.state === "suspended") await ctx.resume();
    tone.init(ctx);
    // Configure Tone.js transport clock
    tone.setBpm(L.bpm);
    tone.setSpeed(L.speed);
    tone.setCallbacks({
      onStop: () => {
        setPlaying(false);
        posRef.current = 0;
        shownBeat.current = 0;
        paint(0);
        setPos(0);
      }
    });
    const spb = 60 / (L.bpm * (L.speed / 100));
    const countBeats = Math.max(1, Math.round(L.bpb));
    const delay = L.countOn ? countBeats * spb : 0;
    // One audio-clock base for the whole start: the transport, the count-in
    // clicks, the first queued beats and the real audio all hang off
    // `startAt`, so the handover into bar 1 cannot drift with timer lateness.
    // A context created or resumed just now reads ~0 until the output device
    // is really running; pad it so the first beat is not rushed by that.
    const nowT = ctx.currentTime;
    const startAt = nowT + Math.max(0, 0.06 - nowT) + delay;
    await tone.start(secAtBeat(posRef.current), startAt); // transport runs in song seconds
    playingRef.current = true;
    countRef.current.active = delay > 0;
    countRef.current.t0 = startAt - delay;
    countRef.current.spb = spb;
    countRef.current.shown = 0;
    countTimers.current.forEach(window.clearTimeout);
    countTimers.current = [];
    // Queues bar 1 exactly on `startAt`; the pump keeps feeding beats from there.
    resyncScheduler(startAt);
    // Real audio joins on the song's first beat, scheduled ahead so the
    // stretch node can pre-roll and come in clean.
    if (delay > 0) audioPlanRef.current.anchored = syncStretch({ at: startAt });
    if (delay > 0 && !live.current.importBusy) {
      for (let i = 0; i < countBeats; i++) engine.click(i === 0, startAt - delay + i * spb);
      // Fallback for when frames are not delivered (hidden tab): hand over to
      // the song once the audio clock — not the timer — reaches the first beat.
      const endCountIn = () => {
        const c = countRef.current;
        if (!c.active) return;
        if (engine.ctx && engine.ctx.currentTime < c.t0 + Math.max(1, Math.round(live.current.bpb)) * c.spb) {
          countTimers.current.push(window.setTimeout(endCountIn, 20));
          return;
        }
        c.active = false;
        setCountIn(0);
      };
      countTimers.current.push(window.setTimeout(endCountIn, delay * 1000));
    }
    setPlaying(true);
  }, [engine, tone]);

  // ---- helpers used by commands
  const barNow = () => Math.floor(posRef.current / live.current.bpb);
  const setCountPref = (v: boolean) => {
    setCountOn(v);
    saveSettings({ ...loadSettings(), countIn: v });
  };
  const resetBinds = () => {
    const n = { ...DEFAULT_BINDS };
    setBinds(n);
    saveBinds(n);
    setListening(null);
  };
  const resetAllLinks = () => {
    const defaults = { ...DEFAULT_BINDS };
    setBinds(defaults);
    saveBinds(defaults);
    setMidiBinds({});
    saveMidiBinds({});
    setListening(null);
    setMidiLearning(null);
  };
  const exportLinks = () => downloadText("practice-room-controls.json", JSON.stringify(buildControlManifest(commands, binds, midiBinds), null, 2));

  // Chord chart -> Standard MIDI File. The detected beat grid (when the
  // analysis ran) is written as a tempo map so the file keeps the song's
  // real tempo drift; otherwise a single tempo at the shown BPM.
  const exportMidi = () => {
    const data = buildChartMidi({
      title,
      bpm,
      bars,
      beatTimes: analysis?.beats ?? null,
      beatsPerBar: bpb,
      timeSignature: { numerator: ts.numerator, denominator: ts.denominator },
    });
    downloadBlob(`${title.replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "") || "song"}.mid`, data, "audio/midi");
  };

  // ---- workspace presets & panel resizing
  const applyPreset = (name: PresetName) => setL(LAYOUT_PRESETS[name]);
  const applyCustomPreset = (p: CustomPreset) => setL({ ...p.pref, editMode: false });
  const saveCurrentPreset = () => {
    const name = window.prompt("Name this layout", "My layout");
    if (name === null) return;
    setCustomPresets(saveCustomPreset(name, layout));
  };
  const removeCustomPreset = (id: string) => setCustomPresets(deleteCustomPreset(id));
  const resetLayout = () => setL({ ...DEFAULT_LAYOUT, editMode: false });
  // Drag-to-reorder the activity rail while Edit layout is on.
  const railDrag = useRef<LeftTab | null>(null);
  const moveRailTab = (target: LeftTab, e: React.DragEvent) => {
    const from = railDrag.current;
    if (!from || from === target) return;
    const order = [...railOrder];
    const fi = order.indexOf(from), ti = order.indexOf(target);
    if (fi < 0 || ti < 0) return;
    order.splice(fi, 1);
    // Insert before or after the hovered button depending on pointer side.
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    order.splice(order.indexOf(target) + (before ? 0 : 1), 0, from);
    setL({ railOrder: order });
  };
  const startResize = (which: "side" | "insp") => (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = which === "side" ? layout.sideW : layout.inspW;
    const min = which === "side" ? 160 : 170;
    const max = 300;
    const move = (ev: PointerEvent) => {
      const d = ev.clientX - x0;
      const w = clamp(w0 + (which === "insp" ? -d : d), min, max);
      setL(which === "side" ? { sideW: w } : { inspW: w });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ---- command registry: every action is a command with a stable id, so keys, MIDI and app code can link to it
  const commands: ControlCommand[] = [
    { id: "transport.play", label: "Play / pause", description: "Start or stop playback with count-in when enabled.", group: "Transport", run: togglePlay },
    { id: "transport.restart", label: "Restart from loop start or beginning", description: "Jump to the loop start when looping, otherwise bar 1.", group: "Transport", run: () => seek(live.current.loopOn && live.current.loop ? live.current.loop.a : 0) },
    { id: "transport.nextBar", label: "Next bar", description: "Move the playhead to the following bar.", group: "Transport", run: () => seek(Math.min(bars.length - 1, barNow() + 1)) },
    { id: "transport.prevBar", label: "Previous bar", description: "Move the playhead to the previous bar.", group: "Transport", run: () => seek(Math.max(0, barNow() - 1)) },
    { id: "playback.midi", label: "Toggle demo backing", description: "Play or mute the built-in synth backing (drums, bass, guitar, keys). On by default.", group: "Playback", run: () => {
      const next = !live.current.midiPlayback;
      saveSettings({ ...loadSettings(), midiPlayback: next });
      setMidiPlayback(next);
    } },
    { id: "key.up", label: "Transpose up a semitone", description: "Shift chords, notes and keyboard up one semitone.", group: "Pitch", run: () => setSemis((v) => clamp(v + 1, -11, 11)) },
    { id: "key.down", label: "Transpose down a semitone", description: "Shift chords, notes and keyboard down one semitone.", group: "Pitch", run: () => setSemis((v) => clamp(v - 1, -11, 11)) },
    { id: "key.reset", label: "Reset transposition", description: "Return to the original key.", group: "Pitch", run: () => setSemis(0) },
    { id: "capo.up", label: "Capo up", description: "Raise the capo by one fret and show shapes.", group: "Pitch", run: () => setCapo((v) => clamp(v + 1, 0, 9)) },
    { id: "capo.down", label: "Capo down", description: "Lower the capo by one fret.", group: "Pitch", run: () => setCapo((v) => clamp(v - 1, 0, 9)) },
    { id: "chords.simplify", label: "Toggle simplified chords", description: "Hide extensions, slash basses and colour tones.", group: "Pitch", run: () => setSimple((v) => !v) },
    { id: "speed.down", label: "Slower by 5%", description: "Reduce practice speed, keeping pitch.", group: "Tempo", run: () => setSpeed((v) => clamp(v - 5, 40, 150)) },
    { id: "speed.up", label: "Faster by 5%", description: "Increase practice speed, keeping pitch.", group: "Tempo", run: () => setSpeed((v) => clamp(v + 5, 40, 150)) },
    { id: "speed.reset", label: "Reset speed to 100%", description: "Return to the recorded tempo.", group: "Tempo", run: () => setSpeed(100) },
    { id: "loop.toggle", label: "Toggle loop", description: "Switch the A–B loop on or off.", group: "Loop", run: () => {
      const l = live.current.loop;
      if (!l) return;
      if (!live.current.loopOn) {
        const bar = posRef.current / live.current.bpb;
        if (bar < l.a || bar > l.b) seek(l.a);
        setLoopOn(true);
      } else setLoopOn(false);
    } },
    { id: "loop.setA", label: "Set loop start to current bar", description: "Move loop point A to the current bar and switch looping on.", group: "Loop", run: () => {
      const b = barNow();
      setLoop((l) => ({ a: b, b: Math.max(b, l?.b ?? b) }));
      setLoopOn(true);
    } },
    { id: "loop.setB", label: "Set loop end to current bar", description: "Move loop point B to the current bar and switch looping on.", group: "Loop", run: () => {
      const b = barNow();
      setLoop((l) => ({ a: Math.min(b, l?.a ?? b), b }));
      setLoopOn(true);
    } },
    { id: "loop.clear", label: "Clear loop", description: "Remove the A–B range and turn looping off.", group: "Loop", run: () => { setLoop(null); setLoopOn(false); } },
    { id: "click.toggle", label: "Toggle metronome", description: "Hear a click on every beat.", group: "Click", run: () => setMetro((v) => !v) },
    { id: "countin.toggle", label: "Toggle count-in", description: "Play four clicks before a run starts.", group: "Click", run: () => setCountPref(!live.current.countOn) },
    { id: "edit.undo", label: "Undo", description: "Undo the last chord edit.", group: "Edit", run: undo },
    { id: "edit.redo", label: "Redo", description: "Redo the last undone chord edit.", group: "Edit", run: redo },
    { id: "view.follow", label: "Toggle follow playhead", description: "Keep the playing bar scrolled into view.", group: "View", run: () => setFollow((v) => !v) },
    { id: "view.lyrics", label: "Toggle lyrics", description: "Show or hide lyric lines under the chords.", group: "View", run: () => setShowLyrics((v) => !v) },
    { id: "view.density", label: "Cycle bars per row", description: "Flip the chart density between 2, 4 and 8 bars.", group: "View", run: () => setPerRow((v) => (v === 2 ? 4 : v === 4 ? 8 : 2)) },
    { id: "chord.chart", label: "Open guitar chord chart", description: "Show every chord in the song as a guitar fingering diagram.", group: "View", run: () => {
      setPaletteOpen(false); setLinkerOpen(false); setSheetOpen((v) => !v);
    } },
    { id: "view.focus", label: "Toggle focus mode", description: "Hide side panel, dock and inspector, or restore them.", group: "View", run: () => {
      if (leftTab || dockOpen || inspectorOpen) {
        focusPrev.current = { leftTab, dockOpen, inspectorOpen };
        setLeftTab(null); setDockOpen(false); setInspectorOpen(false);
      } else {
        const prev = focusPrev.current;
        setLeftTab(prev?.leftTab ?? "songs");
        setDockOpen(prev?.dockOpen ?? false);
        setInspectorOpen(prev?.inspectorOpen ?? window.innerWidth > 1240);
      }
    } },
    { id: "panel.left", label: "Toggle side panel", description: "Show or hide the activity side panel.", group: "Layout", run: () => setLeftTab((t) => (t ? null : "songs")) },
    { id: "panel.dock", label: "Toggle bottom dock", description: "Show or hide the keyboard and mixer dock.", group: "Layout", run: () => setDockOpen((v) => !v) },
    { id: "panel.controls", label: "Toggle player controls", description: "Show or hide the detailed tempo, loop, pitch, click and audio engine controls under the transport.", group: "Layout", run: () => setL((l) => ({ controlsOpen: !l.controlsOpen })) },
    { id: "panel.inspector", label: "Toggle inspector", description: "Show or hide the right-hand inspector.", group: "Layout", run: () => setInspectorOpen((v) => !v) },
    { id: "view.tab.chords", label: "Centre tab: Chords", description: "Show the chord chart in the centre pane.", group: "View", run: () => setL({ centreTab: "chords" }) },
    { id: "view.tab.roll", label: "Centre tab: Piano roll", description: "Show the harmonic piano roll in the centre pane.", group: "View", run: () => setL({ centreTab: "roll" }) },
    { id: "view.tab.lyrics", label: "Centre tab: Lyrics", description: "Show lyrics in the centre pane.", group: "View", run: () => setL({ centreTab: "lyrics" }) },
    { id: "view.split", label: "Toggle split view", description: "Show two centre panes side by side.", group: "View", run: () => setL((l) => ({ split: !l.split })) },
    { id: "layout.practice", label: "Layout: Practice", description: "Chords only, inspector open, dock closed.", group: "Layout", run: () => applyPreset("practice") },
    { id: "layout.edit", label: "Layout: Edit", description: "Chords + piano roll split, analysis dock open.", group: "Layout", run: () => applyPreset("edit") },
    { id: "layout.perform", label: "Layout: Perform", description: "Lyrics + chords, keyboard dock, panels hidden.", group: "Layout", run: () => applyPreset("perform") },
    { id: "layout.editMode", label: "Edit layout", description: "Toggle layout editing: drag rail icons to reorder, drag panel edges to resize, hide panels, save presets.", group: "Layout", run: () => setL((l) => ({ editMode: !l.editMode })) },
    { id: "layout.reset", label: "Reset layout", description: "Restore the default panel arrangement, sizes and tabs.", group: "Layout", run: resetLayout },
    { id: "file.exportMidi", label: "Export chord chart as MIDI", description: "Download the chart as a .mid file — chord tones plus bass, with the detected tempo map.", group: "File", run: exportMidi },
    { id: "palette.open", label: "Open command palette", description: "Search and run any command.", group: "Layout", run: () => {
      setQuery(""); setSel(0); setLinkerOpen(false); setSheetOpen(false); setPaletteOpen((v) => !v);
    } },
    { id: "help.open", label: "Keyboard shortcuts", description: "Show every command and its key binding.", group: "Layout", run: () => setHelpOpen((v) => !v) },
  ];
  cmdRef.current = commands;

  const rebind = (id: string, combo: string) => {
    setBinds((b) => {
      const n = { ...b };
      Object.keys(n).forEach((k) => { if (n[k] === combo && k !== id) n[k] = ""; });
      n[id] = combo;
      saveBinds(n);
      return n;
    });
    setListening(null);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      // Holding a key must not auto-repeat transport, edits or loop moves; handled inputs stop here too.
      if (e.repeat || e.defaultPrevented) return;
      const t = e.target as HTMLElement;
      const combo = comboOf(e);
      if (listenRef.current) {
        e.preventDefault();
        if (e.key === "Escape") return setListening(null);
        if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
        rebind(listenRef.current, combo);
        return;
      }
      const ui = uiRef.current;
      if (ui.helpOpen) {
        if (e.key === "Escape" || combo === bindsRef.current["help.open"]) { e.preventDefault(); setHelpOpen(false); }
        return;
      }
      if (ui.paletteOpen) {
        if (e.key === "Escape" || combo === bindsRef.current["palette.open"]) { e.preventDefault(); setPaletteOpen(false); }
        return;
      }
      // Linker and chord-chart sheets own Escape and block workbench shortcuts while open.
      if (ui.linkerOpen || ui.sheetOpen) return;
      const typing = t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable;
      const cmd = cmdRef.current.find((c) => bindsRef.current[c.id] === combo);
      if (!cmd || (typing && cmd.id !== "palette.open")) return;
      e.preventDefault();
      cmd.run();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the playing row in view
  const curBar = Math.min(bars.length - 1, Math.floor(pos / bpb));
  const curRow = Math.max(0, chartRows.findIndex((r) => r.units.some((u) => u.bar <= curBar && curBar <= u.endBar)));
  useEffect(() => {
    if (!playing || !follow) return;
    rowRefs.current[curRow]?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [curRow, chartPerRow, playing, follow]);

  // palette selection stays visible
  const filtered = commands.filter((c) => `${c.label} ${c.id} ${c.group}`.toLowerCase().includes(query.toLowerCase()));
  const selIdx = Math.min(sel, Math.max(0, filtered.length - 1));
  useEffect(() => {
    if (!paletteOpen) return;
    paletteListRef.current?.querySelector<HTMLElement>("button.on")?.scrollIntoView({ block: "nearest" });
  }, [selIdx, paletteOpen, query]);

  // ---- rendering helpers
  const curEvent = events.find((e) => e.start <= pos && pos < e.end) ?? events[0];
  const curName = disp(curEvent.name);
  const curTones = chordTones(curName);
  // The chord to diagram: guitar follows the capo shape; every other instrument voices the sounding chord.
  const diagramName = instrument === "guitar" && capo > 0 ? transposeChord(curName, -capo, flats) : curName;
  const curRoot = chordRoot(curName);
  const beatInBar = Math.floor(pos % bpb);
  const effBpm = Math.round((bpm * speed) / 100);
  const origKeyName = transposeChord(ROOT_PC_NAMES[songKeyPc], 0, flats);
  const newKeyName = transposeChord(ROOT_PC_NAMES[songKeyPc], semis, flats);
  // Meter, key regions and tempo map from the analysis (4/4, single key and
  // steady tempo when there is none — the demo song has none).
  const ts: TimeSignature = analysis?.timeSignature ?? DEFAULT_TS;
  const tsLabel = timeSignatureLabel(ts);
  const keyRegions = analysis?.keyChanges ?? [];
  const regionLabel = (r: { key: string; mode: string }) =>
    `${transposeChord(r.key, semis, flats)} ${r.mode}`;
  const keySeq = keyRegions.length > 1 ? keyRegions.map(regionLabel).join(" → ") : "";
  const tempoMap = analysis?.tempoChanges ?? [];
  const tempoSeq = tempoMap.length > 1
    ? tempoMap.map((t) => String(Math.round(t.bpm))).filter((v, i, a) => i === 0 || v !== a[i - 1]).join(" → ")
    : "";
  const tsChanges = analysis?.timeSignatureChanges ?? [];
  const tsSeq = tsChanges.length > 1
    ? tsChanges.map((c) => `${c.numerator}/${c.denominator}`).filter((v, i, a) => i === 0 || v !== a[i - 1]).join(" → ")
    : "";
  const curTempo = analysis ? bpmAtBeat(analysis, pos, bpm) : bpm;
  const curKeyInfo = keyAtBeat(analysis, pos);
  const headerKey = curKeyInfo && keyRegions.length > 1
    ? { key: transposeChord(curKeyInfo.key, semis, flats), mode: curKeyInfo.mode }
    : { key: newKeyName, mode: keyMode };
  const keyMarksForBar = keyRegions.length > 1
    ? keyRegions.map((r) => ({
        startBeat: r.startBeat ?? 0,
        endBeat: r.endBeat ?? total,
        label: regionLabel(r),
      }))
    : [];
  const tempoMarksForBar = tempoMap.map((t) => ({
    beat: t.beat,
    bpm: Math.round(t.bpm * (speed / 100)),
  }));
  // Next chord for the player panel
  const nextChordName = (() => {
    const next = events.find((e) => e.start > pos);
    return next ? disp(next.name) : null;
  })();
  const nextChordDiagramName = nextChordName && instrument !== "chords"
    ? (instrument === "guitar" && capo > 0 ? transposeChord(nextChordName, -capo, flats) : nextChordName)
    : null;
  // Sections and lyrics only exist for the bundled demo chart — the real
  // pipeline detects beats, chords, key and stems, not song structure or words.
  const demoChart = track.demo === true && !analysis;
  const sections: Section[] = demoChart ? SONG.sections : [];
  const sectionOf = (bi: number) => sections.find((s) => bi >= s.start && bi < s.start + s.len) ?? sections[0] ?? { name: "Song", start: 0, len: bars.length };
  const lyricsReady = demoChart;
  const sectionsReady = demoChart && sections.length > 0;

  const barClick = (bi: number, e: React.MouseEvent, endBar = bi) => {
    if (e.shiftKey) {
      const a = Math.min(anchor.current, bi);
      const b = Math.max(anchor.current, endBar);
      setLoop({ a, b });
      setLoopOn(true);
    } else {
      anchor.current = bi;
      seek(bi);
    }
  };
  const setSectionLoop = (s: Section) => {
    setLoop({ a: s.start, b: s.start + s.len - 1 });
    setLoopOn(true);
    seek(s.start);
  };
  const saveLoop = () => {
    if (!loop) return;
    const name = loopName.trim() || `${sectionOf(loop.a).name} ${loop.a + 1}–${loop.b + 1}`;
    setNamed((n) => {
      const nx = [...n, { id: Date.now(), name, a: loop.a, b: loop.b }];
      writeJSON(lKey, nx);
      return nx;
    });
    setLoopName("");
  };
  const loadLoop = (n: NamedLoop) => { setLoop({ a: n.a, b: n.b }); setLoopOn(true); seek(n.a); };
  const deleteLoop = (id: number) => setNamed((l) => {
    const nx = l.filter((x) => x.id !== id);
    writeJSON(lKey, nx);
    return nx;
  });
  const shiftLoop = (end: "a" | "b", d: number) =>
    setLoop((l) => {
      if (!l) return l;
      const n = { ...l, [end]: clamp(l[end] + d, 0, bars.length - 1) };
      if (n.a > n.b) n[end === "a" ? "b" : "a"] = n[end];
      return n;
    });

  const run = (id: string) => commands.find((c) => c.id === id)?.run();
  const keyOf = (id: string) => prettyCombo(binds[id] ?? "");
  const toggleSec = (id: string) => setClosedSecs((c) => ({ ...c, [id]: !c[id] }));
  // An imported song has no key until its analysis reports one — never show the demo's.
  const keyInfo = !analysis && !track.demo
    ? (track.state === "error" ? "Key not detected — retry the analysis" : "Detecting key…")
    : keyRegions.length > 1
      ? `${keySeq}${semis ? ` (transposed ${semis > 0 ? "+" : ""}${semis})` : ""}`
      : semis ? `${origKeyName} ${keyMode} → ${newKeyName} ${keyMode}` : `${newKeyName} ${keyMode}`;
  const stemItems = analysis?.hasStems ? REAL_STEM_ITEMS : STEMS;
  const mixerPct = stemsReady ? 100 : (imp?.steps.demucs?.pct ?? 0);
  const jobStep = imp && importInProgress(imp)
    ? REAL_STEPS.find((s) => imp.steps[s.id]?.state === "running")
    : undefined;

  const leftTabs: { id: LeftTab; label: string; icon: IconName }[] = [
    { id: "songs", label: "Songs", icon: "library" },
    { id: "loops", label: "Loops", icon: "loop" },
    { id: "sections", label: "Sections", icon: "target" },
    { id: "mixer", label: "Mixer", icon: "sliders" },
    { id: "analysis", label: "Analysis", icon: "pulse" },
    { id: "controls", label: "Controls", icon: "command" },
  ];

  return (
    <div className={`wb ${leftTab ? "" : "no-left"} ${inspectorOpen ? "" : "no-right"} ${dockOpen ? "" : "no-dock"} ${ui.showStatusBar ? "" : "no-status"} ${editMode ? "edit" : ""}`}
      style={{ "--side-w": `${sideW}px`, "--insp-w": `${inspW}px` } as React.CSSProperties}>
      {/* ---------- title bar ---------- */}
      <header className="titlebar">
        <button type="button" className="tb-back" onClick={() => { if (playingRef.current) togglePlay(); onBack(); }}><Icon name="back" size={15} /><span>{backLabel}</span></button>
        <span className="tb-divider" />
        <div className="tb-song">
          <span className="tb-mark"><Icon name="waveform" size={15} /></span>
          <strong>{title}</strong>
          <span className="tb-artist">{artist}</span>
        </div>
        {ui.showTitlePills && !pending && (
        <div className="tb-pills">
          <span className="pill-tag"><i className="dot blue" />{headerKey.key} {headerKey.mode}{semis && keyRegions.length <= 1 ? ` · was ${origKeyName}` : ""}</span>
          {keySeq && <span className="pill-tag pill-change" title={`Key changes: ${keySeq}`}><Icon name="music" size={11} />{keySeq}</span>}
          <span className="pill-tag" title={tempoSeq ? `Tempo changes: ${tempoSeq} bpm` : undefined}>{tempoSeq ? `${tempoSeq} bpm` : `${curTempo} bpm`}</span>
          <span className="pill-tag" title={tsSeq ? `Time signature changes: ${tsSeq}` : "Time signature"}>{tsLabel}</span>
          {tsSeq && <span className="pill-tag pill-change" title={`Time signature changes: ${tsSeq}`}>{tsSeq}</span>}
          <span className="pill-tag">{bars.length} bars</span>
        </div>
        )}
        {pending && (
          <span className="tb-pill-importing" role="status"><i />Analysing{jobStep ? ` · ${jobStep.label} · ${Math.floor(imp?.steps[jobStep.id]?.pct ?? 0)}%` : track.state === "error" ? " — needs a retry" : ""}</span>
        )}
        <button type="button" className="palette-trigger" onClick={() => run("palette.open")} data-command="palette.open">
          <Icon name="search" size={14} /><span>Search commands</span><kbd>{keyOf("palette.open")}</kbd>
        </button>
        {editMode && (
          <div className="edit-pill" role="status">
            <Icon name="sliders" size={13} />
            <span>Editing layout — drag rail icons to reorder, panel edges to resize</span>
            <button type="button" className="edit-pill-btn" onClick={saveCurrentPreset}>Save as preset</button>
            <button type="button" className="edit-pill-btn" onClick={resetLayout}>Reset</button>
            <button type="button" className="edit-pill-btn primary" onClick={() => setL({ editMode: false })}>Done</button>
          </div>
        )}
        <div className="tb-actions">
          <button type="button" className={`icon-btn ${editMode ? "on" : ""}`} onClick={() => run("layout.editMode")} title={`Edit layout · ${keyOf("layout.editMode")}`} aria-label="Edit layout" aria-pressed={editMode} data-command="layout.editMode"><Icon name="sliders" size={16} /></button>
          <button type="button" className="icon-btn" onClick={undo} disabled={!past.length} title={`Undo ${keyOf("edit.undo")}`} aria-label="Undo" data-command="edit.undo"><Icon name="undo" size={16} /></button>
          <button type="button" className="icon-btn" onClick={redo} disabled={!future.length} title={`Redo ${keyOf("edit.redo")}`} aria-label="Redo" data-command="edit.redo"><Icon name="redo" size={16} /></button>
          <span className="vr" />
          <button type="button" className={`icon-btn ${leftTab ? "on" : ""}`} onClick={() => run("panel.left")} title={`Side panel · ${keyOf("panel.left")}`} aria-label="Toggle side panel" aria-pressed={!!leftTab} data-command="panel.left"><Icon name="panelLeft" size={16} /></button>
          <button type="button" className={`icon-btn ${dockOpen ? "on" : ""}`} onClick={() => run("panel.dock")} title={`Bottom dock · ${keyOf("panel.dock")}`} aria-label="Toggle dock" aria-pressed={dockOpen} data-command="panel.dock"><Icon name="panelBottom" size={16} /></button>
          <button type="button" className={`icon-btn ${inspectorOpen ? "on" : ""}`} onClick={() => run("panel.inspector")} title={`Inspector · ${keyOf("panel.inspector")}`} aria-label="Toggle inspector" aria-pressed={inspectorOpen} data-command="panel.inspector"><Icon name="panelRight" size={16} /></button>
        </div>
      </header>

      {/* ---------- activity rail ---------- */}
      <nav className="rail" aria-label="Panels">
        {railOrder.map((id) => {
          const t = leftTabs.find((x) => x.id === id)!;
          return (
            <button type="button" key={t.id} className={`rail-btn ${leftTab === t.id ? "on" : ""}`}
              draggable={editMode}
              onDragStart={editMode ? (e) => { railDrag.current = t.id; e.dataTransfer.effectAllowed = "move"; } : undefined}
              onDragOver={editMode ? (e) => { e.preventDefault(); moveRailTab(t.id, e); } : undefined}
              onDragEnd={() => { railDrag.current = null; }}
              onClick={() => setLeftTab(leftTab === t.id ? null : t.id)} title={editMode ? `${t.label} — drag to reorder` : t.label} aria-label={t.label} aria-pressed={leftTab === t.id}>
              <Icon name={t.icon} size={19} />
            </button>
          );
        })}
        <span className="rail-gap" />
        <button type="button" className="rail-btn" onClick={() => run("view.focus")} title={`Focus mode · ${keyOf("view.focus")}`} aria-label="Toggle focus mode"><Icon name="focus" size={18} /></button>
      </nav>

      {/* ---------- drawer scrims for compact windows ---------- */}
      {((compact && leftTab) || (tight && inspectorOpen)) && (
        <div className="drawer-scrim" onClick={() => {
          if (compact && leftTab) setLeftTab(null);
          else if (tight && inspectorOpen) setInspectorOpen(false);
        }} />
      )}

      {/* ---------- side panel ---------- */}
      {leftTab && (
        <SidePanel key={leftTab}
          tab={leftTab} title={title} artist={artist} named={named} loop={loop} loopOn={loopOn} loopName={loopName} setLoopName={setLoopName}
          saveLoop={saveLoop} loadLoop={loadLoop} deleteLoop={deleteLoop} setSectionLoop={setSectionLoop}
          sections={sections} sectionsReady={sectionsReady}
          stemsReady={stemsReady} stemsPct={mixerPct} stemItems={stemItems} stems={stems}
          onStem={(id, patch) => setStems((x) => ({ ...x, [id]: { ...x[id], ...patch } }))} gainOf={gainOf}
          onResizeStart={startResize("side")}
          editMode={editMode} onHidePanel={() => setLeftTab(null)}
          server={server} imp={imp} pending={pending} analysis={analysis} audioState={audioState}
          onRunSteps={runSteps} onCancel={cancel}
          commands={commands} binds={binds} midiBinds={midiBinds} listening={listening} setListening={startListening} resetBinds={resetBinds}
          openLinker={() => { setListening(null); setLinkerOpen(true); }} exportLinks={exportLinks} />
      )}

      {/* ---------- stage ---------- */}
      <main className={`stage-c ${controlsOpen ? "controls-open" : ""}`}>
        <div className="transport-wrap">
          <div className="transport">
            <div className="tp-main">
              {/* Play is locked until the song has a chart and its audio: a play
                  button over an empty chart that makes no sound reads as broken. */}
              <button type="button" className={`play-btn ${pending || audioState === "loading" ? "locked" : ""}`} onClick={togglePlay}
                disabled={pending || audioState === "loading"}
                aria-label={playing ? "Pause" : "Play"} aria-pressed={playing} data-command="transport.play"
                title={pending ? "Play unlocks when the analysis has finished" : audioState === "loading" ? "Loading the audio…" : `Play / pause · ${keyOf("transport.play")}`}>
                <Icon name={pending || audioState === "loading" ? "clock" : playing ? "pause" : "play"} size={18} />
              </button>
              <button type="button" className="icon-btn tp-restart" onClick={() => run("transport.restart")} disabled={pending} title={`Restart · ${keyOf("transport.restart")}`} aria-label="Restart" data-command="transport.restart"><Icon name="restart" size={16} /></button>
              <div className="tp-stats">
                <div className="tp-stat"><span>{countIn ? "Count-in" : "Bar"}</span>{pending ? <b className="tp-pending"><i>—</i></b> : <b>{countIn ? countIn : curBar + 1}<small>/{countIn ? Math.round(bpb) : bars.length}</small></b>}</div>
                <div className="tp-stat"><span>Beat</span><div className="beat-dots">{Array.from({ length: Math.round(bpb) }, (_, b) => <i key={b} className={!pending && b === (countIn ? countIn - 1 : beatInBar) ? "on" : ""} />)}</div></div>
                <div className="tp-stat tp-time"><span>Time</span>{pending ? <b className="tp-pending"><i>—:—</i></b> : <b><u ref={(el) => { timeRef.current = el; if (el) el.textContent = fmt((posRef.current * 60) / live.current.bpm); }}>{fmt(0)}</u><small>/ {fmt((total * 60) / bpm)}</small></b>}</div>
              </div>
            </div>

            <div className="now-card">
              <div className="now-card-main">
                <div className="now-top"><span>Now playing</span>{capo > 0 && <em>capo {capo} · shape {transposeChord(curName, -capo, false)}</em>}</div>
                <div className="now-bottom">
                  <div className="now-chord-wrap">
                    {pending ? (
                      // No chart yet: a quiet dash rather than the blank chart's "N".
                      <strong className="chord now-chord is-pending" aria-label="Analysing">—</strong>
                    ) : ui.nashvilleMode === "on" ? (
                      <strong key={curName} className="chord now-chord now-nashville-only" aria-label="Nashville number">
                        {chordToNashville(curName, songKeyPc, keyMode, ui.nashvilleFromRelativeMajor, ui.numberSystem)}
                      </strong>
                    ) : (
                      <>
                        <strong key={curName} className="chord now-chord"><ChordLabel name={curName} /></strong>
                        {ui.nashvilleMode === "both" && (
                          <span className="now-nashville" aria-label="Nashville number">
                            {chordToNashville(curName, songKeyPc, keyMode, ui.nashvilleFromRelativeMajor, ui.numberSystem)}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  {!pending && <div className="now-tones">{curTones.map((pc) => <i key={pc}>{ROOT_PC_NAMES[pc]}</i>)}</div>}
                </div>
              </div>
              {ui.showNowPlayingDiagram && instrument !== "chords" && !pending && (
                <InstrumentDiagram key={`${instrument}:${diagramName}`} name={diagramName} instrument={instrument} className="now-cd"
                  active={ui.showFingerHighlight} showFret={ui.showFretTextOnBlocks} labels={false} />
              )}
            </div>

            <div className="tp-tools">
              <button type="button" className={`chip-toggle ${loopOn ? "on" : ""}`} onClick={() => run("loop.toggle")} disabled={!loop} title={`Loop · ${keyOf("loop.toggle")}`} data-command="loop.toggle"><Icon name="loop" size={13} /><span>Loop</span></button>
              <button type="button" className={`chip-toggle ${metro ? "on" : ""}`} onClick={() => run("click.toggle")} title={`Metronome · ${keyOf("click.toggle")}`} data-command="click.toggle"><Icon name="pulse" size={13} /><span>Metronome</span></button>
              <button type="button" className={`chip-toggle ${countOn ? "on" : ""}`} onClick={() => run("countin.toggle")} title={`Count-in · ${keyOf("countin.toggle")}`} data-command="countin.toggle"><Icon name="clock" size={13} /><span>Count-in</span></button>
              {/* The synth backing belongs to the demo chart; it is noise on a song still being imported. */}
              {!pending && audioState !== "ready" && (
                <button type="button" className={`chip-toggle ${midiPlayback ? "on" : ""}`} onClick={() => run("playback.midi")} aria-pressed={midiPlayback} title={`Demo backing ${midiPlayback ? "on" : "off"} · built-in synth${keyOf("playback.midi") ? ` · ${keyOf("playback.midi")}` : ""}`} data-command="playback.midi"><Icon name="music" size={13} /><span>Demo backing</span></button>
              )}
              <div className="speed-stepper" title={pending ? "Practice speed · available once the chart is ready" : `Practice speed · ${effBpm} bpm effective · pitch preserved`}>
                <button type="button" onClick={() => run("speed.down")} aria-label="Slower by 5%"><Icon name="minus" size={13} /></button>
                <button type="button" className="speed-val" onClick={() => run("speed.reset")} title="Reset speed to 100%"><b>{speed}%</b><small>{pending ? "bpm —" : `${effBpm} bpm`}</small></button>
                <button type="button" onClick={() => run("speed.up")} aria-label="Faster by 5%"><Icon name="plus" size={13} /></button>
              </div>
              <button type="button" className={`chip-toggle ${controlsOpen ? "on" : ""}`} onClick={() => setL((l) => ({ controlsOpen: !l.controlsOpen }))}
                aria-expanded={controlsOpen} aria-controls="player-controls" title={`Player controls · ${keyOf("panel.controls")}`} data-command="panel.controls">
                <Icon name="sliders" size={13} /><span>Controls</span>
              </button>
              {stretchErr && (
                <span className="stretch-error" role="alert" title={stretchErr}>
                  <Icon name="x" size={13} />
                  <span>Time-stretch engine failed — real-audio playback off, synth backing only</span>
                </span>
              )}
            </div>

          </div>
        </div>

        {/* Player controls open as a drawer inside the timeline card so both
            read as one panel instead of a floating card hovering above it. */}
        {(ui.showTimeline || controlsOpen) && (
        <div className={`timeline-dock ${ui.showTimeline ? "" : "no-timeline"} ${controlsOpen ? "has-controls" : ""}`}>
          {controlsOpen && (
            <PlayerControls
              speed={speed} effBpm={effBpm} semis={semis} capo={capo} simple={simple} keyInfo={keyInfo}
              loop={loop} loopOn={loopOn} ramp={ramp} repeats={repeats}
              metro={metro} countOn={countOn} curBar={curBar} ui={ui}
              setSpeed={(v) => setSpeed(clamp(v, 40, 150))} setLoopOn={setLoopOn}
              shiftLoop={shiftLoop} setRepeats={setRepeats} setRamp={setRamp}
              setMetro={setMetro} setCountOn={setCountPref} setSimple={setSimple} onUiChange={updateUi}
              run={run} onClose={() => setL({ controlsOpen: false })} />
          )}
          {ui.showTimeline && !pending && (
            <SeekBar
              bars={bars.length} total={total} pos={pos} bpm={bpm}
              beatsPerBar={bpb}
              loop={loop} loopOn={loopOn} named={named}
              sections={sections} sectionsReady={sectionsReady} sectionsPending={!analysis}
              chordMarks={chordMarks} follow={follow} wave={wave}
              keyMarks={keyMarksForBar} tempoMarks={tempoMarksForBar}
              playing={playing} getPos={() => posRef.current}
              onSeekBeat={seekBeat} onLoopDrag={loopDrag} onLoopCreate={loopCreate}
              onLoadLoop={loadLoop} onSectionLoop={setSectionLoop}
              onToggleFollow={() => setFollow((v) => !v)} />
          )}
          {/* No chart yet: a slim strip stands in for the timeline instead of a
              20-second blank one. */}
          {ui.showTimeline && pending && (
            <div className="timeline-pending" role="status">
              <span className="tp-dot" aria-hidden="true" />
              <span>{track.state === "error" ? "Timeline appears once the analysis has run" : "Analysing — the timeline appears with the chart"}</span>
              {importInProgress(imp) && track.progress > 0 && <em>{Math.floor(track.progress)}%</em>}
            </div>
          )}
        </div>
        )}

        {/* Extra passes (stems, notes) on an analysed song run alongside playback;
            a slim banner says so. A first import shows the import stage in the
            centre pane instead of this banner. */}
        {!pending && analysis && importInProgress(imp) && (
          <div className="import-banner" role="status">
            <Icon name="pulse" size={14} />
            <span>
              <b>{jobStep ? `${jobStep.label} (${jobStep.tool}) · ${Math.floor(imp?.steps[jobStep.id]?.pct ?? 0)}%` : "Extra pass queued"}</b>
              {" — the new tracks join this song when it finishes; playback keeps going."}
            </span>
          </div>
        )}

        {/* ---------- centre tabs ---------- */}
        <div className="centre-tabs">
          <div className="ct-tabs" role="tablist" aria-label="Centre view">
            {([["chords", "Chords"], ["roll", "Piano roll"], ["lyrics", "Lyrics"]] as [CentreTab, string][]).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={centreTab === id}
                className={`ct-tab ${centreTab === id ? "on" : ""}`}
                onClick={() => setL({ centreTab: id })}>{label}</button>
            ))}
          </div>
          {split && (
            <div className="ct-split-tabs">
              <span className="ct-split-label">Right pane</span>
              <Segmented size="sm" value={splitTab} onChange={(v) => setL({ splitTab: v as SplitTab })} label="Split pane"
                options={[{ value: "roll", label: "Piano roll" }, { value: "lyrics", label: "Lyrics" }]} />
            </div>
          )}
          <div className="ct-actions">
            <button type="button" className="ct-chart" onClick={() => run("chord.chart")}
              title={`Chord chart · ${keyOf("chord.chart")}`} aria-label="Open chord chart" data-command="chord.chart">
              <Icon name="guitar" size={13} /><span>Chord chart</span>
            </button>
            <button type="button" className="ct-chart" onClick={exportMidi}
              title={`Export chord chart as MIDI · ${keyOf("file.exportMidi")}`} aria-label="Export chord chart as MIDI" data-command="file.exportMidi">
              <Icon name="download" size={13} /><span>MIDI</span>
            </button>
            <button type="button" className={`ct-split ${split ? "on" : ""}`} onClick={() => setL((l) => ({ split: !l.split }))}
              aria-pressed={split} title="Split the centre into two panes">
              <Icon name="copy" size={13} /><span>Split</span>
            </button>
          </div>
        </div>

        <div className={`centre-body ${split ? "split" : ""}`}>
          <section className="pane" aria-label={pending ? "Importing" : centreTab === "chords" ? "Chord chart" : centreTab === "roll" ? "Piano roll" : "Lyrics"}>
            {/* A song still being imported shows the analysis in progress here
                instead of a blank chart; once results land the chart replaces it. */}
            {pending && (
              <ImportStage title={title} audioName={track.audioName} imp={imp} server={server} track={track}
                onRetry={retry} onCancel={cancel} />
            )}
            {centreTab === "chords" && !pending && (
            <div className="chart" ref={chartRef}>
          {chartRows.map((row, r) => (
            <div key={r} className="chart-row" style={{ ["--per" as any]: row.cols }} ref={(el) => { rowRefs.current[r] = el; }}>
              {row.units.map((u) => {
                const bi = u.bar;
                const isLong = u.kind === "long";
                const cells = u.cells;
                const bar = bars[bi];
                const sc = sectionOf(bi);
                const inLoop = !!loop && !(u.endBar < loop.a || bi > loop.b);
                const loopA = !!loop && loop.a >= bi && loop.a <= u.endBar;
                const loopB = !!loop && loop.b >= bi && loop.b <= u.endBar;
                const isCur = curBar >= bi && curBar <= u.endBar;
                const singleOrigin = cells.length === 1 ? u.origins[0] : null;
                const singleName = singleOrigin && editing?.bar !== singleOrigin.bar ? disp(cells[0].name) : null;
                const singleShape = singleName && capo > 0 ? transposeChord(singleName, -capo, flats) : singleName;
                const uStart = bi * bpb;
                const uEnd = (u.endBar + 1) * bpb;
                const headFrac = clamp((posRef.current - uStart) / Math.max(1e-6, uEnd - uStart), 0, 1);
                return (
                  <Card key={`${u.kind}-${bi}`}
                    style={{ gridColumn: `span ${u.span}` }}
                    className={`bar-card gap-0 py-0 shadow-none ${isLong ? "long-block" : ""} ${cells.length > 1 ? "multi" : ""} ${isCur ? "cur" : ""} ${inLoop ? (loopOn ? "loop" : "loop-off") : ""} ${loopA ? "la" : ""} ${loopB ? "lb" : ""}`}
                    onClick={(e) => barClick(bi, e, u.endBar)}>
                    <div className="bar-top">
                      {ui.showBarNumbers && (
                        <span className="bar-no">
                          {isLong ? `${String(bi + 1).padStart(2, "0")}–${String(u.endBar + 1).padStart(2, "0")}` : String(bi + 1).padStart(2, "0")}
                        </span>
                      )}
                      {isLong && <span className="bar-span" title={`Chord held for ${u.span} bars`}>{u.span} bars</span>}
                      {ui.showSectionTags && sectionsReady && bi === sc.start && <span className="bar-tag"><i style={{ background: SECTION_TONE[sc.name] }} />{sc.name}</span>}
                      {!isLong && (
                        <button type="button" className="bar-split" title={cells.length === 1 ? "Split into two chords" : "Merge to one chord"}
                          aria-label={cells.length === 1 ? `Split bar ${bi + 1}` : `Merge bar ${bi + 1}`}
                          onClick={(e) => { e.stopPropagation(); toggleSplit(bi); }}>{cells.length === 1 ? "÷" : "="}</button>
                      )}
                    </div>
                    <div className="bar-body">
                    <div className="bar-cells">
                      {cells.map((c, ci) => {
                        const org = u.origins[ci] ?? { bar: bi, cell: ci };
                        const isEd = editing?.bar === org.bar && editing.cell === org.cell;
                        const name = disp(c.name);
                        // Hot when the block this cell belongs to (hold cells continue
                        // a block that started in an earlier bar) is the one sounding.
                        const cellBlk = cellBlockOf(org, c.name);
                        const hot = isCur && !!curBlock && cellBlk === curBlock;
                        // Width follows the exact beat the chord changes on: a cell
                        // holding 3 beats of a 4-beat bar takes three quarters of
                        // the card, so the boundary between the two chords sits on
                        // the beat the change actually lands on.
                        const cellSpan = Math.max(0.001, (cells[ci + 1]?.beat ?? bpb) - c.beat);
                        const beatText = (b: number) => (Number.isInteger(b) ? String(b) : b.toFixed(1));
                        return (
                          <div key={ci} className={`cell ${hot ? "hot" : ""}`}
                            style={{ flex: `${cellSpan} 1 0`, minWidth: 0, overflow: "hidden" }}
                            title={`Bar ${bi + 1}${c.hold ? " · held from the previous bar" : c.beat > 1e-3 ? ` · changes on beat ${beatText(c.beat + 1)}` : ""}`}
                            onDoubleClick={(e) => { e.stopPropagation(); startEdit(org.bar, org.cell); }}>
                            {isEd ? (
                              <input autoFocus className={`chord-input ${editErr ? "bad" : ""}`} value={editVal}
                                aria-label={`Chord for bar ${org.bar + 1}`}
                                onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                                onChange={(e) => { setEditVal(e.target.value); setEditErr(false); }}
                                onBlur={finishEdit}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); finishEdit(); }
                                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(null); }
                                }} />
                            ) : (
                              <>
                                {ui.nashvilleMode === "on" ? (
                                  <span className="chord now-nashville-only" aria-label="Nashville number">
                                    {chordToNashville(name, songKeyPc, keyMode, ui.nashvilleFromRelativeMajor, ui.numberSystem)}
                                  </span>
                                ) : (
                                  <>
                                    <span className="chord"><ChordLabel name={name} /></span>
                                    {ui.nashvilleMode === "both" && (
                                      <span className="now-nashville" aria-label="Nashville number">
                                        {chordToNashville(name, songKeyPc, keyMode, ui.nashvilleFromRelativeMajor, ui.numberSystem)}
                                      </span>
                                    )}
                                  </>
                                )}
                                {capo > 0 && <span className="shape">shape {transposeChord(name, -capo, false)}</span>}
                                {/* A diagram needs a beat of room; a narrow
                                    sub-beat cell shows just its chord name. */}
                                {cells.length > 1 && instrument !== "chords" && ui.showSplitDiagrams && cellSpan >= 1 &&
                                  (ui.chordBlockMode === "all" || (ui.chordBlockMode === "active" && hot)) && (
                                  <InstrumentDiagram
                                    name={instrument === "guitar" && capo > 0 ? transposeChord(name, -capo, flats) : name}
                                    instrument={instrument} className="bar-cd bar-cd-split"
                                    active={hot && ui.showFingerHighlight}
                                    showFret={ui.showFretTextOnBlocks} labels={ui.chordDiagramSize === "lg"} />
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {singleName && instrument !== "chords" &&
                      (ui.chordBlockMode === "all" || (ui.chordBlockMode === "active" && isCur)) && (
                      <InstrumentDiagram
                        name={instrument === "guitar" ? (singleShape ?? singleName) : singleName}
                        instrument={instrument} className="bar-cd" active={isCur && ui.showFingerHighlight}
                        showFret={ui.showFretTextOnBlocks} labels={ui.chordDiagramSize !== "sm"} />
                    )}
                    </div>
                    {ui.showBeatDots && <div className="bar-beats">{Array.from({ length: Math.round(bpb) }, (_, b) => <i key={b} className={isCur && !countIn && b === beatInBar ? "on" : ""} />)}</div>}
                    {isLong && <div className="bar-hold" aria-hidden="true"><i /><i /><i /></div>}
                    {lyricsReady && showLyrics && !isLong && <div className="bar-lyric">{bar?.lyric ?? "\u00A0"}</div>}
                    {isCur && <div className="bar-head" ref={(el) => { headRef.current = el; if (el) el.style.transform = `translate3d(${(headFrac * 100).toFixed(2)}cqw,0,0)`; }} />}
                    {isCur && <span key={`${curEvent?.start}:${curName}`} className="bar-chord-flash" aria-hidden="true" />}
                  </Card>
                );
              })}
            </div>
          ))}
        </div>
            )}
            {centreTab === "roll" && (
              <PianoRoll events={events} disp={disp} pos={pos} total={total} bpm={bpm}
                onSeekBeat={seekBeat} follow={follow}
                notes={analysis?.notes ?? null} noteShift={semis} beatTimes={analysis?.beats ?? null}
                beatsPerBar={bpb} notesEngine={analysis?.notesEngine ?? null} />
            )}
            {centreTab === "lyrics" && (
              <LyricsPane bars={bars} curBar={curBar} lyricsReady={lyricsReady} onSeekBar={seek} />
            )}
          </section>

          {split && (
            <>
              <div className="pane-divider" aria-hidden="true" />
              <section className="pane" aria-label={splitTab === "roll" ? "Piano roll" : "Lyrics"}>
                <div className="pane-head">
                  <span>{splitTab === "roll" ? "Piano roll" : "Lyrics"}</span>
                </div>
                {splitTab === "roll" ? (
                  <PianoRoll events={events} disp={disp} pos={pos} total={total} bpm={bpm}
                    onSeekBeat={seekBeat} follow={follow}
                    notes={analysis?.notes ?? null} noteShift={semis} beatTimes={analysis?.beats ?? null}
                    beatsPerBar={bpb} notesEngine={analysis?.notesEngine ?? null} />
                ) : (
                  <LyricsPane bars={bars} curBar={curBar} lyricsReady={lyricsReady} onSeekBar={seek} />
                )}
              </section>
            </>
          )}
        </div>

        {/* ---------- dock ---------- */}
        {dockOpen && (
          <Dock tab={dockTab} onTab={setDockTab} stemsReady={stemsReady} stemsPct={mixerPct} items={stemItems}
            midiStatus={midiStatus} onConnectMidi={() => { void connectMidi(); }}
            curTones={curTones} curRoot={curRoot} onNote={noteOn}
            stems={stems} onStem={(id, patch) => setStems((x) => ({ ...x, [id]: { ...x[id], ...patch } }))} gainOf={gainOf}
            log={log}
            onClose={() => run("panel.dock")} />
        )}
      </main>

      {/* ---------- inspector ---------- */}
      {inspectorOpen && (
        <Inspector
          follow={follow} showLyrics={showLyrics} perRow={perRow}
          closedSecs={closedSecs} toggleSec={toggleSec} run={run}
          setPerRow={setPerRow} setFollow={setFollow} setShowLyrics={setShowLyrics}
          ui={ui} onUiChange={updateUi} onOpenCustomize={() => setCustomOpen(true)}
          instrument={prefs.instrument} onInstrument={(v) => { const s = { ...loadSettings(), instrument: v }; saveSettings(s); setPrefs(loadSettings()); }}
          diagramName={diagramName}
          onPreset={applyPreset} onResizeStart={startResize("insp")}
          editMode={editMode} onHidePanel={() => setInspectorOpen(false)}
          customPresets={customPresets} onApplyCustomPreset={applyCustomPreset}
          onDeleteCustomPreset={removeCustomPreset} onSaveCurrentPreset={saveCurrentPreset}
          onResetLayout={resetLayout} />
      )}

      {/* ---------- status bar ---------- */}
      {ui.showStatusBar && (
      <footer className="statusbar">
        <span className={`sb state ${playing ? "live" : ""}`}><i />{playing ? (countIn ? "Count-in" : "Playing") : "Paused"}</span>
        {!pending && <span className="sb">Bar {curBar + 1}.{beatInBar + 1}</span>}
        {!pending && <span className="sb hide-sm">{semis ? `${origKeyName} → ${newKeyName}` : newKeyName}</span>}
        {!pending && <span className="sb">{effBpm} bpm · {speed}%</span>}
        {!pending && <span className="sb hide-sm">{loop ? `${loopOn ? "Loop" : "Loop off"} ${loop.a + 1}–${loop.b + 1}` : "No loop"}</span>}
        <span className="sb grow" />
        <span className="sb hide-md">{analysis?.audioName ? `${analysis.audioName} · ` : ""}{pending ? (importInProgress(imp) ? `Analysing ${jobStep ? `${jobStep.label} ` : ""}${Math.floor(imp?.steps[jobStep?.id ?? "beats"]?.pct ?? 0)}% · ${track.progress}%` : track.state === "error" ? "Analysis failed" : "Queued") : analysis ? "Analysis complete" : "Demo chart"}</span>
      </footer>
      )}

      {/* ---------- shortcut help ---------- */}
      {helpOpen && (
        <div className="scrim help-scrim" onMouseDown={() => setHelpOpen(false)}>
          <div className="help-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
            <div className="panel-head">
              <span>Keyboard shortcuts</span>
              <button type="button" className="icon-btn" onClick={() => setHelpOpen(false)} aria-label="Close"><Icon name="x" size={15} /></button>
            </div>
            <div className="help-groups">
              {Array.from(new Set(commands.map((c) => c.group))).map((g) => (
                <div className="help-group" key={g}>
                  <div className="field-label">{g}</div>
                  {commands.filter((c) => c.group === g).map((c) => (
                    <div className="help-row" key={c.id}>
                      <span className="help-label" title={c.description}>{c.label}</span>
                      <kbd>{keyOf(c.id) || "—"}</kbd>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---------- command palette ---------- */}
      {paletteOpen && (
        <div className="scrim palette-scrim" onMouseDown={() => setPaletteOpen(false)}>
          <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()}>
            <div className="palette-search">
              <Icon name="search" size={17} />
              <input autoFocus value={query} placeholder="Search commands…" aria-label="Search commands"
                onChange={(e) => { setQuery(e.target.value); setSel(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setSel(Math.min(filtered.length - 1, selIdx + 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(0, selIdx - 1)); }
                  else if (e.key === "Enter") {
                    const c = filtered[selIdx];
                    setPaletteOpen(false);
                    if (c && c.id !== "palette.open") c.run();
                  } else if (e.key === "Escape") setPaletteOpen(false);
                }} />
              <kbd>esc</kbd>
            </div>
            <ul className="palette-list" ref={paletteListRef}>
              {filtered.map((c, i) => (
                <li key={c.id}>
                  <button type="button" className={i === selIdx ? "on" : ""} data-command={c.id} onMouseEnter={() => setSel(i)}
                    onClick={() => { setPaletteOpen(false); if (c.id !== "palette.open") c.run(); }}>
                    <em>{c.group}</em><span>{c.label}</span>{keyOf(c.id) && <kbd>{keyOf(c.id)}</kbd>}
                  </button>
                </li>
              ))}
              {!filtered.length && <li className="palette-none">No matching command</li>}
            </ul>
            <div className="palette-foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
              <span><kbd>↵</kbd> Run</span>
              <span><kbd>esc</kbd> Close</span>
            </div>
          </div>
        </div>
      )}

      {/* ---------- control linker ---------- */}
      {linkerOpen && (
        <ControlLinker commands={commands} binds={binds} midiBinds={midiBinds} listening={listening} setListening={startListening}
          midiLearning={midiLearning} onMidiLearn={startMidiLearn} clearMidi={clearMidi} resetAll={resetAllLinks}
          midiStatus={midiStatus} onClose={() => { setListening(null); setMidiLearning(null); setLinkerOpen(false); }} />
      )}

      {/* ---------- chord chart dialog ---------- */}
      {sheetOpen && (
        <ChordChart title={title} entries={chordEntries} capo={capo} instrument={instrument}
          activeShape={capo > 0 ? transposeChord(curName, -capo, flats) : curName}
          verify={verifyScores}
          nashvilleMode={ui.nashvilleMode} nashvilleFromRelativeMajor={ui.nashvilleFromRelativeMajor}
          numberSystem={ui.numberSystem}
          songKeyPc={songKeyPc} keyMode={keyMode}
          onStrum={(f) => engine.strum(f)}
          onPlayChord={(n) => engine.playChord(n)}
          onExportMidi={exportMidi}
          onJumpToBar={(b) => { setSheetOpen(false); seek(b); }}
          onClose={() => setSheetOpen(false)} />
      )}
      {customOpen && (
        <CustomizeSheet value={ui} onChange={updateUi} onClose={() => setCustomOpen(false)} />
      )}
    </div>
  );
}
