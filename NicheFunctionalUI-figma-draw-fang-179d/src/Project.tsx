import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadSettings } from "./settings";
import { Engine, StemId } from "./audio";
import { PLAYLIST, SECTION_TONE, SONG, Bar } from "./song";
import {
  chordBass, chordRoot, chordTones, isValidChord, midiName, prefersFlats, simplifyChord, transposeChord,
} from "./theory";

type MidiMode = "off" | "wait" | "score";
type Result = "hit" | "late" | "missed";
type NamedLoop = { id: number; name: string; a: number; b: number };

const STEMS: { id: StemId; label: string; note?: string }[] = [
  { id: "drums", label: "Drums", note: "never transposed" },
  { id: "bass", label: "Bass" },
  { id: "guitar", label: "Guitar", note: "6-stem model" },
  { id: "keys", label: "Piano", note: "weakest stem" },
  { id: "vocals", label: "Vocals", note: "no preview synth" },
];

const STAGES = [
  { id: "beats", label: "Beats & bars", tool: "Beat This!" },
  { id: "key", label: "Key", tool: "Chroma profiles" },
  { id: "chords", label: "Chords", tool: "BTC" },
  { id: "stems", label: "Split stems", tool: "Demucs" },
  { id: "notes", label: "Transcribe notes", tool: "Basic Pitch" },
  { id: "sections", label: "Label sections", tool: "All-In-One" },
  { id: "lyrics", label: "Lyrics", tool: "Whisper small" },
] as const;
const BG_STAGES = ["stems", "notes", "sections", "lyrics"] as const;
const BG_BASE_MS = { stems: 4000, notes: 3000, sections: 2500, lyrics: 3500 };

const LO = 48; // C3
const HI = 83; // B5
const BLACK = new Set([1, 3, 6, 8, 10]);
const ROOT_PC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export type Start = { loop?: { a: number; b: number }; speed?: number };

export default function Project({ title, artist, onBack, start }: { title: string; artist: string; onBack: () => void; start?: Start }) {
  const engine = useRef(new Engine()).current;
  const total = SONG.bars.length * 4;

  // ---- song & edit history
  const [bars, setBars] = useState<Bar[]>(SONG.bars);
  const [past, setPast] = useState<Bar[][]>([]);
  const [future, setFuture] = useState<Bar[][]>([]);
  const [editing, setEditing] = useState<{ bar: number; cell: number } | null>(null);
  const [editVal, setEditVal] = useState("");
  const [editErr, setEditErr] = useState(false);

  // ---- transport
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [countIn, setCountIn] = useState(0);
  const [speed, setSpeed] = useState(start?.speed ?? 100);
  const [semis, setSemis] = useState(0);
  const [capo, setCapo] = useState(0);
  const [simple, setSimple] = useState(false);
  const [metro, setMetro] = useState(false);
  const [countOn, setCountOn] = useState(loadSettings().countIn);

  // ---- loops
  const [loop, setLoop] = useState<{ a: number; b: number } | null>(start?.loop ?? { a: 12, b: 19 });
  const [loopOn, setLoopOn] = useState(!!start?.loop);
  const [ramp, setRamp] = useState({ on: false, step: 5, max: 100 });
  const [repeats, setRepeats] = useState(0);
  const [named, setNamed] = useState<NamedLoop[]>([
    { id: 1, name: "Chorus", a: 12, b: 19 },
    { id: 2, name: "Verse 1 turnaround", a: 10, b: 11 },
  ]);
  const [loopName, setLoopName] = useState("");

  // ---- workbench layout & view
  const [leftTab, setLeftTab] = useState<LeftTab | null>("library");
  const [dockOpen, setDockOpen] = useState(true);
  const [dockTab, setDockTab] = useState<"keys" | "mixer">("keys");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [closedSecs, setClosedSecs] = useState<Record<string, boolean>>({});
  const [perRow, setPerRow] = useState(4);
  const [follow, setFollow] = useState(true);
  const [showLyrics, setShowLyrics] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const [binds, setBinds] = useState<Record<string, string>>(loadBinds);
  const [listening, setListening] = useState<string | null>(null);

  // ---- stems
  const [stems, setStems] = useState<Record<StemId, { vol: number; mute: boolean; solo: boolean }>>({
    drums: { vol: 0.8, mute: false, solo: false },
    bass: { vol: 0.8, mute: false, solo: false },
    guitar: { vol: 0.8, mute: false, solo: false },
    keys: { vol: 0.8, mute: false, solo: false },
    vocals: { vol: 0.8, mute: false, solo: false },
  });

  // ---- analysis (simulated progress; the real pipeline is a separate process)
  const [procMode, setProcMode] = useState<"gpu" | "light">(loadSettings().mode);
  const [quality, setQuality] = useState<"fast" | "best">(loadSettings().quality);
  const [progress, setProgress] = useState<Record<string, number>>({ stems: 0, notes: 0, sections: 0, lyrics: 0 });

  // ---- MIDI practice
  const [midiMode, setMidiMode] = useState<MidiMode>("off");
  const [results, setResults] = useState<Record<number, Result>>({});
  const [wrong, setWrong] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [flash, setFlash] = useState<Record<number, boolean>>({});
  const [midiStatus, setMidiStatus] = useState("No keyboard connected. Click the keys on screen.");

  // ---- derived
  const events = useMemo(() => {
    const list: { start: number; end: number; name: string; bar: number; cell: number }[] = [];
    bars.forEach((b, bi) =>
      b.cells.forEach((c, ci) => list.push({ start: bi * 4 + c.beat, end: 0, name: c.name, bar: bi, cell: ci })),
    );
    list.forEach((e, i) => (e.end = i + 1 < list.length ? list[i + 1].start : total));
    return list;
  }, [bars, total]);

  const keyPc = (SONG.keyPc + semis + 120) % 12;
  const flats = prefersFlats(keyPc);
  const disp = useCallback(
    (name: string) => transposeChord(simple ? simplifyChord(name) : name, semis, flats),
    [simple, semis, flats],
  );
  const stemsReady = progress.stems >= 100;
  const done = (s: string) => progress[s] >= 100;
  const anySolo = Object.values(stems).some((s) => s.solo);
  const gainOf = (id: StemId) => {
    const s = stems[id];
    return !s.mute && (!anySolo || s.solo) ? s.vol : 0;
  };

  // ---- live mirror for the animation loop
  const live = useRef({} as any);
  live.current = { events, speed, loop, loopOn, ramp, metro, countOn, midiMode, semis, simple, flats, disp };
  const posRef = useRef(0);
  const lastBeat = useRef(-1);
  const evtRef = useRef({ idx: -1, ok: false });
  const waitRef = useRef({ on: false, since: 0 });
  const recent = useRef<{ pc: number; t: number }[]>([]);
  const countRef = useRef({ n: 0, acc: 0, active: false });
  const anchor = useRef(0);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  // Per-frame visuals are written straight to the DOM (transform only) so React never re-renders at 60fps.
  const shownBeat = useRef(0);
  const headRef = useRef<HTMLDivElement | null>(null);
  const progRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef<HTMLElement | null>(null);
  const paint = (p: number) => {
    if (headRef.current) headRef.current.style.transform = `translate3d(${(p % 4) * 25}cqw,0,0)`;
    if (progRef.current) progRef.current.style.transform = `translate3d(${(p / total) * 100}cqw,0,0)`;
    if (timeRef.current) timeRef.current.textContent = fmt((p * 60) / SONG.bpm);
  };
  const cmdRef = useRef<Cmd[]>([]);
  const bindsRef = useRef(binds);
  bindsRef.current = binds;
  const listenRef = useRef<string | null>(null);
  listenRef.current = listening;

  // push stem gains to the engine
  useEffect(() => {
    (Object.keys(stems) as StemId[]).forEach((id) => engine.setStem(id, gainOf(id)));
  });

  // ---- analysis simulation
  const reanalyse = () => setProgress({ stems: 0, notes: 0, sections: 0, lyrics: 0 });
  useEffect(() => {
    const t = setInterval(() => {
      setProgress((p) => {
        const cur = BG_STAGES.find((s) => p[s] < 100);
        if (!cur) return p;
        const mul = (procMode === "light" ? 2.2 : 1) * (quality === "best" ? 1.8 : 1);
        return { ...p, [cur]: Math.min(100, p[cur] + 100 / ((BG_BASE_MS[cur] * mul) / TICK)) };
      });
    }, TICK);
    return () => clearInterval(t);
  }, [procMode, quality]);

  // ---- editing
  const commit = (next: Bar[]) => {
    setPast((p) => [...p.slice(-49), bars]);
    setFuture([]);
    setBars(next);
  };
  const undo = useCallback(() => {
    setPast((p) => {
      if (!p.length) return p;
      setFuture((f) => [bars, ...f]);
      setBars(p[p.length - 1]);
      return p.slice(0, -1);
    });
  }, [bars]);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      setPast((p) => [...p, bars]);
      setBars(f[0]);
      return f.slice(1);
    });
  }, [bars]);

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
      commit(
        bars.map((b, i) =>
          i !== editing.bar ? b : { ...b, cells: b.cells.map((c, j) => (j === editing.cell ? { ...c, name: base } : c)) },
        ),
      );
    }
    setEditing(null);
  };
  /** Split a bar into two chords on beats 1 and 3, or merge back. */
  const toggleSplit = (bi: number) => {
    const b = bars[bi];
    const cells = b.cells.length === 1 ? [b.cells[0], { beat: 2, name: b.cells[0].name }] : [b.cells[0]];
    commit(bars.map((x, i) => (i === bi ? { ...x, cells } : x)));
  };

  // ---- audio per beat
  const onBeat = (b: number) => {
    const L = live.current;
    if (L.metro) engine.click(b % 4 === 0);
    const ev = L.events.find((e: any) => e.start <= b && b < e.end);
    if (!ev || !engine.ctx) return;
    const bd = 60 / (SONG.bpm * (L.speed / 100));
    const name = L.disp(ev.name);
    const pcs = chordTones(name);
    const near = (pc: number, base: number) => base + ((pc - (base % 12) + 12) % 12);
    if (b % 4 === 0 || b % 4 === 2) engine.drum("kick");
    if (b % 4 === 1 || b % 4 === 3) engine.drum("snare");
    engine.drum("hat");
    if (b % 2 === 0) engine.tone(engine.buses.bass, near(chordBass(name), 36), bd * 1.8, "sine", 0.7);
    if (b === ev.start || b % 4 === 0)
      pcs.forEach((pc) => engine.tone(engine.buses.keys, near(pc, 55), (ev.end - b) * bd, "triangle", 0.12));
    pcs.forEach((pc, i) => engine.tone(engine.buses.guitar, near(pc, 52), bd * 0.8, "sawtooth", 0.035, i * 0.012));
  };

  // ---- MIDI input
  const noteOn = useCallback(
    (m: number) => {
      engine.piano(m);
      const L = live.current;
      recent.current = [...recent.current.filter((r) => performance.now() - r.t < 1500), { pc: m % 12, t: performance.now() }];
      const idx = evtRef.current.idx;
      const active = L.midiMode !== "off" && idx >= 0 && (waitRef.current.on || playingRef.current);
      let ok = true;
      if (active) {
        ok = chordTones(L.disp(L.events[idx].name)).includes(m % 12);
        if (!ok) setWrong((w) => w + 1);
      }
      setFlash((f) => ({ ...f, [m]: ok }));
      setTimeout(() => setFlash((f) => { const { [m]: _, ...rest } = f; return rest; }), 450);
    },
    [engine],
  );
  const playingRef = useRef(false);
  playingRef.current = playing;

  const connectMidi = async () => {
    if (!("requestMIDIAccess" in navigator)) return setMidiStatus("Web MIDI is not available here. Click the keys on screen.");
    try {
      const access = await (navigator as any).requestMIDIAccess();
      const inputs = [...access.inputs.values()] as any[];
      inputs.forEach((i) => {
        i.onmidimessage = (e: any) => {
          const [s, n, v] = e.data;
          if ((s & 0xf0) === 0x90 && v > 0 && n >= LO && n <= HI) noteOn(n);
        };
      });
      setMidiStatus(inputs.length ? `Listening: ${inputs.map((i) => i.name).join(", ")}` : "No MIDI input found. Plug one in and retry.");
    } catch {
      setMidiStatus("MIDI access was denied. Click the keys on screen.");
    }
  };

  useEffect(() => {
    if (loadSettings().midiAuto) connectMidi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- animation loop
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const satisfied = (name: string) => {
      const now = performance.now();
      const got = new Set(recent.current.filter((r) => now - r.t < 1500).map((r) => r.pc));
      return chordTones(name).every((pc) => got.has(pc));
    };
    const frame = (ts: number) => {
      const L = live.current;
      const dt = Math.min(0.1, (ts - last) / 1000);
      last = ts;
      const bd = 60 / (SONG.bpm * (L.speed / 100));
      raf = requestAnimationFrame(frame);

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
            lastBeat.current = Math.floor(posRef.current) - 1;
          }
        }
        return;
      }

      let p = posRef.current;
      if (!waitRef.current.on) p += dt / bd;

      if (p >= total) {
        p = 0;
        setPlaying(false);
        posRef.current = 0;
        shownBeat.current = 0;
        paint(0);
        setPos(0);
        return;
      }
      if (L.loopOn && L.loop && p >= (L.loop.b + 1) * 4) {
        p = L.loop.a * 4;
        lastBeat.current = Math.floor(p) - 1;
        evtRef.current = { idx: -1, ok: false };
        setRepeats((r) => r + 1);
        if (L.ramp.on) setSpeed((s) => Math.min(L.ramp.max, s + L.ramp.step));
      }

      const idx = L.events.findIndex((e: any) => e.start <= p && p < e.end);
      if (idx !== evtRef.current.idx) {
        const prev = evtRef.current;
        if (L.midiMode === "score" && prev.idx >= 0 && !prev.ok) setResults((r) => ({ ...r, [prev.idx]: "missed" }));
        evtRef.current = { idx, ok: false };
        if (L.midiMode === "wait" && idx >= 0) {
          p = L.events[idx].start;
          waitRef.current = { on: true, since: ts };
          setWaiting(true);
        }
      }
      const cur = evtRef.current;
      if (L.midiMode !== "off" && idx >= 0 && !cur.ok && satisfied(L.disp(L.events[idx].name))) {
        cur.ok = true;
        const late = waitRef.current.on ? ts - waitRef.current.since > 2500 : p - L.events[idx].start > 1.5;
        setResults((r) => ({ ...r, [idx]: late ? "late" : "hit" }));
        if (waitRef.current.on) {
          waitRef.current.on = false;
          setWaiting(false);
        }
      }

      const bi = Math.floor(p);
      if (bi !== lastBeat.current) {
        lastBeat.current = bi;
        onBeat(bi);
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
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const seek = useCallback((bar: number) => {
    posRef.current = bar * 4;
    lastBeat.current = bar * 4 - 1;
    evtRef.current = { idx: -1, ok: false };
    waitRef.current.on = false;
    setWaiting(false);
    shownBeat.current = bar * 4;
    paint(bar * 4);
    setPos(bar * 4);
  }, []);

  const togglePlay = useCallback(() => {
    engine.init();
    if (playingRef.current) {
      countRef.current.active = false;
      waitRef.current.on = false;
      setWaiting(false);
      setCountIn(0);
      setPlaying(false);
      return;
    }
    const L = live.current;
    lastBeat.current = Math.floor(posRef.current) - 1;
    evtRef.current = { idx: -1, ok: false };
    countRef.current = { n: 0, acc: 1e9, active: L.countOn };
    setPlaying(true);
  }, [engine]);

  // ---- command registry: every action is a command with a stable id, so keys (and later MIDI or other inputs) can link to it
  const barNow = () => Math.floor(posRef.current / 4);
  const commands: Cmd[] = [
    { id: "transport.play", label: "Play / pause", group: "Transport", run: togglePlay },
    { id: "transport.restart", label: "Restart from loop start or beginning", group: "Transport", run: () => seek(live.current.loopOn && live.current.loop ? live.current.loop.a : 0) },
    { id: "transport.nextBar", label: "Next bar", group: "Transport", run: () => seek(Math.min(bars.length - 1, barNow() + 1)) },
    { id: "transport.prevBar", label: "Previous bar", group: "Transport", run: () => seek(Math.max(0, barNow() - 1)) },
    { id: "key.up", label: "Transpose up a semitone", group: "Pitch", run: () => setSemis((v) => clamp(v + 1, -11, 11)) },
    { id: "key.down", label: "Transpose down a semitone", group: "Pitch", run: () => setSemis((v) => clamp(v - 1, -11, 11)) },
    { id: "key.reset", label: "Reset transposition", group: "Pitch", run: () => setSemis(0) },
    { id: "capo.up", label: "Capo up", group: "Pitch", run: () => setCapo((v) => clamp(v + 1, 0, 9)) },
    { id: "capo.down", label: "Capo down", group: "Pitch", run: () => setCapo((v) => clamp(v - 1, 0, 9)) },
    { id: "chords.simplify", label: "Toggle simplified chords", group: "Pitch", run: () => setSimple((v) => !v) },
    { id: "speed.down", label: "Slower by 5%", group: "Tempo", run: () => setSpeed((v) => clamp(v - 5, 40, 150)) },
    { id: "speed.up", label: "Faster by 5%", group: "Tempo", run: () => setSpeed((v) => clamp(v + 5, 40, 150)) },
    { id: "speed.reset", label: "Reset speed to 100%", group: "Tempo", run: () => setSpeed(100) },
    { id: "loop.toggle", label: "Toggle loop", group: "Loop", run: () => setLoopOn((v) => !v) },
    { id: "loop.setA", label: "Set loop start to current bar", group: "Loop", run: () => setLoop((l) => ({ a: barNow(), b: Math.max(barNow(), l?.b ?? barNow()) })) },
    { id: "loop.setB", label: "Set loop end to current bar", group: "Loop", run: () => setLoop((l) => ({ a: Math.min(barNow(), l?.a ?? barNow()), b: barNow() })) },
    { id: "loop.clear", label: "Clear loop", group: "Loop", run: () => { setLoop(null); setLoopOn(false); } },
    { id: "click.toggle", label: "Toggle metronome", group: "Click", run: () => setMetro((v) => !v) },
    { id: "countin.toggle", label: "Toggle count-in", group: "Click", run: () => setCountOn((v) => !v) },
    { id: "practice.free", label: "Practice mode: free play", group: "Practice", run: () => { setMidiMode("off"); resetPractice(); } },
    { id: "practice.wait", label: "Practice mode: wait", group: "Practice", run: () => { setMidiMode("wait"); resetPractice(); } },
    { id: "practice.score", label: "Practice mode: score", group: "Practice", run: () => { setMidiMode("score"); resetPractice(); } },
    { id: "edit.undo", label: "Undo", group: "Edit", run: undo },
    { id: "edit.redo", label: "Redo", group: "Edit", run: redo },
    { id: "view.follow", label: "Toggle follow playhead", group: "View", run: () => setFollow((v) => !v) },
    { id: "view.lyrics", label: "Toggle lyrics", group: "View", run: () => setShowLyrics((v) => !v) },
    { id: "view.density", label: "Cycle bars per row", group: "View", run: () => setPerRow((v) => (v === 2 ? 4 : v === 4 ? 8 : 2)) },
    { id: "panel.left", label: "Toggle side panel", group: "Layout", run: () => setLeftTab((t) => (t ? null : "library")) },
    { id: "panel.dock", label: "Toggle bottom dock", group: "Layout", run: () => setDockOpen((v) => !v) },
    { id: "panel.inspector", label: "Toggle inspector", group: "Layout", run: () => setInspectorOpen((v) => !v) },
    { id: "palette.open", label: "Command palette", group: "Layout", run: () => { setQuery(""); setSel(0); setPaletteOpen((v) => !v); } },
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
  const resetBinds = () => { setBinds({ ...DEFAULT_BINDS }); saveBinds({ ...DEFAULT_BINDS }); };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const combo = comboOf(e);
      if (listenRef.current) {
        e.preventDefault();
        if (e.key === "Escape") return setListening(null);
        if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
        return rebind(listenRef.current, combo);
      }
      const typing = t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA";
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
    if (playing && follow) rowRefs.current[curRow]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [curRow, playing, follow]);

  // ---- helpers for rendering
  const curEvent = events.find((e) => e.start <= pos && pos < e.end) ?? events[0];
  const curName = disp(curEvent.name);
  const curTones = chordTones(curName);
  const curRoot = chordRoot(curName);
  const beatInBar = Math.floor(pos % 4);
  const sectionOf = (bi: number) => SONG.sections.find((s) => bi >= s.start && bi < s.start + s.len)!;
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
  const setSectionLoop = (s: { start: number; len: number }) => {
    setLoop({ a: s.start, b: s.start + s.len - 1 });
    setLoopOn(true);
    seek(s.start);
  };
  const saveLoop = () => {
    if (!loop) return;
    const name = loopName.trim() || `${sectionOf(loop.a).name} ${loop.a + 1}-${loop.b + 1}`;
    setNamed((n) => [...n, { id: Date.now(), name, a: loop.a, b: loop.b }]);
    setLoopName("");
  };
  const shiftLoop = (end: "a" | "b", d: number) =>
    setLoop((l) => {
      if (!l) return l;
      const n = { ...l, [end]: clamp(l[end] + d, 0, bars.length - 1) };
      if (n.a > n.b) n[end === "a" ? "b" : "a"] = n[end];
      return n;
    });

  const counts = Object.values(results).reduce(
    (a, r) => ({ ...a, [r]: a[r] + 1 }),
    { hit: 0, late: 0, missed: 0 } as Record<Result, number>,
  );
  const resetPractice = () => { setResults({}); setWrong(0); };

  // ---- keyboard geometry
  const keys: number[] = [];
  for (let m = LO; m <= HI; m++) keys.push(m);
  const whites = keys.filter((m) => !BLACK.has(m % 12));

  const keyOf = (id: string) => prettyCombo(binds[id] ?? "");
  const run = (id: string) => commands.find((c) => c.id === id)?.run();
  const filtered = commands.filter((c) => `${c.label} ${c.id} ${c.group}`.toLowerCase().includes(query.toLowerCase()));
  const selIdx = Math.min(sel, Math.max(0, filtered.length - 1));
  const toggleSec = (id: string) => setClosedSecs((c) => ({ ...c, [id]: !c[id] }));
  const sec = (id: string, title: string, aside: React.ReactNode, body: React.ReactNode) => (
    <section className={`sec ${closedSecs[id] ? "closed" : ""}`}>
      <button className="sec-h" onClick={() => toggleSec(id)} aria-expanded={!closedSecs[id]}>
        <Ic d={ICONS.chevron} size={12} /><span>{title}</span><em>{aside}</em>
      </button>
      <div className="sec-b"><div className="sec-in">{body}</div></div>
    </section>
  );
  const modeName = midiMode === "off" ? "Free play" : midiMode === "wait" ? "Wait mode" : "Score mode";
  const analysing = BG_STAGES.find((s) => progress[s] < 100);
  const effBpm = Math.round((SONG.bpm * speed) / 100);

  const leftTabs: { id: LeftTab; label: string; icon: string }[] = [
    { id: "library", label: "Songs", icon: ICONS.library },
    { id: "loops", label: "Loops", icon: ICONS.loop },
    { id: "analysis", label: "Analysis", icon: ICONS.pulse },
    { id: "controls", label: "Controls", icon: ICONS.sliders },
  ];
  const groups = Array.from(new Set(commands.map((c) => c.group)));

  return (
    <div className={`wb ${leftTab ? "" : "no-left"} ${inspectorOpen ? "" : "no-right"} ${dockOpen ? "" : "no-dock"}`}>
      {/* ---------- title bar ---------- */}
      <header className="titlebar">
        <button className="ghost back" onClick={() => { if (playingRef.current) togglePlay(); onBack(); }}><Ic d={ICONS.back} size={14} />Library</button>
        <div className="crumbs">
          <strong>{title}</strong>
          <span className="chip">{artist}</span>
          <span className="chip">{ROOT_PC_NAMES[SONG.keyPc]} major</span>
          <span className="chip">{SONG.bpm} bpm</span>
          <span className="chip">4/4</span>
          <span className="chip">{bars.length} bars</span>
        </div>
        <button className="palette-btn" onClick={() => run("palette.open")}>
          <Ic d={ICONS.search} size={14} /><span>Search commands</span><kbd>{keyOf("palette.open")}</kbd>
        </button>
        <div className="tb-actions">
          <button className="icon" onClick={undo} disabled={!past.length} title={`Undo ${keyOf("edit.undo")}`} aria-label="Undo"><Ic d={ICONS.undo} /></button>
          <button className="icon" onClick={redo} disabled={!future.length} title={`Redo ${keyOf("edit.redo")}`} aria-label="Redo"><Ic d={ICONS.redo} /></button>
          <i className="vr" />
          <button className={`icon ${leftTab ? "on" : ""}`} onClick={() => run("panel.left")} title={`Side panel ${keyOf("panel.left")}`} aria-label="Toggle side panel"><Ic d={ICONS.pLeft} /></button>
          <button className={`icon ${dockOpen ? "on" : ""}`} onClick={() => run("panel.dock")} title={`Dock ${keyOf("panel.dock")}`} aria-label="Toggle dock"><Ic d={ICONS.pDock} /></button>
          <button className={`icon ${inspectorOpen ? "on" : ""}`} onClick={() => run("panel.inspector")} title={`Inspector ${keyOf("panel.inspector")}`} aria-label="Toggle inspector"><Ic d={ICONS.pRight} /></button>
        </div>
      </header>

      {/* ---------- activity rail ---------- */}
      <nav className="rail" aria-label="Panels">
        {leftTabs.map((t) => (
          <button key={t.id} className={`rail-b ${leftTab === t.id ? "on" : ""}`} onClick={() => setLeftTab(leftTab === t.id ? null : t.id)} title={t.label} aria-label={t.label}>
            <Ic d={t.icon} size={20} />
          </button>
        ))}
      </nav>

      {/* ---------- side panel ---------- */}
      {leftTab && (
        <aside className="side" key={leftTab}>
          <div className="panel-h">{leftTabs.find((t) => t.id === leftTab)!.label}</div>
          <div className="panel-b">
            {leftTab === "library" && (
              <>
                <div className="list-v">
                  {PLAYLIST.map((s, i) => (
                    <div key={s.title} className={`song ${i === 0 ? "on" : ""} ${s.ready ? "" : "dim"}`}>
                      <span>{s.title}</span><em>{s.meta}</em>
                    </div>
                  ))}
                </div>
                <p className="hint">Add songs from a file or a direct audio link. Streaming-site links are not supported.</p>
              </>
            )}

            {leftTab === "loops" && (
              <>
                <div className="field-h">Saved loops</div>
                <div className="list-v">
                  {named.map((n) => (
                    <div key={n.id} className={`nloop ${loop && loop.a === n.a && loop.b === n.b ? "on" : ""}`}>
                      <button onClick={() => { setLoop({ a: n.a, b: n.b }); setLoopOn(true); seek(n.a); }}>
                        <span>{n.name}</span><em>bars {n.a + 1}–{n.b + 1}</em>
                      </button>
                      <button className="x" aria-label={`Delete ${n.name}`} onClick={() => setNamed((l) => l.filter((x) => x.id !== n.id))}>×</button>
                    </div>
                  ))}
                  {!named.length && <p className="hint">No saved loops yet.</p>}
                </div>
                <div className="row">
                  <input value={loopName} onChange={(e) => setLoopName(e.target.value)} placeholder="Name current loop" onKeyDown={(e) => e.key === "Enter" && saveLoop()} />
                  <button className="btn" onClick={saveLoop} disabled={!loop}>Save</button>
                </div>
                {sectionsReady && (
                  <>
                    <div className="field-h">Sections</div>
                    <div className="list-v">
                      {SONG.sections.map((s) => (
                        <button key={s.name + s.start} className="sec-row" onClick={() => setSectionLoop(s)}>
                          <i style={{ background: SECTION_TONE[s.name] }} /><span>{s.name}</span><em>bars {s.start + 1}–{s.start + s.len}</em>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}

            {leftTab === "analysis" && (
              <>
                <div className="field-h">Processor</div>
                <div className="seg">
                  <button className={procMode === "light" ? "on" : ""} onClick={() => { setProcMode("light"); reanalyse(); }}>Light (CPU)</button>
                  <button className={procMode === "gpu" ? "on" : ""} onClick={() => { setProcMode("gpu"); reanalyse(); }}>GPU</button>
                </div>
                <div className="field-h">Quality</div>
                <div className="seg">
                  <button className={quality === "fast" ? "on" : ""} onClick={() => { setQuality("fast"); reanalyse(); }}>Fast</button>
                  <button className={quality === "best" ? "on" : ""} onClick={() => { setQuality("best"); reanalyse(); }}>Best quality</button>
                </div>
                <div className="field-h">Pipeline</div>
                <ul className="stages">
                  {STAGES.map((s) => {
                    const bg = (BG_STAGES as readonly string[]).includes(s.id);
                    const pct = bg ? progress[s.id] : 100;
                    const running = bg && pct < 100 && analysing === s.id;
                    return (
                      <li key={s.id} className={pct >= 100 ? "ok" : running ? "run" : ""}>
                        <span className="dot" />
                        <span className="st-name">{s.label}<em>{s.tool}</em></span>
                        <span className="st-pct">{pct >= 100 ? "done" : running ? `${Math.floor(pct)}%` : "queued"}</span>
                        <i style={{ transform: `scaleX(${pct / 100})` }} />
                      </li>
                    );
                  })}
                </ul>
                <button className="btn wide" onClick={reanalyse}>Re-run background stages</button>
                <p className="hint">Models run one at a time to stay inside 8 GB RAM. Playback, beats, key and chords come first.</p>
              </>
            )}

            {leftTab === "controls" && (
              <>
                <p className="hint">Every action is a command with a stable id. Click a binding, then press the new keys. Bindings are stored locally and are the hook for linking MIDI or other controllers later.</p>
                <div className="row">
                  <button className="btn" onClick={() => run("palette.open")}>Open palette</button>
                  <button className="btn" onClick={resetBinds}>Reset all</button>
                </div>
                {groups.map((g) => (
                  <div key={g} className="cg">
                    <div className="field-h">{g}</div>
                    {commands.filter((c) => c.group === g).map((c) => (
                      <div key={c.id} className="cmd">
                        <button className="cmd-run" onClick={c.run} title={`Run ${c.id}`}>
                          <span>{c.label}</span><code>{c.id}</code>
                        </button>
                        <button className={`keycap ${listening === c.id ? "listen" : ""}`} onClick={() => setListening(listening === c.id ? null : c.id)} aria-label={`Rebind ${c.label}`}>
                          {listening === c.id ? "Press keys" : keyOf(c.id) || "Unbound"}
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </>
            )}
          </div>
        </aside>
      )}

      {/* ---------- stage ---------- */}
      <main className="stage-c">
        <div className="transport">
          <button className="play" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} title={`Play / pause ${keyOf("transport.play")}`}>
            {playing ? <svg width="16" height="16" viewBox="0 0 18 18"><rect x="3" y="2" width="4" height="14" rx="1" /><rect x="11" y="2" width="4" height="14" rx="1" /></svg>
              : <svg width="16" height="16" viewBox="0 0 18 18"><path d="M4 2.5l11.5 6.5L4 15.5z" /></svg>}
          </button>
          <button className="icon" onClick={() => run("transport.restart")} title="Restart" aria-label="Restart"><Ic d={ICONS.restart} /></button>
          <div className="stat"><span>{countIn ? "Count-in" : "Bar"}</span><b>{countIn ? countIn : curBar + 1}</b></div>
          <div className="stat"><span>Beat</span>
            <div className="dots">{[0, 1, 2, 3].map((b) => <i key={b} className={b === beatInBar ? "on" : ""} />)}</div>
          </div>
          <div className="stat"><span>Time</span><b className="t"><u ref={(el) => { timeRef.current = el; if (el) el.textContent = fmt((posRef.current * 60) / SONG.bpm); }} /> <small>/ {fmt((total * 60) / SONG.bpm)}</small></b></div>
          <div className="now">
            <span>Now playing</span>
            <strong key={curName}>{curName}</strong>
            {capo > 0 && <em>shape {transposeChord(curName, -capo, false)}</em>}
          </div>
          <div className="quick">
            <button className={`tog ${loopOn ? "on" : ""}`} onClick={() => run("loop.toggle")} disabled={!loop} title={`Loop ${keyOf("loop.toggle")}`}>Loop</button>
            <button className={`tog ${metro ? "on" : ""}`} onClick={() => run("click.toggle")} title={`Metronome ${keyOf("click.toggle")}`}>Click</button>
            <button className={`tog ${countOn ? "on" : ""}`} onClick={() => run("countin.toggle")} title={`Count-in ${keyOf("countin.toggle")}`}>Count-in</button>
            <span className="tog-val">{speed}%</span>
          </div>
        </div>

        <div className="timeline" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek(clamp(Math.floor(((e.clientX - r.left) / r.width) * bars.length), 0, bars.length - 1)); }}>
          <div className="tl-sections">
            {sectionsReady
              ? SONG.sections.map((s) => (
                  <button key={s.name + s.start} style={{ flex: s.len, ["--c" as any]: SECTION_TONE[s.name] }}
                    className={curBar >= s.start && curBar < s.start + s.len ? "on" : ""}
                    onClick={(e) => { e.stopPropagation(); setSectionLoop(s); }} title={`Loop ${s.name}`}>
                    <span>{s.name}</span>
                  </button>
                ))
              : <p className="tl-wait">Sections are still being labelled. Chords and beats are ready.</p>}
          </div>
          <div className="tl-track">
            {loop && <i className={`tl-loop ${loopOn ? "on" : ""}`} style={{ left: `${(loop.a / bars.length) * 100}%`, width: `${((loop.b - loop.a + 1) / bars.length) * 100}%` }} />}
            <div className="tl-head" ref={(el) => { progRef.current = el; if (el) el.style.transform = `translate3d(${(posRef.current / total) * 100}cqw,0,0)`; }} />
          </div>
        </div>

        <div className="chart" style={{ ["--per" as any]: perRow }}>
          {Array.from({ length: Math.ceil(bars.length / perRow) }, (_, r) => (
            <div key={r} className="crow" ref={(el) => { rowRefs.current[r] = el; }}>
              {bars.slice(r * perRow, r * perRow + perRow).map((bar, k) => {
                const bi = r * perRow + k;
                const sc = sectionOf(bi);
                const inLoop = loop && bi >= loop.a && bi <= loop.b;
                const isCur = bi === curBar;
                return (
                  <div key={bi}
                    className={`bar ${isCur ? "cur" : ""} ${inLoop ? (loopOn ? "loop" : "loop-off") : ""} ${loop && bi === loop.a ? "la" : ""} ${loop && bi === loop.b ? "lb" : ""}`}
                    onClick={(e) => barClick(bi, e)}>
                    <div className="bar-head">
                      <span className="bn">{bi + 1}</span>
                      {sectionsReady && bi === sc.start && <span className="tag" style={{ color: SECTION_TONE[sc.name] }}>{sc.name}</span>}
                      <button className="split" title={bar.cells.length === 1 ? "Split into two chords" : "Merge to one chord"}
                        onClick={(e) => { e.stopPropagation(); toggleSplit(bi); }}>{bar.cells.length === 1 ? "÷" : "="}</button>
                    </div>
                    <div className="cells">
                      {bar.cells.map((c, ci) => {
                        const ei = events.findIndex((e) => e.bar === bi && e.cell === ci);
                        const isEd = editing?.bar === bi && editing.cell === ci;
                        const name = disp(c.name);
                        return (
                          <div key={ci} className={`cell ${isCur && curEvent.cell === ci ? "hot" : ""}`} onDoubleClick={(e) => { e.stopPropagation(); startEdit(bi, ci); }}>
                            {isEd ? (
                              <input autoFocus className={editErr ? "bad" : ""} value={editVal} onClick={(e) => e.stopPropagation()}
                                onChange={(e) => { setEditVal(e.target.value); setEditErr(false); }}
                                onBlur={finishEdit}
                                onKeyDown={(e) => { if (e.key === "Enter") finishEdit(); if (e.key === "Escape") setEditing(null); }} />
                            ) : (
                              <span className="chord">{name}</span>
                            )}
                            {capo > 0 && !isEd && <span className="shape">{transposeChord(name, -capo, false)}</span>}
                            {results[ei] && <span className={`res ${results[ei]}`} title={results[ei]} />}
                          </div>
                        );
                      })}
                    </div>
                    <div className="beats">
                      {[0, 1, 2, 3].map((b) => <i key={b} className={isCur && b === beatInBar ? "on" : ""} />)}
                    </div>
                    {lyricsReady && showLyrics && <div className="lyric">{bar.lyric ?? ""}</div>}
                    {isCur && <div className="head" ref={(el) => { headRef.current = el; if (el) el.style.transform = `translate3d(${(posRef.current % 4) * 25}cqw,0,0)`; }} />}
                  </div>
                );
              })}
            </div>
          ))}
          <p className="hint pad">Click a bar to jump · Shift-click to loop a range · double-click a chord to edit · ÷ splits a bar{!lyricsReady && " · lyrics arrive when Whisper finishes"}</p>
        </div>

        {/* ---------- dock ---------- */}
        {dockOpen && (
          <div className="dock">
            <div className="dock-h">
              <div className="tabs">
                <button className={dockTab === "keys" ? "on" : ""} onClick={() => setDockTab("keys")}><Ic d={ICONS.keys} size={14} />Keyboard</button>
                <button className={dockTab === "mixer" ? "on" : ""} onClick={() => setDockTab("mixer")}><Ic d={ICONS.sliders} size={14} />Mixer{!stemsReady && <em>{Math.floor(progress.stems)}%</em>}</button>
              </div>
              {dockTab === "keys" && (
                <>
                  <div className="seg small">
                    {(["off", "wait", "score"] as MidiMode[]).map((m) => (
                      <button key={m} className={midiMode === m ? "on" : ""} onClick={() => { setMidiMode(m); resetPractice(); }}>
                        {m === "off" ? "Free play" : m === "wait" ? "Wait" : "Score"}
                      </button>
                    ))}
                  </div>
                  <button className="btn" onClick={connectMidi}>Connect MIDI</button>
                  <span className="status">{midiStatus}</span>
                  <div className="tally">
                    <span className="t hit">{counts.hit} hit</span>
                    <span className="t late">{counts.late} late</span>
                    <span className="t missed">{counts.missed} missed</span>
                    <span className="t wrong">{wrong} wrong</span>
                    <button className="btn" onClick={resetPractice}>Reset</button>
                  </div>
                </>
              )}
              <button className="icon close" onClick={() => run("panel.dock")} aria-label="Close dock"><Ic d={ICONS.x} size={14} /></button>
            </div>
            {dockTab === "keys" ? (
              <div className="dock-b">
                {waiting && <div className="waiting">Waiting for {curName}: play {curTones.map((p) => ROOT_PC_NAMES[p]).join(" ")} (any octave, within 1.5 s)</div>}
                <div className="kb">
                  {whites.map((m) => {
                    const pc = m % 12;
                    const cls = flash[m] === undefined ? "" : flash[m] ? "good" : "bad";
                    return (
                      <button key={m} className={`wk ${curTones.includes(pc) ? "tone" : ""} ${pc === curRoot ? "root" : ""} ${cls}`} onPointerDown={() => noteOn(m)} aria-label={midiName(m)}>
                        {pc === 0 && <span>{midiName(m)}</span>}
                      </button>
                    );
                  })}
                  {keys.filter((m) => BLACK.has(m % 12)).map((m) => {
                    const wi = whites.filter((w) => w < m).length;
                    const pc = m % 12;
                    const cls = flash[m] === undefined ? "" : flash[m] ? "good" : "bad";
                    return (
                      <button key={m} className={`bk ${curTones.includes(pc) ? "tone" : ""} ${pc === curRoot ? "root" : ""} ${cls}`}
                        style={{ left: `calc(${(wi / whites.length) * 100}% - 1.1%)` }} onPointerDown={() => noteOn(m)} aria-label={midiName(m)} />
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={`dock-b mixer ${stemsReady ? "" : "locked"}`}>
                {STEMS.map((s) => {
                  const st = stems[s.id];
                  const set = (patch: Partial<typeof st>) => setStems((x) => ({ ...x, [s.id]: { ...st, ...patch } }));
                  const audible = gainOf(s.id) > 0;
                  return (
                    <div key={s.id} className={`strip ${audible ? "" : "off"}`}>
                      <span className="sn">{s.label}</span>
                      <div className="fader">
                        <input type="range" min={0} max={1} step={0.01} value={st.vol} disabled={!stemsReady} onChange={(e) => set({ vol: +e.target.value })} aria-label={`${s.label} volume`} />
                        <div className="meter"><i style={{ transform: `scaleY(${audible ? st.vol : 0})` }} /></div>
                      </div>
                      <b>{Math.round(st.vol * 100)}</b>
                      <div className="ms-row">
                        <button className={`ms ${st.mute ? "m" : ""}`} disabled={!stemsReady} onClick={() => set({ mute: !st.mute })} aria-label={`Mute ${s.label}`}>M</button>
                        <button className={`ms ${st.solo ? "s" : ""}`} disabled={!stemsReady} onClick={() => set({ solo: !st.solo })} aria-label={`Solo ${s.label}`}>S</button>
                      </div>
                      {s.note && <em>{s.note}</em>}
                    </div>
                  );
                })}
                <p className="hint mix-hint">Prototype audio is a synth stand-in. Mute a stem to practise in its place.</p>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ---------- inspector ---------- */}
      {inspectorOpen && (
        <aside className="inspector">
          <div className="panel-h">Inspector</div>
          <div className="panel-b">
            {sec("key", "Pitch", `${ROOT_PC_NAMES[SONG.keyPc]} → ${transposeChord(ROOT_PC_NAMES[SONG.keyPc], semis, flats)}`, (
              <>
                <div className="stepper">
                  <button onClick={() => run("key.down")} aria-label="Down a semitone">−</button>
                  <output>{semis > 0 ? `+${semis}` : semis}<small>semitones</small></output>
                  <button onClick={() => run("key.up")} aria-label="Up a semitone">+</button>
                  <button className="mini" onClick={() => run("key.reset")} disabled={!semis}>Reset</button>
                </div>
                <p className="hint">Moves chords, notes and the keyboard together. Drums stay put.</p>
                <div className="r"><label>Capo</label>
                  <div className="stepper tight">
                    <button onClick={() => run("capo.down")} aria-label="Capo down">−</button>
                    <output>{capo || "off"}</output>
                    <button onClick={() => run("capo.up")} aria-label="Capo up">+</button>
                  </div>
                </div>
                <div className="r"><label>Simplified chords</label><Switch on={simple} onChange={setSimple} label="Simplified chords" /></div>
              </>
            ))}
            {sec("speed", "Tempo", `${effBpm} bpm`, (
              <>
                <input type="range" min={40} max={150} step={1} value={speed} onChange={(e) => setSpeed(+e.target.value)} aria-label="Speed" />
                <div className="r"><span className="big">{speed}%</span>
                  <div className="chips">{[50, 70, 85, 100].map((v) => <button key={v} className={speed === v ? "on" : ""} onClick={() => setSpeed(v)}>{v}</button>)}</div>
                </div>
              </>
            ))}
            {sec("loop", "Loop", `${repeats} repeats`, (
              <>
                <div className="r"><label>Looping</label><Switch on={loopOn} onChange={setLoopOn} label="Looping" /></div>
                {loop ? (
                  <div className="range">
                    <div><span>A</span><button onClick={() => shiftLoop("a", -1)} aria-label="Start earlier">−</button><b>bar {loop.a + 1}</b><button onClick={() => shiftLoop("a", 1)} aria-label="Start later">+</button></div>
                    <div><span>B</span><button onClick={() => shiftLoop("b", -1)} aria-label="End earlier">−</button><b>bar {loop.b + 1}</b><button onClick={() => shiftLoop("b", 1)} aria-label="End later">+</button></div>
                  </div>
                ) : <p className="hint">Press A and B while playing, or shift-click bars. Loops always snap to bars.</p>}
                <div className="row">
                  <button className="btn" onClick={() => run("loop.setA")}>A = bar {curBar + 1}</button>
                  <button className="btn" onClick={() => run("loop.setB")}>B = bar {curBar + 1}</button>
                </div>
                <div className="row">
                  <button className="btn" onClick={() => setRepeats(0)}>Reset count</button>
                  <button className="btn" onClick={() => run("loop.clear")} disabled={!loop}>Clear loop</button>
                </div>
                <div className="r"><label>Speed up each repeat</label><Switch on={ramp.on} onChange={(v) => setRamp({ ...ramp, on: v })} label="Speed ramp" /></div>
                {ramp.on && (
                  <div className="row ramp">
                    <span>+</span><input type="number" min={1} max={20} value={ramp.step} onChange={(e) => setRamp({ ...ramp, step: clamp(+e.target.value || 1, 1, 20) })} />
                    <span>% up to</span><input type="number" min={50} max={150} value={ramp.max} onChange={(e) => setRamp({ ...ramp, max: clamp(+e.target.value || 100, 50, 150) })} /><span>%</span>
                  </div>
                )}
              </>
            ))}
            {sec("click", "Click", "", (
              <>
                <div className="r"><label>Metronome</label><Switch on={metro} onChange={setMetro} label="Metronome" /></div>
                <div className="r"><label>Count-in</label><Switch on={countOn} onChange={setCountOn} label="Count-in" /></div>
                <p className="hint">Follows detected beats at {speed}% speed.</p>
              </>
            ))}
            {sec("view", "View", "", (
              <>
                <div className="r"><label>Bars per row</label>
                  <div className="seg tiny">{[2, 4, 8].map((n) => <button key={n} className={perRow === n ? "on" : ""} onClick={() => setPerRow(n)}>{n}</button>)}</div>
                </div>
                <div className="r"><label>Follow playhead</label><Switch on={follow} onChange={setFollow} label="Follow playhead" /></div>
                <div className="r"><label>Show lyrics</label><Switch on={showLyrics} onChange={setShowLyrics} label="Show lyrics" /></div>
              </>
            ))}
          </div>
        </aside>
      )}

      {/* ---------- status bar ---------- */}
      <footer className="status-bar">
        <span className={`sb ${playing ? "live" : ""}`}><i />{playing ? (waiting ? "Waiting" : "Playing") : "Paused"}</span>
        <span className="sb">Bar {curBar + 1}.{beatInBar + 1}</span>
        <span className="sb">{ROOT_PC_NAMES[SONG.keyPc]} → {transposeChord(ROOT_PC_NAMES[SONG.keyPc], semis, flats)}</span>
        <span className="sb">{effBpm} bpm · {speed}%</span>
        <span className="sb">{loop ? `${loopOn ? "Loop" : "Loop off"} ${loop.a + 1}–${loop.b + 1}` : "No loop"}</span>
        <span className="sb">{modeName}</span>
        <span className="sb grow" />
        <span className="sb">{analysing ? `Analysing ${STAGES.find((s) => s.id === analysing)!.label} ${Math.floor(progress[analysing])}%` : "Analysis complete"}</span>
        <span className="sb">{procMode === "gpu" ? "GPU" : "CPU"} · {quality === "best" ? "Best" : "Fast"}</span>
      </footer>

      {/* ---------- command palette ---------- */}
      {paletteOpen && (
        <div className="scrim" onMouseDown={() => setPaletteOpen(false)}>
          <div className="palette" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
            <input autoFocus value={query} placeholder="Type a command" onChange={(e) => { setQuery(e.target.value); setSel(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setSel(Math.min(filtered.length - 1, selIdx + 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(0, selIdx - 1)); }
                else if (e.key === "Enter") { const c = filtered[selIdx]; setPaletteOpen(false); c && c.id !== "palette.open" && c.run(); }
                else if (e.key === "Escape") setPaletteOpen(false);
              }} />
            <ul>
              {filtered.map((c, i) => (
                <li key={c.id}>
                  <button className={i === selIdx ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => { setPaletteOpen(false); c.id !== "palette.open" && c.run(); }}>
                    <em>{c.group}</em><span>{c.label}</span>{keyOf(c.id) && <kbd>{keyOf(c.id)}</kbd>}
                  </button>
                </li>
              ))}
              {!filtered.length && <li className="none">No matching command</li>}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- workbench helpers ---------------- */
type LeftTab = "library" | "loops" | "analysis" | "controls";
type Cmd = { id: string; label: string; group: string; run: () => void };
const TICK = 200;

const DEFAULT_BINDS: Record<string, string> = {
  "transport.play": "Space", "transport.restart": "Home", "transport.nextBar": "ArrowRight", "transport.prevBar": "ArrowLeft",
  "key.up": "ArrowUp", "key.down": "ArrowDown", "key.reset": "", "capo.up": ".", "capo.down": ",", "chords.simplify": "S",
  "speed.down": "[", "speed.up": "]", "speed.reset": "\\",
  "loop.toggle": "L", "loop.setA": "A", "loop.setB": "B", "loop.clear": "Shift+L",
  "click.toggle": "M", "countin.toggle": "C",
  "practice.free": "1", "practice.wait": "2", "practice.score": "3",
  "edit.undo": "Mod+Z", "edit.redo": "Mod+Shift+Z",
  "view.follow": "F", "view.lyrics": "Y", "view.density": "D",
  "panel.left": "Mod+B", "panel.dock": "Mod+J", "panel.inspector": "Mod+Shift+B", "palette.open": "Mod+K",
};
const BINDS_KEY = "practice-room.bindings";
function loadBinds(): Record<string, string> {
  try {
    return { ...DEFAULT_BINDS, ...JSON.parse(localStorage.getItem(BINDS_KEY) || "{}") };
  } catch {
    return { ...DEFAULT_BINDS };
  }
}
function saveBinds(b: Record<string, string>) {
  try { localStorage.setItem(BINDS_KEY, JSON.stringify(b)); } catch { /* storage unavailable */ }
}
function comboOf(e: KeyboardEvent): string {
  const k = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey && (k.length > 1 || /[A-Z]/.test(k))) parts.push("Shift");
  parts.push(k);
  return parts.join("+");
}
function prettyCombo(c: string): string {
  return c.replace("Mod", "Ctrl").replace("ArrowRight", "→").replace("ArrowLeft", "←").replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace(/\+/g, " + ");
}

const ICONS = {
  library: "M4 6h16M4 12h16M4 18h10",
  loop: "M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3",
  pulse: "M3 12h4l3-8 4 16 3-8h4",
  sliders: "M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6",
  search: "M11 18a7 7 0 100-14 7 7 0 000 14zM21 21l-5-5",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3",
  pLeft: "M3 5h18v14H3zM9 5v14",
  pDock: "M3 5h18v14H3zM3 14h18",
  pRight: "M3 5h18v14H3zM15 5v14",
  chevron: "M9 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  keys: "M3 6h18v12H3zM8 6v7M13 6v7M18 6v7",
  restart: "M5 4v16M19 5l-10 7 10 7z",
  x: "M6 6l12 12M18 6L6 18",
};
function Ic({ d, size = 16 }: { d: string; size?: number }) {
  return <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}
function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} className={`sw ${on ? "on" : ""}`} onClick={() => onChange(!on)}><i /></button>;
}
