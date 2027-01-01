import { useEffect, useRef } from "react";
import type { Bar } from "./song";
import { chordBass, chordRoot, chordTones, midiName } from "./theory";
import { beatAtSecGrid, secAtBeatGrid, type NoteEvent } from "./analysis";
import { clamp, fmt } from "./workbench";
import { Icon } from "./ui";

export type RollEvent = { start: number; end: number; name: string; bar: number; cell: number };

const PPB = 11; // pixels per beat
const ROW_H = 16;
const RULER = 20;
const GUTTER = 34; // pitch-label column
const LO_M = 48; // C3 — bass octave
const HI_M = 71; // B4 — chord octave
const ROWS = HI_M - LO_M + 1;
const BLACK_PC = new Set([1, 3, 6, 8, 10]);

/* Piano roll: the chord chart's tones are drawn as a faint harmonic guide,
   and — once the Basic Pitch step has run — the actually detected notes are
   drawn on top as solid blocks, so you can see at a glance where the
   transcription agrees with the chart. */
export function PianoRoll({ events, disp, pos, total, bpm, onSeekBeat, follow, notes, noteShift = 0, beatTimes, beatsPerBar = 4, notesEngine }: {
  events: RollEvent[];
  disp: (name: string) => string;
  pos: number;
  total: number;
  bpm: number;
  onSeekBeat: (beat: number) => void;
  follow: boolean;
  /** Transcribed notes (song seconds); shifted by `noteShift` semitones to match the chart view. */
  notes?: NoteEvent[] | null;
  noteShift?: number;
  /** Detected beat times (song seconds per beat) — maps note times onto the beat grid. */
  beatTimes?: number[] | null;
  /** Beats per bar from the detected meter (default 4). */
  beatsPerBar?: number;
  /** Which transcription engine produced the notes (Basic Pitch / built-in). */
  notesEngine?: string | null;
}) {
  const bpb = Math.max(1, Math.round(beatsPerBar));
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

  // Detected notes -> beat coordinates. `noteShift` transposes them the same
  // way the chart does, so the two layers stay comparable.
  const realNotes = notes?.length
    ? notes
        .map((n) => ({
          b0: beatAtSecGrid(n.start, beatTimes, bpm),
          b1: beatAtSecGrid(n.end, beatTimes, bpm),
          midi: n.pitch + noteShift,
          amp: n.amp,
        }))
        .filter((n) => n.b1 > n.b0 && n.midi >= LO_M && n.midi <= HI_M)
    : [];

  return (
    <div className="roll" aria-label="Piano roll">
      <div className="roll-note">
        <Icon name="info" size={12} />
        {realNotes.length
          ? `Green blocks are the transcribed notes${notesEngine ? ` (${notesEngine})` : ""}; faint blocks are the chord tones from the chart.`
          : "Chord tones from the chart — run the Notes step in Analysis to overlay the transcribed notes."}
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

          {/* black-key row shading */}
          {Array.from({ length: ROWS }, (_, i) => {
            const m = LO_M + i;
            return BLACK_PC.has(m % 12) ? (
              <i key={m} className="roll-keydark" style={{ top: RULER + i * ROW_H, height: ROW_H }} />
            ) : null;
          })}

          {/* pitch labels: every row shows its note name, C rows add the octave */}
          {Array.from({ length: ROWS }, (_, i) => {
            const m = LO_M + i;
            const pc = ((m % 12) + 12) % 12;
            const name = midiName(m);
            return (
              <span key={m} className={`roll-pc ${pc === 0 ? "c" : ""}`}
                style={{ top: RULER + i * ROW_H + ROW_H / 2 }}
                title={name}>
                {pc === 0 ? `C${Math.floor(m / 12 - 1)}` : name.slice(0, -1)}
              </span>
            );
          })}

          {/* bar ruler */}
          <div className="roll-ruler">
            {Array.from({ length: Math.ceil(total / bpb) }, (_, b) => (
              <span key={b} className="roll-barno" style={{ left: xOf(b * bpb) }}>{b + 1}</span>
            ))}
          </div>

          {/* beat grid lines (faint) + bar lines (strong) */}
          {Array.from({ length: Math.ceil(total) }, (_, b) => (
            <i key={b} className={`roll-gridbeat ${b % bpb === 0 ? "bar" : ""}`} style={{ left: xOf(b) }} />
          ))}

          {/* chord tone guide blocks (faint harmonic bed) */}
          {events.map((ev) => {
            const name = disp(ev.name);
            const pcs = chordTones(name);
            const root = chordRoot(name);
            const bass = chordBass(name);
            const hot = curBeat >= ev.start && curBeat < ev.end;
            const w = Math.max(3, (ev.end - ev.start) * PPB - 2);
            const x = xOf(ev.start);
            const cells: { midi: number; cls: string }[] = [];
            pcs.forEach((pc) => {
              cells.push({ midi: 60 + pc, cls: pc === root ? "root" : pc === bass ? "bass" : "" });
              // bass note also sounds an octave down
              if (pc === bass) cells.push({ midi: 48 + pc, cls: "basslow" });
            });
            return cells.map((c, i) => (
              <div key={`${ev.start}-${i}`} className={`roll-block chord ${c.cls} ${hot ? "hot" : ""}`}
                style={{ left: x, width: w, top: RULER + (HI_M - c.midi) * ROW_H + 2, height: ROW_H - 4 }}
                title={`${name} · bar ${ev.bar + 1}`} />
            ));
          })}

          {/* detected notes (Basic Pitch) */}
          {realNotes.map((n, i) => {
            const w = Math.max(3, (n.b1 - n.b0) * PPB - 1);
            const hot = pos >= n.b0 && pos < n.b1;
            return (
              <div key={`n${i}`} className={`roll-block real ${hot ? "hot" : ""}`}
                style={{
                  left: xOf(n.b0), width: w,
                  top: RULER + (HI_M - n.midi) * ROW_H + 1.5, height: ROW_H - 3,
                  opacity: 0.55 + Math.min(0.45, n.amp * 0.45),
                }}
                title={`${midiName(n.midi)} · ${fmt(secAtBeatGrid(n.b0, beatTimes, bpm))}`} />
            );
          })}

          {/* playhead */}
          <div className="roll-head" ref={headRef} style={{ left: xOf(pos) }} />
        </div>
      </div>
      <div className="roll-foot">
        <span>{curName ? disp(curName) : "—"}</span>
        <span>{realNotes.length ? `${realNotes.length} notes detected · ` : ""}{fmt((pos * 60) / bpm)}</span>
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
            <span className="lyric-chords">{b.cells.filter((c) => !c.hold).map((c) => c.name).join("  /  ")}</span>
            <span className="lyric-text">{b.lyric ?? ""}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
