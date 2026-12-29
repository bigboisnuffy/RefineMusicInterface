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
  chordMarks: ChordMark[];
  bpm: number;
  follow: boolean;
  onSeekBeat: (beat: number) => void;
  onLoopDrag: (end: "a" | "b", bar: number) => void;
  onLoadLoop: (n: NamedLoop) => void;
};

const MIN_PPB = 8;
const MAX_PPB = 64;

export default function SeekBar(p: Props) {
  const [ppb, setPpb] = useState(18); // pixels per beat
  const [hover, setHover] = useState<{ x: number; label: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<"a" | "b" | null>(null);
  const scrubbing = useRef(false);
  const innerW = p.total * ppb;
  const pxPerBar = ppb * 4;

  const beatAt = (clientX: number) => {
    const inner = scrollRef.current?.firstElementChild as HTMLElement | null;
    if (!inner) return 0;
    const r = inner.getBoundingClientRect();
    return clamp(Math.floor(((clientX - r.left) / ppb)), 0, p.total - 0.01);
  };

  const seekFromEvent = (e: React.PointerEvent) => {
    p.onSeekBeat(beatAt(e.clientX));
  };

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
    dragRef.current = end;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const beat = beatAt(ev.clientX);
      p.onLoopDrag(end, Math.floor(beat / 4));
    };
    const up = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setPpb((v) => clamp(v * (e.deltaY < 0 ? 1.2 : 1 / 1.2), MIN_PPB, MAX_PPB));
  };

  const loopL = p.loop ? p.loop.a * 4 * ppb : 0;
  const loopR = p.loop ? (p.loop.b + 1) * 4 * ppb : 0;
  const headX = (p.pos / p.total) * innerW;

  return (
    <div className="seekbar" aria-label="Timeline">
      <div className="sb-tools">
        <span className="sb-tools-label">Timeline</span>
        <span className="sb-zoom">
          <button type="button" onClick={() => setPpb((v) => clamp(v / 1.4, MIN_PPB, MAX_PPB))} aria-label="Zoom out"><Icon name="minus" size={12} /></button>
          <button type="button" className="sb-fit" onClick={() => {
            const sc = scrollRef.current;
            if (sc) setPpb(clamp(sc.clientWidth / p.total, MIN_PPB, MAX_PPB));
          }} title="Fit song to width">Fit</button>
          <button type="button" onClick={() => setPpb((v) => clamp(v * 1.4, MIN_PPB, MAX_PPB))} aria-label="Zoom in"><Icon name="plus" size={12} /></button>
        </span>
        <span className="sb-hint">{p.follow ? "Following playhead" : "Scroll to browse"} · Ctrl+scroll to zoom</span>
      </div>

      <div className="sb-scroll" ref={scrollRef} onWheel={onWheel}>
        <div className="sb-inner" style={{ width: innerW }}>
          {/* section colours */}
          {p.sectionsReady && p.sections.map((s) => (
            <i key={s.name + s.start} className="sb-sec" style={{
              left: s.start * 4 * ppb, width: s.len * 4 * ppb, ["--tone" as any]: SECTION_TONE[s.name] ?? "#888",
            }} title={`${s.name} · bars ${s.start + 1}–${s.start + s.len}`} />
          ))}

          {/* bar ticks + numbers */}
          {Array.from({ length: p.bars }, (_, i) => (
            <i key={i} className={`sb-tick ${i % 4 === 0 ? "strong" : ""}`} style={{ left: i * pxPerBar }}>
              {i % 4 === 0 && ppb >= 20 && <span>{i + 1}</span>}
            </i>
          ))}

          {/* chord-change markers */}
          {p.chordMarks.map((m) => (
            <span key={m.beat} className="sb-chord" style={{ left: m.beat * ppb }} title={`${m.name} · beat ${m.beat + 1}`}>
              <i />{ppb >= 26 && <span>{m.name}</span>}
            </span>
          ))}

          {/* seek surface sits under the interactive markers */}
          <div className="sb-lane" onPointerDown={(e) => { scrubbing.current = true; seekFromEvent(e); }}
            onPointerMove={(e) => {
              const inner = scrollRef.current?.firstElementChild as HTMLElement | null;
              if (!inner) return;
              const r = inner.getBoundingClientRect();
              const beat = clamp(((e.clientX - r.left) / ppb), 0, p.total - 0.01);
              const bar = Math.floor(beat / 4);
              setHover({ x: e.clientX - r.left + (scrollRef.current?.scrollLeft ?? 0), label: `Bar ${bar + 1} · ${fmt((beat * 60) / p.bpm)}` });
              if (scrubbing.current) p.onSeekBeat(Math.floor(beat));
            }}
            onPointerUp={() => { scrubbing.current = false; }}
            onPointerLeave={() => { scrubbing.current = false; setHover(null); }} />

          {/* saved loop markers */}
          {p.named.map((n) => {
            const x = ((n.a + n.b + 1) / 2) * 4 * ppb;
            return (
              <button key={n.id} type="button" className="sb-saved" style={{ left: x }} title={`Loop “${n.name}” · bars ${n.a + 1}–${n.b + 1}`}
                onClick={(e) => { e.stopPropagation(); p.onLoadLoop(n); }}>
                <i /><span>{ppb >= 30 ? n.name : ""}</span>
              </button>
            );
          })}

          {/* active loop region + draggable A/B */}
          {p.loop && (
            <div className={`sb-loop ${p.loopOn ? "on" : ""}`} style={{ left: loopL, width: Math.max(4, loopR - loopL) }}>
              <button type="button" className="sb-handle a" style={{ left: 0 }} aria-label="Drag loop start"
                onPointerDown={startHandleDrag("a")} title={`A · bar ${p.loop.a + 1} — drag`} />
              <button type="button" className="sb-handle b" style={{ left: "100%" }} aria-label="Drag loop end"
                onPointerDown={startHandleDrag("b")} title={`B · bar ${p.loop.b + 1} — drag`} />
            </div>
          )}

          {/* playhead */}
          <div className="sb-head" ref={headRef} style={{ left: headX }} />

          {hover && (
            <div className="sb-tip" style={{ left: clamp(hover.x, 40, innerW - 40) }}>{hover.label}</div>
          )}
        </div>
      </div>
    </div>
  );
}
