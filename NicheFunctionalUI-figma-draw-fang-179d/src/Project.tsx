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
        return { ...p, [cur]: Math.min(100, p[cur] + 100 / ((BG_BASE_MS[cur] * mul) / 120)) };
      });
    }, 120);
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
      setPos(p);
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

  // ---- shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "SELECT") return;
      const bar = Math.floor(posRef.current / 4);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === " ") { e.preventDefault(); togglePlay(); }
      else if (k === "ArrowRight") seek(Math.min(bars.length - 1, bar + 1));
      else if (k === "ArrowLeft") seek(Math.max(0, bar - 1));
      else if (k === "ArrowUp") { e.preventDefault(); setSemis((s) => clamp(s + 1, -11, 11)); }
      else if (k === "ArrowDown") { e.preventDefault(); setSemis((s) => clamp(s - 1, -11, 11)); }
      else if (k === "[") setSpeed((s) => clamp(s - 5, 40, 150));
      else if (k === "]") setSpeed((s) => clamp(s + 5, 40, 150));
      else if (k.toLowerCase() === "l") setLoopOn((v) => !v);
      else if (k.toLowerCase() === "m") setMetro((v) => !v);
      else if (k.toLowerCase() === "a") setLoop((l) => ({ a: bar, b: Math.max(bar, l?.b ?? bar) }));
      else if (k.toLowerCase() === "b") setLoop((l) => ({ a: Math.min(bar, l?.a ?? bar), b: bar }));
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [togglePlay, seek, undo, redo, bars.length]);

  // keep the playing row in view
  const curBar = Math.min(bars.length - 1, Math.floor(pos / 4));
  const curRow = Math.floor(curBar / 4);
  useEffect(() => {
    if (playing) rowRefs.current[curRow]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [curRow, playing]);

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

  return (
    <div className="app">
      <header className="top">
        <button className="back" onClick={() => { if (playingRef.current) togglePlay(); onBack(); }}><svg width="9" height="15" viewBox="0 0 9 15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7.5 1.5l-6 6 6 6" /></svg>Library</button>
        <div className="song-title">
          <strong>{title}</strong>
          <span>{artist} · {ROOT_PC_NAMES[SONG.keyPc]} major · {SONG.bpm} bpm · 4/4 · {bars.length} bars</span>
        </div>
        <div className="top-actions">
          <button className="btn" onClick={undo} disabled={!past.length} title="Ctrl+Z">Undo</button>
          <button className="btn" onClick={redo} disabled={!future.length} title="Ctrl+Shift+Z">Redo</button>
        </div>
      </header>

      <aside className="left">
        <section>
          <h3>Playlist</h3>
          {PLAYLIST.map((s, i) => (
            <div key={s.title} className={`song ${i === 0 ? "on" : ""} ${s.ready ? "" : "dim"}`}>
              <span>{s.title}</span><em>{s.meta}</em>
            </div>
          ))}
          <p className="hint">Add songs from a file or a direct audio link. Streaming-site links are not supported.</p>
        </section>

        <section>
          <h3>Named loops</h3>
          {named.map((n) => (
            <div key={n.id} className={`nloop ${loop && loop.a === n.a && loop.b === n.b ? "on" : ""}`}>
              <button onClick={() => { setLoop({ a: n.a, b: n.b }); setLoopOn(true); seek(n.a); }}>
                <span>{n.name}</span><em>{n.a + 1}-{n.b + 1}</em>
              </button>
              <button className="x" aria-label={`Delete ${n.name}`} onClick={() => setNamed((l) => l.filter((x) => x.id !== n.id))}>×</button>
            </div>
          ))}
          <div className="row">
            <input value={loopName} onChange={(e) => setLoopName(e.target.value)} placeholder="Name current loop" onKeyDown={(e) => e.key === "Enter" && saveLoop()} />
            <button className="btn" onClick={saveLoop} disabled={!loop}>Save</button>
          </div>
        </section>

        <section>
          <h3>Analysis</h3>
          <div className="seg">
            <button className={procMode === "light" ? "on" : ""} onClick={() => { setProcMode("light"); reanalyse(); }}>Light (CPU)</button>
            <button className={procMode === "gpu" ? "on" : ""} onClick={() => { setProcMode("gpu"); reanalyse(); }}>GPU</button>
          </div>
          <div className="seg">
            <button className={quality === "fast" ? "on" : ""} onClick={() => { setQuality("fast"); reanalyse(); }}>Fast</button>
            <button className={quality === "best" ? "on" : ""} onClick={() => { setQuality("best"); reanalyse(); }}>Best quality</button>
          </div>
          <ul className="stages">
            {STAGES.map((s) => {
              const bg = (BG_STAGES as readonly string[]).includes(s.id);
              const pct = bg ? progress[s.id] : 100;
              const running = bg && pct < 100 && BG_STAGES.find((x) => progress[x] < 100) === s.id;
              return (
                <li key={s.id} className={pct >= 100 ? "ok" : running ? "run" : ""}>
                  <span className="dot" />
                  <span className="st-name">{s.label}<em>{s.tool}</em></span>
                  <span className="st-pct">{pct >= 100 ? "done" : running ? `${Math.floor(pct)}%` : "queued"}</span>
                  {running && <i style={{ width: `${pct}%` }} />}
                </li>
              );
            })}
          </ul>
          <p className="hint">Models run one at a time to stay inside 8 GB RAM. Playback, beats, key and chords come first.</p>
        </section>
      </aside>

      <main className="center">
        <div className="transport">
          <button className="play" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <svg width="18" height="18" viewBox="0 0 18 18"><rect x="3" y="2" width="4" height="14" /><rect x="11" y="2" width="4" height="14" /></svg>
              : <svg width="18" height="18" viewBox="0 0 18 18"><path d="M4 2l12 7-12 7z" /></svg>}
          </button>
          <button className="btn" onClick={() => seek(loopOn && loop ? loop.a : 0)}>Restart</button>
          <div className="readout">
            <b>{countIn ? `Count ${countIn}` : `Bar ${curBar + 1}`}</b>
            <span>beat {beatInBar + 1}</span>
          </div>
          <div className="readout mono"><b>{fmt((pos * 60) / SONG.bpm)}</b><span>/ {fmt((total * 60) / SONG.bpm)}</span></div>
          <div className="now">
            <span>Now</span>
            <strong>{curName}</strong>
            {capo > 0 && <em>shape {transposeChord(curName, -capo, false)}</em>}
          </div>
          <div className="keys-hint">Space play · ←→ bar · ↑↓ key · [ ] speed · L loop · M click · A/B set loop</div>
        </div>

        {sectionsReady ? (
          <div className="ribbon">
            {SONG.sections.map((s) => (
              <button key={s.name + s.start} style={{ flex: s.len, ["--c" as any]: SECTION_TONE[s.name] }}
                className={curBar >= s.start && curBar < s.start + s.len ? "on" : ""} onClick={() => setSectionLoop(s)}
                title="Loop this section">
                {s.name}
              </button>
            ))}
          </div>
        ) : (
          <div className="ribbon pending">Sections are still being labelled. Chords and beats are ready.</div>
        )}

        <div className="chart">
          {Array.from({ length: bars.length / 4 }, (_, r) => (
            <div key={r} className="crow" ref={(el) => { rowRefs.current[r] = el; }}>
              {bars.slice(r * 4, r * 4 + 4).map((bar, k) => {
                const bi = r * 4 + k;
                const sec = sectionOf(bi);
                const inLoop = loop && bi >= loop.a && bi <= loop.b;
                const isCur = bi === curBar;
                return (
                  <div key={bi}
                    className={`bar ${isCur ? "cur" : ""} ${inLoop ? (loopOn ? "loop" : "loop-off") : ""} ${loop && bi === loop.a ? "la" : ""} ${loop && bi === loop.b ? "lb" : ""}`}
                    onClick={(e) => barClick(bi, e)}>
                    <div className="bar-head">
                      <span className="bn">{bi + 1}</span>
                      {sectionsReady && bi === sec.start && <span className="tag" style={{ color: SECTION_TONE[sec.name] }}>{sec.name}</span>}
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
                    {lyricsReady && <div className="lyric">{bar.lyric ?? ""}</div>}
                    {isCur && <div className="head" style={{ left: `${(pos % 4) * 25}%` }} />}
                  </div>
                );
              })}
            </div>
          ))}
          <p className="hint pad">Click a bar to jump · Shift-click to loop a range · double-click a chord to edit · ÷ splits a bar{!lyricsReady && " · lyrics arrive when Whisper finishes"}</p>
        </div>

        <div className="keyboard-wrap">
          <div className="kb-head">
            <div className="seg small">
              {(["off", "wait", "score"] as MidiMode[]).map((m) => (
                <button key={m} className={midiMode === m ? "on" : ""} onClick={() => { setMidiMode(m); resetPractice(); }}>
                  {m === "off" ? "Free play" : m === "wait" ? "Wait mode" : "Score mode"}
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
          </div>
          {waiting && (
            <div className="waiting">Waiting for {curName}: play {curTones.map((p) => ROOT_PC_NAMES[p]).join(" ")} (any octave, within 1.5 s)</div>
          )}
          <div className="kb">
            {whites.map((m) => {
              const pc = m % 12;
              const cls = flash[m] === undefined ? "" : flash[m] ? "good" : "bad";
              return (
                <button key={m} className={`wk ${curTones.includes(pc) ? "tone" : ""} ${pc === curRoot ? "root" : ""} ${cls}`}
                  onPointerDown={() => noteOn(m)} aria-label={midiName(m)}>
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
      </main>

      <aside className="right">
        <section>
          <h3>Key <em>{ROOT_PC_NAMES[SONG.keyPc]} → {transposeChord(ROOT_PC_NAMES[SONG.keyPc], semis, flats)}</em></h3>
          <div className="stepper">
            <button onClick={() => setSemis((s) => clamp(s - 1, -11, 11))} aria-label="Down a semitone">−</button>
            <output>{semis > 0 ? `+${semis}` : semis} <small>semitones</small></output>
            <button onClick={() => setSemis((s) => clamp(s + 1, -11, 11))} aria-label="Up a semitone">+</button>
            <button className="mini" onClick={() => setSemis(0)} disabled={!semis}>0</button>
          </div>
          <p className="hint">Moves chords, notes and the keyboard together. Drums stay put.</p>
          <div className="row between">
            <label>Capo</label>
            <div className="stepper tight">
              <button onClick={() => setCapo((c) => clamp(c - 1, 0, 9))}>−</button>
              <output>{capo || "off"}</output>
              <button onClick={() => setCapo((c) => clamp(c + 1, 0, 9))}>+</button>
            </div>
          </div>
          <label className="check"><input type="checkbox" checked={simple} onChange={(e) => setSimple(e.target.checked)} />Simplified chords (triads only)</label>
        </section>

        <section>
          <h3>Speed <em>{Math.round(SONG.bpm * speed / 100)} bpm</em></h3>
          <input type="range" min={40} max={150} step={1} value={speed} onChange={(e) => setSpeed(+e.target.value)} aria-label="Speed" />
          <div className="row between"><span className="big">{speed}%</span>
            <div className="chips">{[50, 70, 85, 100].map((v) => <button key={v} className={speed === v ? "on" : ""} onClick={() => setSpeed(v)}>{v}</button>)}</div>
          </div>
        </section>

        <section>
          <h3>Loop <em>{repeats} repeats</em></h3>
          <div className="row between">
            <button className={`toggle ${loopOn ? "on" : ""}`} onClick={() => setLoopOn((v) => !v)} disabled={!loop}>{loopOn ? "Looping" : "Loop off"}</button>
            <button className="btn" onClick={() => setRepeats(0)}>Reset count</button>
          </div>
          {loop ? (
            <div className="range">
              <div><span>A</span><button onClick={() => shiftLoop("a", -1)}>−</button><b>bar {loop.a + 1}</b><button onClick={() => shiftLoop("a", 1)}>+</button></div>
              <div><span>B</span><button onClick={() => shiftLoop("b", -1)}>−</button><b>bar {loop.b + 1}</b><button onClick={() => shiftLoop("b", 1)}>+</button></div>
            </div>
          ) : <p className="hint">Press A and B while playing, or shift-click bars. Loops always snap to bars.</p>}
          <div className="row">
            <button className="btn" onClick={() => setLoop((l) => ({ a: curBar, b: Math.max(curBar, l?.b ?? curBar) }))}>A = bar {curBar + 1}</button>
            <button className="btn" onClick={() => setLoop((l) => ({ a: Math.min(curBar, l?.a ?? curBar), b: curBar }))}>B = bar {curBar + 1}</button>
          </div>
          <label className="check"><input type="checkbox" checked={ramp.on} onChange={(e) => setRamp({ ...ramp, on: e.target.checked })} />Speed up each repeat</label>
          {ramp.on && (
            <div className="row ramp">
              <span>+</span><input type="number" min={1} max={20} value={ramp.step} onChange={(e) => setRamp({ ...ramp, step: clamp(+e.target.value || 1, 1, 20) })} />
              <span>% up to</span><input type="number" min={50} max={150} value={ramp.max} onChange={(e) => setRamp({ ...ramp, max: clamp(+e.target.value || 100, 50, 150) })} /><span>%</span>
            </div>
          )}
        </section>

        <section>
          <h3>Click</h3>
          <div className="row">
            <button className={`toggle ${metro ? "on" : ""}`} onClick={() => setMetro((v) => !v)}>Metronome</button>
            <button className={`toggle ${countOn ? "on" : ""}`} onClick={() => setCountOn((v) => !v)}>Count-in</button>
          </div>
          <p className="hint">Follows detected beats at {speed}% speed.</p>
        </section>

        <section>
          <h3>Stems {!stemsReady && <em>splitting {Math.floor(progress.stems)}%</em>}</h3>
          <div className={`mixer ${stemsReady ? "" : "locked"}`}>
            {STEMS.map((s) => {
              const st = stems[s.id];
              const set = (patch: Partial<typeof st>) => setStems((x) => ({ ...x, [s.id]: { ...st, ...patch } }));
              const audible = gainOf(s.id) > 0;
              return (
                <div key={s.id} className={`stem ${audible ? "" : "off"}`}>
                  <div className="stem-top">
                    <span className="sn">{s.label}{s.note && <em>{s.note}</em>}</span>
                    <button className={`ms ${st.mute ? "m" : ""}`} disabled={!stemsReady} onClick={() => set({ mute: !st.mute })} aria-label={`Mute ${s.label}`}>M</button>
                    <button className={`ms ${st.solo ? "s" : ""}`} disabled={!stemsReady} onClick={() => set({ solo: !st.solo })} aria-label={`Solo ${s.label}`}>S</button>
                  </div>
                  <input type="range" min={0} max={1} step={0.01} value={st.vol} disabled={!stemsReady} onChange={(e) => set({ vol: +e.target.value })} aria-label={`${s.label} volume`} />
                </div>
              );
            })}
          </div>
          <p className="hint">Prototype audio is a synth stand-in. Mute a stem to practise in its place.</p>
        </section>
      </aside>
    </div>
  );
}
