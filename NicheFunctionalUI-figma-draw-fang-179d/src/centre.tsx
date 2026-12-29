import { useEffect, useRef } from "react";
import type { Bar } from "./song";
import { chordBass, chordRoot, chordTones } from "./theory";
import { clamp, fmt } from "./workbench";
import { Icon } from "./ui";

export type RollEvent = { start: number; end: number; name: string; bar: number; cell: number };

const PPB = 10; // pixels per beat
const ROW_H = 15;
const RULER = 18;
const GUTTER = 30; // pitch-label column
const LO_M = 48; // C3 — bass octave
const HI_M = 71; // B4 — chord octave
const ROWS = HI_M - LO_M + 1;

/* Piano roll built from the chord chart: every chord's tones are drawn as
   sustained blocks. Full note transcription (Basic Pitch) is still pending,
   so this is a harmonic view, not a performance capture. */
export function PianoRoll({ events, disp, pos, total, bpm, onSeekBeat, follow }: {
  events: RollEvent[];
  disp: (name: string) => string;
  pos: number;
  total: number;
  bpm: number;
  onSeekBeat: (beat: number) => void;
  follow: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const scrubbing = useRef(false);
  const innerW = GUTTER + total * PPB;
  const innerH = RULER + ROWS * ROW_H;
  const xOf = (beat: number) => GUTTER + beat * PPB;

  const beatAt = (clientX: number) => {
    const inner = scrollRef.current?.firstElementChild as HTMLElement | null;
    if (!inner) return 0;
    const r = inner.getBoundingClientRect();
    return clamp(Math.floor((clientX - r.left - GUTTER) / PPB), 0, total - 0.01);
  };

  useEffect(() => {
    const sc = scrollRef.current;
    const head = headRef.current;
    if (!sc || !head || !follow) return;
    const x = head.offsetLeft;
    if (x < sc.scrollLeft + 60 || x > sc.scrollLeft + sc.clientWidth - 60) {
      sc.scrollTo({ left: clamp(x - sc.clientWidth / 3, 0, sc.scrollWidth - sc.clientWidth), behavior: "smooth" });
    }
  }, [pos, follow]);

  const curBeat = Math.floor(pos);
  const curName = events.find((e) => e.start <= pos && pos < e.end)?.name;

  return (
    <div className="roll" aria-label="Piano roll">
      <div className="roll-note">
        <Icon name="info" size={12} />Harmonic view — blocks are the chord tones from the chart. Note-by-note transcription arrives with Basic Pitch.
      </div>
      <div className="roll-scroll" ref={scrollRef}>
        <div className="roll-inner" style={{ width: innerW, height: innerH }}
          onPointerDown={(e) => {
            scrubbing.current = true;
            onSeekBeat(Math.floor(beatAt(e.clientX)));
          }}
          onPointerMove={(e) => { if (scrubbing.current) onSeekBeat(Math.floor(beatAt(e.clientX))); }}
          onPointerUp={() => { scrubbing.current = false; }}
          onPointerLeave={() => { scrubbing.current = false; }}>

          {/* pitch labels */}
          {Array.from({ length: ROWS }, (_, i) => {
            const m = LO_M + i;
            const pc = m % 12;
            return (
              <span key={m} className={`roll-pc ${pc === 0 ? "c" : ""}`}
                style={{ top: RULER + i * ROW_H + ROW_H / 2 }}>
                {pc === 0 ? `C${Math.floor(m / 12 - 1)}` : ""}
              </span>
            );
          })}

          {/* bar ruler */}
          <div className="roll-ruler">
            {Array.from({ length: Math.ceil(total / 4) }, (_, b) => (
              <span key={b} className="roll-barno" style={{ left: xOf(b * 4) }}>{b + 1}</span>
            ))}
          </div>

          {/* bar grid lines */}
          {Array.from({ length: Math.ceil(total / 4) }, (_, b) => (
            <i key={b} className="roll-grid" style={{ left: xOf(b * 4) }} />
          ))}

          {/* chord tone blocks */}
          {events.map((ev) => {
            const name = disp(ev.name);
            const pcs = chordTones(name);
            const root = chordRoot(name);
            const bass = chordBass(name);
            const hot = curBeat >= ev.start && curBeat < ev.end;
            const w = Math.max(3, (ev.end - ev.start) * PPB - 1.5);
            const x = xOf(ev.start);
            const cells: { midi: number; cls: string }[] = [];
            pcs.forEach((pc) => {
              cells.push({ midi: 60 + pc, cls: pc === root ? "root" : pc === bass ? "bass" : "" });
              // bass note also sounds an octave down
              if (pc === bass) cells.push({ midi: 48 + pc, cls: "basslow" });
            });
            return cells.map((c, i) => (
              <div key={`${ev.start}-${i}`} className={`roll-block ${c.cls} ${hot ? "hot" : ""}`}
                style={{ left: x, width: w, top: RULER + (HI_M - c.midi) * ROW_H + 1, height: ROW_H - 2 }}
                title={`${name} · bar ${ev.bar + 1}`} />
            ));
          })}

          {/* playhead */}
          <div className="roll-head" ref={headRef} style={{ left: xOf(pos) }} />
        </div>
      </div>
      <div className="roll-foot">
        <span>{curName ? disp(curName) : "—"}</span>
        <span>{fmt((pos * 60) / bpm)}</span>
      </div>
    </div>
  );
}

/* Lyrics pane — one row per bar, aligned to the chart. Word-level timing is
   still pending (Whisper), so alignment is per bar, not per syllable. */
export function LyricsPane({ bars, curBar, lyricsReady, onSeekBar }: {
  bars: Bar[];
  curBar: number;
  lyricsReady: boolean;
  onSeekBar: (bar: number) => void;
}) {
  return (
    <div className="lyrics-pane" aria-label="Lyrics">
      <div className="lyrics-note">
        <Icon name="info" size={12} />
        {lyricsReady
          ? "Lyrics aligned per bar — word-level timing arrives with Whisper."
          : "Lyrics analysis still running — showing the bundled per-bar lyrics."}
      </div>
      <div className="lyrics-list">
        {bars.map((b, i) => (
          <button type="button" key={i} className={`lyric-row ${i === curBar ? "cur" : ""}`}
            onClick={() => onSeekBar(i)}>
            <span className="lyric-bar">{String(i + 1).padStart(2, "0")}</span>
            <span className="lyric-chords">{b.cells.map((c) => c.name).join("  /  ")}</span>
            <span className="lyric-text">{b.lyric ?? ""}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
