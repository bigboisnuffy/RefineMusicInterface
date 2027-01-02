import { useEffect, useMemo, useRef, useState } from "react";
import { SECTION_TONE, type Section } from "./song";
import { clamp, fmt, type NamedLoop } from "./workbench";
import { Icon } from "./ui";

export type ChordMark = { beat: number; name: string };
export type KeyMark = { startBeat: number; endBeat: number; label: string };
export type TempoMark = { beat: number; bpm: number };

type Props = {
  bars: number;
  total: number; // beats
  pos: number; // beats
  /** Beats in a bar from the detected meter (default 4 — the demo is 4/4). */
  beatsPerBar?: number;
  loop: { a: number; b: number } | null;
  loopOn: boolean;
  named: NamedLoop[];
  sections: Section[];
  sectionsReady: boolean;
  /** false once analysis finished without section data — shows "No sections" instead of "Labelling…". */
  sectionsPending?: boolean;
  /** Peak amplitudes 0..1 across the song — only passed once real audio exists. */
  wave?: number[] | null;
  chordMarks: ChordMark[];
  /** Key regions (key changes) drawn on the lane. */
  keyMarks?: KeyMark[];
  /** Tempo changes drawn on the lane. */
  tempoMarks?: TempoMark[];
  bpm: number;
  follow: boolean;
  /** True while the transport is running — lets the playhead glide between beat renders. */
  playing?: boolean;
  /** Reads the live transport position (in beats) for the smooth playhead. */
  getPos?: () => number;
  onSeekBeat: (beat: number) => void;
  onLoopDrag: (end: "a" | "b", bar: number) => void;
  onLoopCreate: (a: number, b: number) => void;
  onLoadLoop: (n: NamedLoop) => void;
  onSectionLoop: (s: Section) => void;
  onToggleFollow?: () => void;
};

// Fit should always show the whole song, even on small windows — zooming in is opt-in.
const MIN_PPB = 2.2;
const MAX_PPB = 80;
const FIT_PAD = 7; // breathing room so edge handles and the playhead dot never clip
const SNAP_STEPS = 4; // seek snaps to sixteenth notes (quarter-beat)

// Deterministic shape for the demo backing when no audio buffer is decoded yet.
const previewPeaks = (n: number, totalBeats: number, sections: Section[] | null, bpb = 4): number[] => {
  const out = new Array<number>(n);
  const beats = Math.max(1, totalBeats);
  for (let i = 0; i < n; i++) {
    const beat = ((i + 0.5) / n) * beats;
    const inBeat = beat - Math.floor(beat);
    const barBeat = beat % bpb;
    // Kick-like decay on every beat, accented downbeat, plus steady texture.
    let v = 0.2 + 0.4 * Math.exp(-inBeat * 3.2) + (barBeat < 0.5 ? 0.14 : 0);
    const noise = Math.abs(Math.sin(i * 12.9898 + Math.sin(i * 0.37) * 4.1) * 43758.5453) % 1;
    v *= 0.72 + noise * 0.46;
    const sec = sections?.find((s) => beat >= s.start * bpb && beat < (s.start + s.len) * bpb);
    if (sec) {
      const nm = sec.name.toLowerCase();
      if (/intro|outro|ending/.test(nm)) v *= 0.62;
      else if (/chorus|hook|drop/.test(nm)) v *= 1.12;
      else if (/bridge|break/.test(nm)) v *= 0.82;
    }
    out[i] = v;
  }
  const mx = Math.max(...out, 1e-4);
  return out.map((v) => clamp(v / mx, 0.06, 1));
};

export default function SeekBar(p: Props) {
  const [ppb, setPpb] = useState(6);
  const [zoomTouched, setZoomTouched] = useState(false);
  const [hover, setHover] = useState<{ beat: number } | null>(null);
  const [marquee, setMarquee] = useState<{ a: number; b: number } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const dragRef = useRef<{ startBar: number; moved: boolean; loop: boolean } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const playedRef = useRef<HTMLDivElement | null>(null);
  const getPosRef = useRef(p.getPos);
  getPosRef.current = p.getPos;
  const scrubRaf = useRef(0);
  const scrubPending = useRef<number | null>(null);
  const bpb = p.beatsPerBar ?? 4;
  const innerW = p.total * ppb;
  const pxPerBar = ppb * bpb;
  const maxBeat = Math.max(0, p.total - 0.01);

  // Whole song fits the track by default; zooming is opt-in.
  const fitPpb = () => {
    const sc = scrollRef.current;
    if (!sc || !p.total) return 6;
    return clamp((sc.clientWidth - FIT_PAD * 2) / p.total, MIN_PPB, MAX_PPB);
  };
  useEffect(() => {
    if (zoomTouched) return;
    setPpb(fitPpb());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.total, zoomTouched]);
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const ro = new ResizeObserver(() => { if (!zoomTouched) setPpb(fitPpb()); });
    ro.observe(sc);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomTouched, p.total]);

  const beatAt = (clientX: number) => {
    const inner = scrollRef.current?.firstElementChild as HTMLElement | null;
    if (!inner) return 0;
    const r = inner.getBoundingClientRect();
    return clamp(((clientX - r.left) / ppb), 0, maxBeat);
  };
  const barAt = (clientX: number) => clamp(Math.floor(beatAt(clientX) / bpb), 0, Math.max(0, p.bars - 1));
  const snapBeat = (beat: number) => clamp(Math.round(beat * SNAP_STEPS) / SNAP_STEPS, 0, maxBeat);

  // Coalesce scrub seeks to one per frame so dragging stays smooth while playing.
  const seekScrub = (beat: number) => {
    scrubPending.current = snapBeat(beat);
    if (scrubRaf.current) return;
    scrubRaf.current = requestAnimationFrame(() => {
      scrubRaf.current = 0;
      const b = scrubPending.current;
      scrubPending.current = null;
      if (b !== null) p.onSeekBeat(b);
    });
  };
  const flushScrub = () => {
    if (scrubRaf.current) { cancelAnimationFrame(scrubRaf.current); scrubRaf.current = 0; }
    scrubPending.current = null;
  };
  useEffect(() => () => { if (scrubRaf.current) cancelAnimationFrame(scrubRaf.current); }, []);

  // ---- waveform: real decoded audio when available, beat-locked preview otherwise
  const usingRealWave = !!(p.wave && p.wave.length);
  const fallback = useMemo(
    () => (usingRealWave ? null : previewPeaks(480, p.total, p.sectionsReady ? p.sections : null, bpb)),
    [usingRealWave, p.total, p.sections, p.sectionsReady, bpb],
  );
  const peaks = usingRealWave ? p.wave! : fallback!;
  const waveCols = clamp(Math.round(innerW / 3), 48, 720);
  const wavePath = useMemo(() => {
    const src = peaks;
    let d = "";
    for (let j = 0; j < waveCols; j++) {
      const a = Math.floor((j / waveCols) * src.length);
      const b = Math.max(a + 1, Math.floor(((j + 1) / waveCols) * src.length));
      let m = 0;
      for (let k = a; k < b && k < src.length; k++) if (src[k] > m) m = src[k];
      const h = Math.max(4, Math.pow(clamp(m, 0, 1), 0.72) * 92);
      const y = 50 - h / 2;
      d += `M${(j + 0.16).toFixed(2)} ${y.toFixed(1)}h0.68v${h.toFixed(1)}h-0.68z`;
    }
    return d;
  }, [peaks, waveCols]);

  const headX = (p.pos / p.total) * innerW;
  const setHeadPx = (x: number) => {
    if (headRef.current) headRef.current.style.transform = `translate3d(${x}px,0,0)`;
    if (playedRef.current) playedRef.current.style.width = `${x}px`;
  };

  // Smooth playhead + played-waveform sweep while the transport runs.
  useEffect(() => {
    if (!p.playing || !getPosRef.current) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const beat = clamp(getPosRef.current?.() ?? 0, 0, p.total);
      setHeadPx((beat / Math.max(1e-6, p.total)) * innerW);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      const beat = clamp(getPosRef.current?.() ?? p.pos, 0, p.total);
      setHeadPx((beat / Math.max(1e-6, p.total)) * innerW);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.playing, innerW, p.total]);

  // keep the playhead inside the visible scroll window while following
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc || !p.follow) return;
    const x = (p.pos / p.total) * innerW;
    if (x < sc.scrollLeft + 60 || x > sc.scrollLeft + sc.clientWidth - 60) {
      sc.scrollTo({ left: clamp(x - sc.clientWidth / 3, 0, sc.scrollWidth - sc.clientWidth), behavior: "smooth" });
    }
  }, [p.pos, p.follow, innerW, p.total]);

  const startHandleDrag = (end: "a" | "b") => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const move = (ev: PointerEvent) => {
      p.onLoopDrag(end, barAt(ev.clientX));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Lane drag: click or drag to scrub. Shift-drag across bars creates a loop.
  const laneDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const beat = beatAt(e.clientX);
    const bar = Math.floor(beat / bpb);
    const loop = e.shiftKey;
    dragRef.current = { startBar: bar, moved: false, loop };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setHover({ beat });
    if (!loop) {
      setScrubbing(true);
      p.onSeekBeat(snapBeat(beat));
    }
  };
  const laneMove = (e: React.PointerEvent) => {
    const inner = scrollRef.current?.firstElementChild as HTMLElement | null;
    if (!inner) return;
    const r = inner.getBoundingClientRect();
    const beat = clamp((e.clientX - r.left) / ppb, 0, maxBeat);
    const bar = Math.floor(beat / bpb);
    setHover({ beat });

    const d = dragRef.current;
    if (!d) return;
    if (d.loop) {
      if (Math.abs(bar - d.startBar) >= 1) d.moved = true;
      if (d.moved) setMarquee({ a: Math.min(d.startBar, bar), b: Math.max(d.startBar, bar) });
    } else {
      seekScrub(beat);
    }
  };
  const laneUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    setMarquee(null);
    setScrubbing(false);
    if (!d) return;
    if (d.loop && d.moved) {
      const bar = barAt(e.clientX);
      p.onLoopCreate(Math.min(d.startBar, bar), Math.max(d.startBar, bar));
      return;
    }
    flushScrub();
    p.onSeekBeat(snapBeat(beatAt(e.clientX)));
  };
  const laneCancel = () => {
    dragRef.current = null;
    setMarquee(null);
    setScrubbing(false);
    flushScrub();
  };
  const laneKey = (e: React.KeyboardEvent) => {
    let next: number | null = null;
    const step = e.shiftKey ? bpb : 1;
    const at = clamp(getPosRef.current?.() ?? p.pos, 0, maxBeat);
    if (e.key === "ArrowLeft") next = at - step;
    else if (e.key === "ArrowRight") next = at + step;
    else if (e.key === "PageDown") next = at - bpb;
    else if (e.key === "PageUp") next = at + bpb;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = maxBeat;
    if (next === null) return;
    e.preventDefault();
    flushScrub();
    p.onSeekBeat(clamp(snapBeat(next), 0, maxBeat));
  };

  const zoom = (f: number) => {
    setZoomTouched(true);
    setPpb((v) => clamp(v * f, MIN_PPB, MAX_PPB));
  };

  const loopL = p.loop ? p.loop.a * bpb * ppb : 0;
  const loopR = p.loop ? (p.loop.b + 1) * bpb * ppb : 0;
  const hoverX = hover ? clamp(hover.beat * ppb, 0, innerW) : 0;
  const hoverLabel = hover
    ? `Bar ${Math.floor(hover.beat / bpb) + 1} · Beat ${Math.floor(hover.beat % bpb) + 1} · ${fmt((hover.beat * 60) / p.bpm)}`
    : "";
  const curBar = clamp(Math.floor(p.pos / bpb), 0, Math.max(0, p.bars - 1));
  const curBeat = clamp(Math.floor(p.pos % bpb) + 1, 1, Math.round(bpb));
  const showBarNums = ppb >= 2.4;
  const labelEvery = pxPerBar >= 48 ? 1 : pxPerBar >= 40 ? 2 : 4;
  const showChordNames = ppb >= 11.5;
  const showBeatGrid = ppb >= 13;
  const keyMarks = p.keyMarks ?? [];
  const tempoMarks = p.tempoMarks ?? [];
  const showKeyBands = keyMarks.length > 1;

  // Stagger chord-change labels across two rows so neighbours never collide.
  const chordRows: { x: number; beat: number; name: string; row: number; end: boolean; on: boolean }[] = [];
  {
    let row = 0;
    let lastX = -Infinity;
    let activeIdx = -1;
    p.chordMarks.forEach((m, i) => { if (m.beat <= p.pos + 1e-6) activeIdx = i; });
    p.chordMarks.forEach((m, i) => {
      const x = m.beat * ppb;
      if (x - lastX < 34 && showChordNames) { row = row === 0 ? 1 : 0; }
      chordRows.push({ x, beat: m.beat, name: m.name, row, end: x > innerW - 44, on: i === activeIdx });
      lastX = x;
    });
  }
  // "Beat 3.5" reads better than "beat 3.5 index of the song".
  const beatInSongText = (beat: number) => {
    const inBar = beat % bpb + 1;
    return Number.isInteger(inBar) ? String(inBar) : inBar.toFixed(1);
  };

  const waveSvg = (cls: string) => (
    <svg className={cls} width={innerW} height="100%" viewBox={`0 0 ${waveCols} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path d={wavePath} />
    </svg>
  );

  return (
    <div className="seekbar" aria-label="Timeline" data-wave={usingRealWave ? "audio" : "preview"}>
      <div className="sb-scroll" ref={scrollRef}>
        <div className="sb-inner" style={{ width: innerW }}>
          {/* labelled section blocks */}
          <div className="sb-secs">
            {p.sectionsReady ? p.sections.map((s) => {
              const active = !!p.loop && p.loop.a === s.start && p.loop.b === s.start + s.len - 1;
              return (
                <button key={s.name + s.start} type="button"
                  className={`sb-sec ${active ? "on" : ""}`}
                  style={{ left: s.start * bpb * ppb, width: Math.max(10, s.len * bpb * ppb - 3), ["--tone" as any]: SECTION_TONE[s.name] ?? "#888" }}
                  onClick={(e) => { e.stopPropagation(); p.onSectionLoop(s); }}
                  title={`${s.name} · bars ${s.start + 1}–${s.start + s.len} — click to loop`}>
                  <i /><span>{s.name}</span>
                </button>
              );
            }) : (
              <span className="sb-sec-pending">{p.sectionsPending === false ? "No sections detected" : "Labelling sections…"}</span>
            )}
          </div>

          {/* track lane: waveform, markers, loops, playhead, seek surface */}
          <div className={`sb-lane ${scrubbing ? "scrubbing" : ""}`} role="slider" tabIndex={0}
            aria-label="Timeline scrubber" aria-valuemin={1} aria-valuemax={Math.max(1, p.bars)}
            aria-valuenow={curBar + 1} aria-valuetext={`Bar ${curBar + 1} of ${p.bars}, beat ${curBeat}`}
            onKeyDown={laneKey}
            title="Click or drag to seek · Shift-drag across bars to create a loop · Arrow keys move a beat, Shift+Arrow a bar"
            onPointerDown={laneDown} onPointerMove={laneMove} onPointerUp={laneUp}
            onPointerCancel={laneCancel} onPointerLeave={() => setHover(null)}>
            {/* waveform aligned to the beat grid: dim full song + bright played region */}
            <div className={`sb-wave sb-wave-base ${usingRealWave ? "live" : "preview"}`}>{waveSvg("sb-wave-svg")}</div>
            <div ref={playedRef} className={`sb-wave sb-wave-played ${usingRealWave ? "live" : "preview"}`} style={{ width: headX }}>
              {waveSvg("sb-wave-svg")}
            </div>
            {/* key regions: shaded bands + change markers where the key modulates */}
            {showKeyBands && keyMarks.map((k, i) => {
              const x = Math.max(0, k.startBeat) * ppb;
              const w = Math.max(2, Math.min(p.total, k.endBeat) * ppb - x);
              return (
                <div key={`key${i}`} className={`sb-key ${i === 0 ? "first" : "change"}`}
                  style={{ left: x, width: w }}
                  title={`Key: ${k.label} · bar ${Math.floor(k.startBeat / bpb) + 1}`}>
                  {i > 0 && w >= 46 && <span>{k.label}</span>}
                </div>
              );
            })}
            {/* beat grid (zoomed in) */}
            {showBeatGrid && Array.from({ length: Math.ceil(p.total) }, (_, b) => (
              b % bpb !== 0 && Math.abs(b / bpb - Math.round(b / bpb)) > 1e-3
                ? <div key={`beat${b}`} className="sb-beatline" style={{ left: b * ppb }} /> : null
            ))}
            {/* bar separators + numbers */}
            {Array.from({ length: p.bars }, (_, i) => (
              <div key={i} className="sb-barline" style={{ left: i * pxPerBar }}>
                {showBarNums && i % labelEvery === 0 && <span>{i + 1}</span>}
              </div>
            ))}
            <div className="sb-barline end" style={{ left: p.bars * pxPerBar }} />
            {/* tempo changes */}
            {tempoMarks.length > 1 && tempoMarks.slice(1).map((t, i) => (
              <div key={`tempo${i}`} className="sb-tempo" style={{ left: t.beat * ppb }}
                title={`Tempo change: ${Math.round(t.bpm)} bpm`}>
                <i />{t.beat * ppb >= 26 && <span>{Math.round(t.bpm)}</span>}
              </div>
            ))}

            {/* chord changes — labelled, staggered */}
            {chordRows.map((c, i) => (
              <span key={i} className={`sb-chord r${c.row} ${showChordNames ? "" : "dot"} ${c.end ? "end" : ""} ${c.on ? "on" : ""}`}
                style={{ left: c.x }} title={`${c.name} · bar ${Math.floor(c.beat / bpb) + 1} · beat ${beatInSongText(c.beat)}`}>
                {showChordNames ? c.name : <i />}
              </span>
            ))}

            {/* saved loops */}
            {p.named.map((n) => {
              const x = ((n.a + n.b + 1) / 2) * bpb * ppb;
              const w = Math.max(14, (n.b - n.a + 1) * bpb * ppb);
              // Only show the name when the loop span is wide enough for it;
              // otherwise a compact diamond marker keeps neighbouring labels clear.
              const showText = ppb >= 3 && w >= 24 + n.name.length * 5.4;
              return (
                <button key={n.id} type="button" className={`sb-saved ${showText ? "" : "dot"}`}
                  style={{ left: x, maxWidth: w }}
                  title={`Loop “${n.name}” · bars ${n.a + 1}–${n.b + 1} — click to load`}
                  aria-label={`Loop ${n.name}, bars ${n.a + 1} to ${n.b + 1}`}
                  onClick={(e) => { e.stopPropagation(); p.onLoadLoop(n); }}>
                  <i />{showText && <span>{n.name}</span>}
                </button>
              );
            })}

            {/* marquee preview while shift-dragging a new loop */}
            {marquee && (
              <div className="sb-loop preview" style={{ left: marquee.a * pxPerBar, width: (marquee.b - marquee.a + 1) * pxPerBar }}>
                <span className="sb-marquee-tag">Bars {marquee.a + 1}–{marquee.b + 1}</span>
              </div>
            )}

            {/* active loop region + draggable edges */}
            {p.loop && (
              <div className={`sb-loop ${p.loopOn ? "on" : ""} ${marquee ? "dim" : ""}`} style={{ left: loopL, width: Math.max(4, loopR - loopL) }}>
                <button type="button" className="sb-handle a" style={{ left: 0 }} aria-label={`Drag loop start (bar ${p.loop.a + 1})`}
                  onPointerDown={startHandleDrag("a")} title={`A · bar ${p.loop.a + 1} — drag to adjust`} />
                <button type="button" className="sb-handle b" style={{ left: "100%" }} aria-label={`Drag loop end (bar ${p.loop.b + 1})`}
                  onPointerDown={startHandleDrag("b")} title={`B · bar ${p.loop.b + 1} — drag to adjust`} />
              </div>
            )}

            {/* hover playhead preview */}
            {hover && <div className="sb-hover" style={{ left: hoverX }} aria-hidden="true" />}
            {/* playhead */}
            <div className="sb-head" ref={headRef} style={{ transform: `translate3d(${headX}px,0,0)` }} />
          </div>

          {hover && innerW > 140 && (
            <div className="sb-tip" style={{ left: clamp(hoverX, 70, innerW - 70) }}>{hoverLabel}</div>
          )}
        </div>
      </div>

      {/* transport readout + zoom + follow controls */}
      <div className="sb-bar">
        <span className="sb-time">{fmt((p.pos * 60) / p.bpm)} / {fmt((p.total * 60) / p.bpm)}</span>
        <span className="sb-pos" aria-live="off">Bar {curBar + 1}<small>/{p.bars}</small> · Beat {curBeat}</span>
        {p.loop && <span className="sb-loop-tag" title="Active loop range">A–B {p.loop.a + 1}–{p.loop.b + 1}{p.loopOn ? "" : " (off)"}</span>}
        <span className="sb-bar-end">
          {p.onToggleFollow && (
            <button type="button" className={`sb-follow ${p.follow ? "on" : ""}`} onClick={p.onToggleFollow}
              aria-pressed={p.follow} title="Keep the playhead scrolled into view">
              <Icon name="focus" size={11} /><span>Follow</span>
            </button>
          )}
          <span className="sb-zoom">
            <button type="button" onClick={() => zoom(1 / 1.4)} aria-label="Zoom out" title="Zoom out"><Icon name="minus" size={12} /></button>
            <button type="button" className="sb-fit" onClick={() => { setZoomTouched(false); setPpb(fitPpb()); }} title="Fit whole song">Fit</button>
            <button type="button" onClick={() => zoom(1.4)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" size={12} /></button>
          </span>
        </span>
      </div>
    </div>
  );
}
