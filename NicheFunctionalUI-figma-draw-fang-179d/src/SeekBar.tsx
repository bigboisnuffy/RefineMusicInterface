import { useEffect, useRef, useState } from "react";
import { SECTION_TONE, type Section } from "./song";
import { clamp, fmt, type NamedLoop } from "./workbench";
import { Icon } from "./ui";

export type ChordMark = { beat: number; name: string };

type Props = {
  bars: number;
  total: number; // beats
  pos: number; // beats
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
  bpm: number;
  follow: boolean;
  onSeekBeat: (beat: number) => void;
  onLoopDrag: (end: "a" | "b", bar: number) => void;
  onLoopCreate: (a: number, b: number) => void;
  onLoadLoop: (n: NamedLoop) => void;
  onSectionLoop: (s: Section) => void;
};

const MIN_PPB = 6;
const MAX_PPB = 80;
const FIT_PAD = 8;

export default function SeekBar(p: Props) {
  const [ppb, setPpb] = useState(10);
  const [zoomTouched, setZoomTouched] = useState(false);
  const [hover, setHover] = useState<{ x: number; label: string } | null>(null);
  const [marquee, setMarquee] = useState<{ a: number; b: number } | null>(null);
  const dragRef = useRef<{ startBar: number; moved: boolean } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const innerW = p.total * ppb;
  const pxPerBar = ppb * 4;

  // Whole song fits the track by default; zooming is opt-in.
  const fitPpb = () => {
    const sc = scrollRef.current;
    if (!sc || !p.total) return 10;
    return clamp((sc.clientWidth - FIT_PAD) / p.total, MIN_PPB, MAX_PPB);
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
    return clamp(Math.floor(((clientX - r.left) / ppb)), 0, p.total - 0.01);
  };
  const barAt = (clientX: number) => clamp(Math.floor(beatAt(clientX) / 4), 0, p.bars - 1);

  // keep the playhead inside the visible scroll window while following
  useEffect(() => {
    const sc = scrollRef.current;
    const head = headRef.current;
    if (!sc || !head || !p.follow) return;
    const x = head.offsetLeft;
    if (x < sc.scrollLeft + 60 || x > sc.scrollLeft + sc.clientWidth - 60) {
      sc.scrollTo({ left: clamp(x - sc.clientWidth / 3, 0, sc.scrollWidth - sc.clientWidth), behavior: "smooth" });
    }
  }, [p.pos, p.follow]);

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

  // Lane drag: click seeks, drag across bars creates a loop (snapped to bars).
  const laneDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const bar = barAt(e.clientX);
    dragRef.current = { startBar: bar, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const laneMove = (e: React.PointerEvent) => {
    const inner = scrollRef.current?.firstElementChild as HTMLElement | null;
    if (!inner) return;
    const r = inner.getBoundingClientRect();
    const beat = clamp(((e.clientX - r.left) / ppb), 0, p.total - 0.01);
    const bar = Math.floor(beat / 4);
    setHover({ x: e.clientX - r.left + (scrollRef.current?.scrollLeft ?? 0), label: `Bar ${bar + 1} · ${fmt((beat * 60) / p.bpm)}` });

    const d = dragRef.current;
    if (d) {
      if (Math.abs(bar - d.startBar) >= 1) d.moved = true;
      if (d.moved) setMarquee({ a: Math.min(d.startBar, bar), b: Math.max(d.startBar, bar) });
      return;
    }
  };
  const laneUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    setMarquee(null);
    if (!d) return;
    if (d.moved) {
      const bar = barAt(e.clientX);
      p.onLoopCreate(Math.min(d.startBar, bar), Math.max(d.startBar, bar));
    } else {
      p.onSeekBeat(beatAt(e.clientX));
    }
  };

  const zoom = (f: number) => {
    setZoomTouched(true);
    setPpb((v) => clamp(v * f, MIN_PPB, MAX_PPB));
  };

  const loopL = p.loop ? p.loop.a * 4 * ppb : 0;
  const loopR = p.loop ? (p.loop.b + 1) * 4 * ppb : 0;
  const headX = (p.pos / p.total) * innerW;
  const showBarNums = ppb >= 7;
  const showChordNames = ppb >= 14;

  // Stagger chord-change labels across two rows so neighbours never collide.
  const chordRows: { x: number; name: string; row: number }[] = [];
  {
    let row = 0;
    let lastX = -Infinity;
    for (const m of p.chordMarks) {
      const x = m.beat * ppb;
      if (x - lastX < 34 && showChordNames) { row = row === 0 ? 1 : 0; }
      chordRows.push({ x, name: m.name, row });
      lastX = x;
    }
  }

  return (
    <div className="seekbar" aria-label="Timeline">
      <div className="sb-scroll" ref={scrollRef}>
        <div className="sb-inner" style={{ width: innerW }}>
          {/* labelled section blocks */}
          <div className="sb-secs">
            {p.sectionsReady ? p.sections.map((s) => {
              const active = !!p.loop && p.loop.a === s.start && p.loop.b === s.start + s.len - 1;
              return (
                <button key={s.name + s.start} type="button"
                  className={`sb-sec ${active ? "on" : ""}`}
                  style={{ left: s.start * 4 * ppb, width: Math.max(10, s.len * 4 * ppb - 3), ["--tone" as any]: SECTION_TONE[s.name] ?? "#888" }}
                  onClick={(e) => { e.stopPropagation(); p.onSectionLoop(s); }}
                  title={`${s.name} · bars ${s.start + 1}–${s.start + s.len} — click to loop`}>
                  <i /><span>{s.name}</span>
                </button>
              );
            }) : (
              <span className="sb-sec-pending">{p.sectionsPending === false ? "No sections detected" : "Labelling sections…"}</span>
            )}
          </div>

          {/* track lane: markers, loops, playhead, seek surface */}
          <div className="sb-lane" onPointerDown={laneDown} onPointerMove={laneMove} onPointerUp={laneUp} onPointerLeave={() => setHover(null)}>
            {/* real-audio waveform, only once decoded audio exists */}
            {p.wave && p.wave.length > 0 && (
              <div className="sb-wave" aria-hidden="true">
                {p.wave.map((v, i) => <i key={i} style={{ height: `${Math.max(6, v * 100)}%` }} />)}
              </div>
            )}
            {/* bar separators + numbers */}
            {Array.from({ length: p.bars }, (_, i) => (
              <div key={i} className="sb-barline" style={{ left: i * pxPerBar }}>
                {showBarNums && (i % 4 === 0 || ppb >= 16) && <span>{i + 1}</span>}
              </div>
            ))}
            <div className="sb-barline end" style={{ left: p.bars * pxPerBar }} />

            {/* chord changes — labelled, staggered */}
            {chordRows.map((c, i) => (
              <span key={i} className={`sb-chord r${c.row} ${showChordNames ? "" : "dot"}`}
                style={{ left: c.x }} title={`${c.name} · beat ${Math.round(c.x / ppb) + 1}`}>
                {showChordNames ? c.name : <i />}
              </span>
            ))}

            {/* saved loops */}
            {p.named.map((n) => {
              const x = ((n.a + n.b + 1) / 2) * 4 * ppb;
              const w = Math.max(14, (n.b - n.a + 1) * 4 * ppb);
              return (
                <button key={n.id} type="button" className="sb-saved" style={{ left: x, maxWidth: w }}
                  title={`Loop “${n.name}” · bars ${n.a + 1}–${n.b + 1} — click to load`}
                  onClick={(e) => { e.stopPropagation(); p.onLoadLoop(n); }}>
                  <i /><span>{n.name}</span>
                </button>
              );
            })}

            {/* marquee preview while dragging a new loop */}
            {marquee && (
              <div className="sb-loop preview" style={{ left: marquee.a * pxPerBar, width: (marquee.b - marquee.a + 1) * pxPerBar }}>
                <span className="sb-marquee-tag">Bars {marquee.a + 1}–{marquee.b + 1}</span>
              </div>
            )}

            {/* active loop region + draggable edges */}
            {p.loop && (
              <div className={`sb-loop ${p.loopOn ? "on" : ""} ${marquee ? "dim" : ""}`} style={{ left: loopL, width: Math.max(4, loopR - loopL) }}>
                <button type="button" className="sb-handle a" style={{ left: 0 }} aria-label="Drag loop start"
                  onPointerDown={startHandleDrag("a")} title={`A · bar ${p.loop.a + 1} — drag to adjust`} />
                <button type="button" className="sb-handle b" style={{ left: "100%" }} aria-label="Drag loop end"
                  onPointerDown={startHandleDrag("b")} title={`B · bar ${p.loop.b + 1} — drag to adjust`} />
              </div>
            )}

            {/* playhead */}
            <div className="sb-head" ref={headRef} style={{ left: headX }} />
          </div>

          {hover && (
            <div className="sb-tip" style={{ left: clamp(hover.x, 44, innerW - 44) }}>{hover.label}</div>
          )}
        </div>
      </div>

      {/* zoom + follow controls */}
      <div className="sb-bar">
        <span className="sb-time">{fmt((p.pos * 60) / p.bpm)} / {fmt((p.total * 60) / p.bpm)}</span>
        <span className="sb-zoom">
          <button type="button" onClick={() => zoom(1 / 1.4)} aria-label="Zoom out"><Icon name="minus" size={12} /></button>
          <button type="button" className="sb-fit" onClick={() => { setZoomTouched(false); setPpb(fitPpb()); }} title="Fit whole song">Fit</button>
          <button type="button" onClick={() => zoom(1.4)} aria-label="Zoom in"><Icon name="plus" size={12} /></button>
        </span>
      </div>
    </div>
  );
}
