import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadSettings, prefersReducedMotion, saveSettings } from "./settings";
import { applyCustomizationToRoot, loadCustomization, saveCustomization, type UiCustomization } from "./customize";
import type { Track } from "./Screens";
import { Engine, type StemId } from "./audio";
import { SECTION_TONE, SONG, type Bar, type Section } from "./song";
import {
  chordBass, chordRoot, chordTones, isValidChord, noteName, prefersFlats, simplifyChord, transposeChord,
} from "./theory";
import {
  DEFAULT_BINDS, buildControlManifest, comboOf, downloadText, loadBinds, loadMidiBinds, prettyCombo,
  saveBinds, saveMidiBinds, type ControlCommand, type KeyBinds, type MidiBinds,
} from "./controls";
import { Icon, Segmented, type IconName } from "./ui";
import {
  BG_BASE_MS, BG_STAGES, DEFAULT_LAYOUT, LAYOUT_PRESETS, clamp, deleteCustomPreset, fmt, HI, LO, loadCustomPresets,
  ROOT_PC_NAMES, saveCustomPreset, STAGES, TICK,
  loadLayout, saveLayout,
  type CentreTab, type CustomPreset, type DockTab, type LayoutPref, type LeftTab, type NamedLoop, type PresetName,
  type SplitTab, type StemState,
} from "./workbench";
import SidePanel from "./SidePanel";
import Dock, { type LogEntry } from "./Dock";
import SeekBar from "./SeekBar";
import { LyricsPane, PianoRoll } from "./centre";
import Inspector, { type Ramp } from "./Inspector";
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
};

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
  const ok = Array.isArray(p) && p.length === fallback.length &&
    p.every((b) => b && Array.isArray(b.cells) && b.cells.every((c) => c && typeof c.name === "string" && typeof c.beat === "number"));
  return ok ? p : fallback;
};
const loadNamedLoops = (key: string): NamedLoop[] | null => {
  const p = readJSON<NamedLoop[]>(key);
  return Array.isArray(p) && p.every((n) => n && typeof n.name === "string" && Number.isFinite(n.a) && Number.isFinite(n.b)) ? p : null;
};

export default function Project({ track, backLabel = "Back", onBack, start }: { track: Track; backLabel?: string; onBack: () => void; start?: Start }) {
  const title = track.title;
  const artist = track.artist;
  // Only the bundled demo track has a real chart and synth; other library entries open an honest notice.
  const available = track.demo === true;
  const [prefs, setPrefs] = useState(loadSettings);
  const engineRef = useRef<Engine | null>(null);
  if (!engineRef.current) engineRef.current = new Engine();
  const engine = engineRef.current;
  const total = SONG.bars.length * 4;
  // "Resume loop" starts on the first bar of the saved loop, not at the top of the song.
  const startBar = start?.loop?.a ?? 0;

  // ---- song & edit history
  const cKey = chartKey(title);
  const lKey = loopsKey(title);
  const [bars, setBars] = useState<Bar[]>(() => loadChart(cKey, SONG.bars));
  const [past, setPast] = useState<Bar[][]>([]);
  const [future, setFuture] = useState<Bar[][]>([]);
  const [editing, setEditing] = useState<{ bar: number; cell: number } | null>(null);
  const [editVal, setEditVal] = useState("");
  const [editErr, setEditErr] = useState(false);

  // ---- transport
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(startBar * 4);
  const [countIn, setCountIn] = useState(0);
  const [speed, setSpeed] = useState(start?.speed ?? 100);
  const [semis, setSemis] = useState(0);
  const [capo, setCapo] = useState(0);
  const [simple, setSimple] = useState(false);
  const [metro, setMetro] = useState(false);
  const [countOn, setCountOn] = useState(prefs.countIn);
  const [midiPlayback, setMidiPlayback] = useState(prefs.midiPlayback);
  const [sheetOpen, setSheetOpen] = useState(false);

  // ---- loops
  const [loop, setLoop] = useState<{ a: number; b: number } | null>(start?.loop ?? { a: 12, b: 19 });
  const [loopOn, setLoopOn] = useState(!!start?.loop);
  const [ramp, setRamp] = useState<Ramp>({ on: false, step: 5, max: 100 });
  const [repeats, setRepeats] = useState(0);
  const [named, setNamed] = useState<NamedLoop[]>(() => loadNamedLoops(lKey) ?? [
    { id: 1, name: "Chorus", a: 12, b: 19 },
    { id: 2, name: "Verse 1 turnaround", a: 10, b: 11 },
  ]);
  const [loopName, setLoopName] = useState("");

  const compact = useMediaQuery("(max-width: 1000px)");
  const tight = useMediaQuery("(max-width: 1240px)");

  // ---- workbench layout & view (persisted; narrow windows start with panels tucked away)
  const [layout, setLayout] = useState<LayoutPref>(() => {
    const saved = loadLayout();
    const narrow = window.innerWidth < 1280;
    const noInsp = window.innerWidth < 1500;
    return {
      ...DEFAULT_LAYOUT, ...saved,
      // Small windows always start collapsed, even if a wider session left panels open.
      leftTab: narrow ? null : (saved.leftTab ?? "songs"),
      inspectorOpen: noInsp ? false : (saved.inspectorOpen ?? true),
    };
  });
  const { leftTab, inspectorOpen, dockOpen, dockTab, centreTab, split, splitTab, sideW, inspW, perRow, railOrder, editMode } = layout;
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
  const [log, setLog] = useState<LogEntry[]>([{ t: 0, msg: "Project opened — analysis pipeline queued", kind: "info" }]);
  const t0Ref = useRef(Date.now());

  // ---- analysis (simulated progress; the real pipeline is a separate process)
  const [procMode, setProcMode] = useState<"gpu" | "light">(prefs.mode);
  const [quality, setQuality] = useState<"fast" | "best">(prefs.quality);
  const [progress, setProgress] = useState<Record<string, number>>({ stems: 0, notes: 0, sections: 0, lyrics: 0 });
  const [failedStages, setFailedStages] = useState<string[]>([]);
  const instrument = prefs.instrument;
  const analysing = BG_STAGES.find((s) => (progress[s] ?? 0) < 100 && !failedStages.includes(s));

  // ---- MIDI input (free-play keys & control links)
  const [midiStatus, setMidiStatus] = useState("No MIDI keyboard connected · use the keys on screen");

  // ---- derived
  const events = useMemo(() => {
    const list: { start: number; end: number; name: string; bar: number; cell: number }[] = [];
    bars.forEach((b, bi) => b.cells.forEach((c, ci) => list.push({ start: bi * 4 + c.beat, end: 0, name: c.name, bar: bi, cell: ci })));
    list.forEach((e, i) => (e.end = i + 1 < list.length ? list[i + 1].start : total));
    return list;
  }, [bars, total]);

  const keyPc = (SONG.keyPc + semis + 120) % 12;
  const flats = prefersFlats(keyPc);
  const disp = useCallback(
    (name: string) => transposeChord(simple ? simplifyChord(name) : name, semis, flats),
    [simple, semis, flats],
  );
  // Every chord in the chart, once per unique shape (capo-relative when a capo is set).
  const chordEntries = useMemo<ChordEntry[]>(() => {
    const map = new Map<string, ChordEntry>();
    bars.forEach((b, bi) => b.cells.forEach((c) => {
      const sounding = transposeChord(simple ? simplifyChord(c.name) : c.name, semis, flats);
      const shape = capo > 0 ? transposeChord(sounding, -capo, flats) : sounding;
      const hit = map.get(shape);
      if (hit) { hit.count++; hit.bars.push(bi); }
      else map.set(shape, { shape, sounding, count: 1, bars: [bi] });
    }));
    return [...map.values()].sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));
  }, [bars, semis, capo, simple, flats]);
  const stemsReady = progress.stems >= 100;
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
  const done = (s: string) => (progress[s] ?? 0) >= 100;
  const anySolo = Object.values(stems).some((s) => s.solo);
  const gainOf = (id: StemId) => {
    const s = stems[id];
    return !s.mute && (!anySolo || s.solo) ? s.vol : 0;
  };
  const syncGains = () => (Object.keys(stems) as StemId[]).forEach((id) => engine.setStem(id, gainOf(id)));

  // ---- live mirrors for imperative / long-lived handlers
  const live = useRef({} as any);
  live.current = { events, speed, loop, loopOn, ramp, metro, countOn, semis, simple, flats, disp, syncGains, midiPlayback };
  const posRef = useRef(startBar * 4);

  const countRef = useRef({ n: 0, acc: 0, active: false });
  const playingRef = useRef(false);
  playingRef.current = playing;
  const anchor = useRef(startBar);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const shownBeat = useRef(startBar * 4);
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
    if (timeRef.current) timeRef.current.textContent = fmt((p * 60) / SONG.bpm);
    if (headRef.current) headRef.current.style.transform = `translate3d(${(p % 4) * 25}cqw,0,0)`;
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

  useEffect(() => () => engine.dispose(), [engine]);

  // Detach MIDI listeners on unmount so a closed project can never trigger the old engine.
  useEffect(() => () => {
    const a = midiAccessRef.current;
    if (!a) return;
    try {
      for (const input of a.inputs.values()) input.onmidimessage = null;
      a.onstatechange = null;
    } catch { /* access already gone */ }
  }, []);

  // ---- analysis simulation: the timer only runs while a background stage is unfinished
  const failedRef = useRef<string[]>([]);
  failedRef.current = failedStages;
  const stageActive = (s: string, p: Record<string, number>) => (p[s] ?? 0) < 100 && !failedRef.current.includes(s);
  const anyPending = BG_STAGES.some((s) => stageActive(s, progress));
  const reanalyse = useCallback(() => { setFailedStages([]); setProgress({ stems: 0, notes: 0, sections: 0, lyrics: 0 }); }, []);
  const retryStage = useCallback((id: string) => setFailedStages((f) => f.filter((x) => x !== id)), []);
  // Demo hook: mark the currently running (or next queued) stage as failed so the
  // failed/retry UI can be exercised without a real model pipeline.
  const simulateFail = useCallback(() => {
    setProgress((p) => {
      const target = BG_STAGES.find((s) => (p[s] ?? 0) < 100 && !failedRef.current.includes(s));
      if (target) setFailedStages((f) => (f.includes(target) ? f : [...f, target]));
      return p;
    });
  }, []);
  useEffect(() => {
    if (!anyPending) return;
    const t = window.setInterval(() => {
      setProgress((p) => {
        const cur = BG_STAGES.find((s) => stageActive(s, p));
        if (!cur) return p;
        const mul = (procMode === "light" ? 1.8 : 1) * (quality === "best" ? 1.5 : 1);
        return { ...p, [cur]: Math.min(100, p[cur] + 100 / ((BG_BASE_MS[cur] * mul) / TICK)) };
      });
    }, TICK);
    return () => window.clearInterval(t);
  }, [anyPending, procMode, quality]);

  // ---- analysis log: diff stage progress and record transitions
  const prevProg = useRef<Record<string, number>>({ ...progress });
  const prevFailed = useRef<string[]>([]);
  useEffect(() => {
    const add: LogEntry[] = [];
    const t = (Date.now() - t0Ref.current) / 1000;
    STAGES.forEach((s) => {
      const pct = progress[s.id] ?? 0;
      const was = prevProg.current[s.id] ?? 0;
      const failed = failedStages.includes(s.id);
      if (pct === 0 && was === 0 && analysing === s.id) add.push({ t, msg: `${s.label} started — ${s.tool}`, kind: "info" });
      if (!failed && was < 100 && pct >= 100) add.push({ t, msg: `${s.label} finished — ${s.tool}`, kind: "ok" });
      if (failed && !prevFailed.current.includes(s.id)) add.push({ t, msg: `${s.label} failed — ${s.tool} reported an error`, kind: "err" });
      if (!failed && prevFailed.current.includes(s.id) && pct < 100) add.push({ t, msg: `${s.label} retry queued`, kind: "info" });
    });
    if (add.length) setLog((l) => [...l.slice(-199), ...add]);
    prevProg.current = { ...progress };
    prevFailed.current = [...failedStages];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress, failedStages, analysing]);

  // ---- editing
  const commit = (next: Bar[]) => {
    setPast((p) => [...p.slice(-49), bars]);
    setFuture([]);
    setBars(next);
    writeJSON(cKey, next);
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [bars, ...f]);
    const prev = past[past.length - 1];
    setBars(prev);
    setPast(past.slice(0, -1));
    writeJSON(cKey, prev);
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, bars]);
    const next = future[0];
    setBars(next);
    setFuture(future.slice(1));
    writeJSON(cKey, next);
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
    if (base !== bars[editing.bar].cells[editing.cell].name) {
      commit(bars.map((b, i) =>
        i !== editing.bar ? b : { ...b, cells: b.cells.map((c, j) => (j === editing.cell ? { ...c, name: base } : c)) },
      ));
    }
    setEditing(null);
  };
  const toggleSplit = (bi: number) => {
    const b = bars[bi];
    const cells = b.cells.length === 1 ? [b.cells[0], { beat: 2, name: b.cells[0].name }] : [b.cells[0]];
    commit(bars.map((x, i) => (i === bi ? { ...x, cells } : x)));
  };

  // ---- audio per beat, scheduled at an absolute AudioContext time so the
  // metronome and demo backing keep running while the window is hidden.
  const onBeatAt = (b: number, t: number) => {
    const L = live.current;
    if (L.metro) engine.click(b % 4 === 0, t);
    // MIDI playback is opt-in: with it off, the playhead, chart and practice tools stay silent.
    if (!L.midiPlayback || !engine.ctx) return;
    const ev = L.events.find((e: any) => e.start <= b && b < e.end);
    if (!ev) return;
    const bd = 60 / (SONG.bpm * (L.speed / 100));
    const name = L.disp(ev.name);
    const pcs = chordTones(name);
    const near = (pc: number, base: number) => base + ((pc - (base % 12) + 12) % 12);
    if (b % 4 === 0 || b % 4 === 2) engine.drum("kick", t);
    if (b % 4 === 1 || b % 4 === 3) engine.drum("snare", t);
    engine.drum("hat", t);
    if (b % 2 === 0) engine.tone(engine.buses.bass, near(chordBass(name), 36), bd * 1.8, "sine", 0.7, 0, t);
    if (b === ev.start || b % 4 === 0)
      pcs.forEach((pc) => engine.tone(engine.buses.keys, near(pc, 55), (ev.end - b) * bd, "triangle", 0.12, 0, t));
    pcs.forEach((pc, i) => engine.tone(engine.buses.guitar, near(pc, 52), bd * 0.8, "sawtooth", 0.035, i * 0.012, t));
  };

  // Lookahead scheduler: rAF stops in hidden tabs, so beats are queued ~1.2 s
  // ahead on the audio clock from both the frame loop and a backup interval.
  const schedRef = useRef({ nextBeat: 0, nextT: 0 });
  const beatSeconds = () => 60 / (SONG.bpm * (live.current.speed / 100));
  const LOOKAHEAD_S = 1.2;

  const pumpScheduler = () => {
    const ctx = engine.ctx;
    if (!ctx || !playingRef.current || countRef.current.active) return;
    const L = live.current;
    let { nextBeat: bi, nextT: t } = schedRef.current;
    const bd = beatSeconds();
    for (let guard = 0; t < ctx.currentTime + LOOKAHEAD_S && guard < 1024; guard++) {
      if (L.loopOn && L.loop && bi >= (L.loop.b + 1) * 4) bi = L.loop.a * 4;
      if (bi >= total) break;
      onBeatAt(bi, t);
      bi += 1;
      t += bd;
    }
    schedRef.current = { nextBeat: bi, nextT: t };
  };

  // Re-anchor the scheduler after seeks, play start and count-in end.
  const resyncScheduler = () => {
    const ctx = engine.ctx;
    if (!ctx) return;
    const p = posRef.current;
    const bi = Math.min(Math.ceil(p - 1e-6), total);
    schedRef.current = { nextBeat: bi, nextT: ctx.currentTime + Math.max(0, bi - p) * beatSeconds() };
  };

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
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    // Position is integrated from the AudioContext clock, so playback keeps
    // accurate time even when rAF is throttled or the window is hidden.
    let last = engine.ctx?.currentTime ?? performance.now() / 1000;
    const iv = window.setInterval(pumpScheduler, 300);
    const frame = (ts: number) => {
      const L = live.current;
      const now = engine.ctx?.currentTime ?? ts / 1000;
      const dt = Math.min(30, Math.max(0, now - last));
      last = now;
      const bd = 60 / (SONG.bpm * (L.speed / 100));
      raf = requestAnimationFrame(frame);
      pumpScheduler();

      const c = countRef.current;
      if (c.active) {
        c.acc += dt;
        if (c.acc >= bd) {
          c.acc -= bd;
          if (c.n < 4) {
            engine.click(c.n === 0);
            c.n++;
            setCountIn(c.n);
          } else {
            c.active = false;
            setCountIn(0);
            resyncScheduler();
          }
        }
        return;
      }

      let p = posRef.current + dt / bd;

      if (L.loopOn && L.loop) {
        const start = L.loop.a * 4, end = (L.loop.b + 1) * 4, len = end - start;
        if (p >= end) {
          p = start + ((p - end) % len);
          setRepeats((r) => r + 1);
          if (L.ramp.on) setSpeed((s) => Math.min(L.ramp.max, s + L.ramp.step));
        }
      }

      if (p >= total) {
        p = 0;
        setPlaying(false);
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
        setPos(p);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const seek = useCallback((bar: number) => {
    posRef.current = bar * 4;
    anchor.current = bar;
    shownBeat.current = bar * 4;
    paint(bar * 4);
    setPos(bar * 4);
    if (playingRef.current) resyncScheduler();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Beat-precise seek for the timeline (bar granularity is kept for the chart).
  const seekBeat = useCallback((beat: number) => {
    const b = clamp(Math.floor(beat), 0, total - 0.01);
    posRef.current = b;
    anchor.current = Math.floor(b / 4);
    shownBeat.current = b;
    paint(b);
    setPos(b);
    if (playingRef.current) resyncScheduler();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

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
    if (hi - lo < 1) { seekBeat((lo + 1) * 4); return; }
    setLoop({ a: lo, b: hi }); setLoopOn(true); seekBeat(lo * 4);
  };

  const togglePlay = useCallback(() => {
    engine.init();
    live.current.syncGains?.();
    if (playingRef.current) {
      countRef.current.active = false;
      setCountIn(0);
      setPlaying(false);
      return;
    }
    const L = live.current;
    // Start the accumulator exactly one beat in so the first click is immediate and the next three are one beat apart.
    const bd = 60 / (SONG.bpm * (L.speed / 100));
    countRef.current = { n: 0, acc: bd, active: L.countOn };
    resyncScheduler();
    setPlaying(true);
  }, [engine]);

  // ---- helpers used by commands
  const barNow = () => Math.floor(posRef.current / 4);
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
    const min = which === "side" ? 200 : 220;
    const max = which === "side" ? 480 : 560;
    const move = (ev: PointerEvent) => {
      const d = ev.clientX - x0;
      const w = clamp(w0 + (which === "side" ? d : -d), min, max);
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
        const bar = posRef.current / 4;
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
        setInspectorOpen(prev?.inspectorOpen ?? window.innerWidth >= 1500);
      }
    } },
    { id: "panel.left", label: "Toggle side panel", description: "Show or hide the activity side panel.", group: "Layout", run: () => setLeftTab((t) => (t ? null : "songs")) },
    { id: "panel.dock", label: "Toggle bottom dock", description: "Show or hide the keyboard and mixer dock.", group: "Layout", run: () => setDockOpen((v) => !v) },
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
  const curBar = Math.min(bars.length - 1, Math.floor(pos / 4));
  const curRow = Math.floor(curBar / perRow);
  useEffect(() => {
    if (!playing || !follow) return;
    rowRefs.current[curRow]?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [curRow, perRow, playing, follow]);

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
  const beatInBar = Math.floor(pos % 4);
  const sectionOf = (bi: number) => SONG.sections.find((s) => bi >= s.start && bi < s.start + s.len) ?? SONG.sections[0];
  const lyricsReady = done("lyrics");
  const sectionsReady = done("sections");

  const barClick = (bi: number, e: React.MouseEvent) => {
    if (e.shiftKey) {
      setLoop({ a: Math.min(anchor.current, bi), b: Math.max(anchor.current, bi) });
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
  const effBpm = Math.round((SONG.bpm * speed) / 100);
  const origKeyName = transposeChord(ROOT_PC_NAMES[SONG.keyPc], 0, flats);
  const newKeyName = transposeChord(ROOT_PC_NAMES[SONG.keyPc], semis, flats);
  const keyInfo = semis ? `${origKeyName} major → ${newKeyName} major` : `${newKeyName} major`;
  const changeProcMode = (m: "gpu" | "light") => {
    if (m === procMode) return;
    setProcMode(m);
    saveSettings({ ...loadSettings(), mode: m });
    reanalyse();
  };
  const changeQuality = (q: "fast" | "best") => {
    if (q === quality) return;
    setQuality(q);
    saveSettings({ ...loadSettings(), quality: q });
    reanalyse();
  };

  const leftTabs: { id: LeftTab; label: string; icon: IconName }[] = [
    { id: "songs", label: "Songs", icon: "library" },
    { id: "loops", label: "Loops", icon: "loop" },
    { id: "sections", label: "Sections", icon: "target" },
    { id: "mixer", label: "Mixer", icon: "sliders" },
    { id: "analysis", label: "Analysis", icon: "pulse" },
    { id: "controls", label: "Controls", icon: "command" },
  ];

  if (!available) {
    return (
      <div className="wb unavail-wb">
        <header className="titlebar">
          <button type="button" className="tb-back" onClick={onBack}><Icon name="back" size={15} /><span>{backLabel}</span></button>
          <span className="tb-divider" />
          <div className="tb-song">
            <span className="tb-mark"><Icon name="waveform" size={15} /></span>
            <strong>{title}</strong>
            <span className="tb-artist">{artist}</span>
          </div>
          <div className="tb-pills">
            <span className="pill-tag"><i className="dot blue" />{track.key}</span>
            {track.bpm > 0 && <span className="pill-tag">{track.bpm} bpm</span>}
            <span className="pill-tag">4/4</span>
          </div>
        </header>
        <main className="stage-c unavail-stage">
          <section className="unavail" aria-label="Chart unavailable">
            <span className="unavail-icon"><Icon name="music" size={22} /></span>
            <h2>{title}</h2>
            <p>This library entry is a placeholder. Only <b>Harbour Lights</b> ships with the bundled chord chart, lyrics and demo synth, so there is no accurate chart to show for this song yet.</p>
            <p className="unavail-sub">{track.key}{track.bpm > 0 ? ` · ${track.bpm} bpm` : " · tempo pending"} · {track.artist}</p>
            <button type="button" className="btn btn-primary" onClick={onBack}><Icon name="back" size={14} />Back to {backLabel}</button>
          </section>
        </main>
        <footer className="statusbar">
          <span className="sb state"><i />No chart</span>
          <span className="sb">{track.key}</span>
          <span className="sb grow" />
          <span className="sb hide-sm">Demo chart unavailable for this track</span>
        </footer>
      </div>
    );
  }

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
        {ui.showTitlePills && (
        <div className="tb-pills">
          <span className="pill-tag"><i className="dot blue" />{newKeyName} major{semis ? ` · was ${origKeyName}` : ""}</span>
          <span className="pill-tag">{SONG.bpm} bpm</span>
          <span className="pill-tag">4/4</span>
          <span className="pill-tag">{bars.length} bars</span>
        </div>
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
          if (tight && inspectorOpen) setInspectorOpen(false);
        }} />
      )}

      {/* ---------- side panel ---------- */}
      {leftTab && (
        <SidePanel key={leftTab}
          tab={leftTab} title={title} artist={artist} named={named} loop={loop} loopOn={loopOn} loopName={loopName} setLoopName={setLoopName}
          saveLoop={saveLoop} loadLoop={loadLoop} deleteLoop={deleteLoop} setSectionLoop={setSectionLoop} sectionsReady={sectionsReady}
          stemsReady={stemsReady} stemsPct={progress.stems ?? 0} stems={stems} onStem={(id, patch) => setStems((x) => ({ ...x, [id]: { ...x[id], ...patch } }))} gainOf={gainOf}
          onResizeStart={startResize("side")}
          editMode={editMode} onHidePanel={() => setLeftTab(null)}
          procMode={procMode} quality={quality} onProcMode={changeProcMode} onQuality={changeQuality}
          reanalyse={reanalyse} progress={progress} analysing={analysing} failed={failedStages}
          onRetryStage={retryStage} onSimulateFail={simulateFail}
          commands={commands} binds={binds} midiBinds={midiBinds} listening={listening} setListening={startListening} resetBinds={resetBinds}
          openLinker={() => { setListening(null); setLinkerOpen(true); }} exportLinks={exportLinks} />
      )}

      {/* ---------- stage ---------- */}
      <main className="stage-c">
        <div className="transport-wrap">
          <div className="transport">
            <div className="tp-main">
              <button type="button" className="play-btn" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} aria-pressed={playing} data-command="transport.play" title={`Play / pause · ${keyOf("transport.play")}`}>
                <Icon name={playing ? "pause" : "play"} size={18} />
              </button>
              <button type="button" className="icon-btn tp-restart" onClick={() => run("transport.restart")} title={`Restart · ${keyOf("transport.restart")}`} aria-label="Restart" data-command="transport.restart"><Icon name="restart" size={16} /></button>
              <div className="tp-stats">
                <div className="tp-stat"><span>{countIn ? "Count-in" : "Bar"}</span><b>{countIn ? countIn : curBar + 1}<small>/{countIn ? 4 : bars.length}</small></b></div>
                <div className="tp-stat"><span>Beat</span><div className="beat-dots">{[0, 1, 2, 3].map((b) => <i key={b} className={b === (countIn ? countIn - 1 : beatInBar) ? "on" : ""} />)}</div></div>
                <div className="tp-stat tp-time"><span>Time</span><b><u ref={(el) => { timeRef.current = el; if (el) el.textContent = fmt((posRef.current * 60) / SONG.bpm); }}>{fmt(0)}</u><small>/ {fmt((total * 60) / SONG.bpm)}</small></b></div>
              </div>
            </div>

            <div className="now-card">
              <div className="now-card-main">
                <div className="now-top"><span>Now playing</span>{capo > 0 && <em>capo {capo} · shape {transposeChord(curName, -capo, false)}</em>}</div>
                <div className="now-bottom">
                  <strong key={curName} className="chord now-chord"><ChordLabel name={curName} /></strong>
                  <div className="now-tones">{curTones.map((pc) => <i key={pc}>{ROOT_PC_NAMES[pc]}</i>)}</div>
                </div>
                <div className="now-meta">{keyInfo} · {SONG.bpm} bpm{speed !== 100 ? ` · ${effBpm} eff` : ""}</div>
              </div>
              {ui.showNowPlayingDiagram && instrument !== "chords" && (
                <InstrumentDiagram name={diagramName} instrument={instrument} className="now-cd" active />
              )}
            </div>

            <div className="tp-tools">
              <button type="button" className={`chip-toggle ${loopOn ? "on" : ""}`} onClick={() => run("loop.toggle")} disabled={!loop} title={`Loop · ${keyOf("loop.toggle")}`} data-command="loop.toggle"><Icon name="loop" size={13} /><span>Loop</span></button>
              <button type="button" className={`chip-toggle ${metro ? "on" : ""}`} onClick={() => run("click.toggle")} title={`Metronome · ${keyOf("click.toggle")}`} data-command="click.toggle"><Icon name="pulse" size={13} /><span>Metronome</span></button>
              <button type="button" className={`chip-toggle ${countOn ? "on" : ""}`} onClick={() => run("countin.toggle")} title={`Count-in · ${keyOf("countin.toggle")}`} data-command="countin.toggle"><Icon name="clock" size={13} /><span>Count-in</span></button>
              <button type="button" className={`chip-toggle ${midiPlayback ? "on" : ""}`} onClick={() => run("playback.midi")} aria-pressed={midiPlayback} title={`Demo backing ${midiPlayback ? "on" : "off"} · built-in synth${keyOf("playback.midi") ? ` · ${keyOf("playback.midi")}` : ""}`} data-command="playback.midi"><Icon name="music" size={13} /><span>Demo backing</span></button>
              <div className="speed-stepper" title={`Practice speed · ${effBpm} bpm effective`}>
                <button type="button" onClick={() => run("speed.down")} aria-label="Slower by 5%"><Icon name="minus" size={13} /></button>
                <button type="button" className="speed-val" onClick={() => run("speed.reset")} title="Reset speed to 100%"><b>{speed}%</b><small>{effBpm} bpm</small></button>
                <button type="button" onClick={() => run("speed.up")} aria-label="Faster by 5%"><Icon name="plus" size={13} /></button>
              </div>
            </div>

          </div>
        </div>

        {ui.showTimeline && (
        <SeekBar
          bars={bars.length} total={total} pos={pos} bpm={SONG.bpm}
          loop={loop} loopOn={loopOn} named={named}
          sections={SONG.sections} sectionsReady={sectionsReady}
          chordMarks={chordMarks} follow={follow}
          onSeekBeat={seekBeat} onLoopDrag={loopDrag} onLoopCreate={loopCreate}
          onLoadLoop={loadLoop} onSectionLoop={setSectionLoop} />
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
          <button type="button" className={`ct-split ${split ? "on" : ""}`} onClick={() => setL((l) => ({ split: !l.split }))}
            aria-pressed={split} title="Split the centre into two panes">
            <Icon name="copy" size={13} /><span>Split</span>
          </button>
        </div>

        <div className={`centre-body ${split ? "split" : ""}`}>
          <section className="pane" aria-label={centreTab === "chords" ? "Chord chart" : centreTab === "roll" ? "Piano roll" : "Lyrics"}>
            {centreTab === "chords" && (
            <div className="chart">
          {Array.from({ length: Math.ceil(bars.length / perRow) }, (_, r) => (
            <div key={r} className="chart-row" style={{ ["--per" as any]: perRow }} ref={(el) => { rowRefs.current[r] = el; }}>
              {bars.slice(r * perRow, r * perRow + perRow).map((bar, k) => {
                const bi = r * perRow + k;
                const sc = sectionOf(bi);
                const inLoop = !!loop && bi >= loop.a && bi <= loop.b;
                const isCur = bi === curBar;
                const singleName = bar.cells.length === 1 && editing?.bar !== bi ? disp(bar.cells[0].name) : null;
                const singleShape = singleName && capo > 0 ? transposeChord(singleName, -capo, flats) : singleName;
                return (
                  <div key={bi}
                    className={`bar-card ${isCur ? "cur" : ""} ${inLoop ? (loopOn ? "loop" : "loop-off") : ""} ${loop && bi === loop.a ? "la" : ""} ${loop && bi === loop.b ? "lb" : ""}`}
                    onClick={(e) => barClick(bi, e)}>
                    <div className="bar-top">
                      {ui.showBarNumbers && <span className="bar-no">{String(bi + 1).padStart(2, "0")}</span>}
                      {ui.showSectionTags && sectionsReady && bi === sc.start && <span className="bar-tag"><i style={{ background: SECTION_TONE[sc.name] }} />{sc.name}</span>}
                      <button type="button" className="bar-split" title={bar.cells.length === 1 ? "Split into two chords" : "Merge to one chord"}
                        aria-label={bar.cells.length === 1 ? `Split bar ${bi + 1}` : `Merge bar ${bi + 1}`}
                        onClick={(e) => { e.stopPropagation(); toggleSplit(bi); }}>{bar.cells.length === 1 ? "÷" : "="}</button>
                    </div>
                    <div className="bar-body">
                    <div className="bar-cells">
                      {bar.cells.map((c, ci) => {
                        const isEd = editing?.bar === bi && editing.cell === ci;
                        const name = disp(c.name);
                        return (
                          <div key={ci} className={`cell ${isCur && curEvent.cell === ci ? "hot" : ""}`}
                            onDoubleClick={(e) => { e.stopPropagation(); startEdit(bi, ci); }}>
                            {isEd ? (
                              <input autoFocus className={`chord-input ${editErr ? "bad" : ""}`} value={editVal}
                                aria-label={`Chord for bar ${bi + 1}`}
                                onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                                onChange={(e) => { setEditVal(e.target.value); setEditErr(false); }}
                                onBlur={finishEdit}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); finishEdit(); }
                                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(null); }
                                }} />
                            ) : (
                              <>
                                <span className="chord"><ChordLabel name={name} /></span>
                                {capo > 0 && <span className="shape">shape {transposeChord(name, -capo, false)}</span>}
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
                        instrument={instrument} className="bar-cd" active={isCur} />
                    )}
                    </div>
                    {ui.showBeatDots && <div className="bar-beats">{[0, 1, 2, 3].map((b) => <i key={b} className={isCur && !countIn && b === beatInBar ? "on" : ""} />)}</div>}
                    {lyricsReady && showLyrics && <div className="bar-lyric">{bar.lyric ?? "\u00A0"}</div>}
                    {isCur && <div className="bar-head" ref={(el) => { headRef.current = el; if (el) el.style.transform = `translate3d(${(posRef.current % 4) * 25}cqw,0,0)`; }} />}
                  </div>
                );
              })}
            </div>
          ))}
          <div className="chart-foot">
            <button type="button" className="btn btn-sm chart-chart-btn" onClick={() => run("chord.chart")} title={`Guitar chord chart${keyOf("chord.chart") ? ` · ${keyOf("chord.chart")}` : ""}`} data-command="chord.chart">
              <Icon name="guitar" size={14} /><span>Chord chart</span>{keyOf("chord.chart") && <kbd>{keyOf("chord.chart")}</kbd>}
            </button>
          </div>
        </div>
            )}
            {centreTab === "roll" && (
              <PianoRoll events={events} disp={disp} pos={pos} total={total} bpm={SONG.bpm}
                onSeekBeat={seekBeat} follow={follow} />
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
                  <PianoRoll events={events} disp={disp} pos={pos} total={total} bpm={SONG.bpm}
                    onSeekBeat={seekBeat} follow={follow} />
                ) : (
                  <LyricsPane bars={bars} curBar={curBar} lyricsReady={lyricsReady} onSeekBar={seek} />
                )}
              </section>
            </>
          )}
        </div>

        {/* ---------- dock ---------- */}
        {dockOpen && (
          <Dock tab={dockTab} onTab={setDockTab} stemsReady={stemsReady} stemsPct={progress.stems ?? 0}
            midiStatus={midiStatus} onConnectMidi={() => { void connectMidi(); }}
            curTones={curTones} curRoot={curRoot} onNote={noteOn}
            stems={stems} onStem={(id, patch) => setStems((x) => ({ ...x, [id]: { ...x[id], ...patch } }))} gainOf={gainOf}
            log={log}
            onClose={() => run("panel.dock")} />
        )}
      </main>

      {/* ---------- inspector ---------- */}
      {inspectorOpen && (
        <Inspector semis={semis} capo={capo} simple={simple} speed={speed} loop={loop} loopOn={loopOn} ramp={ramp} repeats={repeats}
          metro={metro} countOn={countOn} follow={follow} showLyrics={showLyrics} perRow={perRow} curBar={curBar} effBpm={effBpm}
          keyInfo={keyInfo} closedSecs={closedSecs} toggleSec={toggleSec} run={run} setSimple={setSimple} setSpeed={setSpeed}
          setLoopOn={setLoopOn} shiftLoop={shiftLoop} setRepeats={setRepeats} setRamp={setRamp} setMetro={setMetro}
          setCountOn={setCountPref} setPerRow={setPerRow} setFollow={setFollow} setShowLyrics={setShowLyrics}
          ui={ui} onUiChange={setUi} onOpenCustomize={() => setCustomOpen(true)}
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
        <span className="sb">Bar {curBar + 1}.{beatInBar + 1}</span>
        <span className="sb hide-sm">{semis ? `${origKeyName} → ${newKeyName}` : newKeyName}</span>
        <span className="sb">{effBpm} bpm · {speed}%</span>
        <span className="sb hide-sm">{loop ? `${loopOn ? "Loop" : "Loop off"} ${loop.a + 1}–${loop.b + 1}` : "No loop"}</span>
        <span className="sb grow" />
        <span className="sb hide-md">{analysing ? `${STAGES.find((s) => s.id === analysing)!.label} ${Math.floor(progress[analysing] ?? 0)}%` : failedStages.length ? `${failedStages.length} stage${failedStages.length > 1 ? "s" : ""} failed` : "Analysis complete"}</span>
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
          onStrum={(f) => engine.strum(f)}
          onJumpToBar={(b) => { setSheetOpen(false); seek(b); }}
          onClose={() => setSheetOpen(false)} />
      )}
      {customOpen && (
        <CustomizeSheet value={ui} onChange={setUi} onClose={() => setCustomOpen(false)} />
      )}
    </div>
  );
}
