import { memo } from "react";
import { ChordDiagram } from "./ChordDiagram";
import { shapeFor, BASS_OPEN, BASS_LABELS, UKU_OPEN, UKU_LABELS, type FretShape } from "./shapes";
import { chordSpec, chordTones, noteName, prefersFlats } from "./theory";
import type { Instrument } from "./settings";
import { cn } from "./lib/utils";

/* ---------- piano keyboard ---------- */

const BLACK_PC = new Set([1, 3, 6, 8, 10]);
const KEY_W = 20; // white key width, in viewBox units
const KEY_H = 100; // white key length — a real key is ~1:5
const PAD = 3; // frame padding
const BLACK_W = KEY_W * 0.6;
const BLACK_H = KEY_H * 0.6;
const WHITES = 8; // one octave: seven white keys plus the octave key
const KB_W = WHITES * KEY_W + PAD * 2;
const KB_H = KEY_H + PAD * 2;

/**
 * Compact one-octave piano keyboard with the chord tones lit. The octave
 * starts on the white key at or below the bass note, so the lit keys read
 * as the chord voiced upward from its bass (D/F# shows F# · A · D) and
 * slash chords and inversions are obvious at a glance. The bass key takes
 * the loop colour, the other tones the accent. Note names sit inside the
 * lit keys; pass `labels={false}` where the diagram renders too small for
 * them to read (the transport, split bars).
 */
export const PianoKeys = memo(function PianoKeys({
  name,
  className,
  active = false,
  labels = true,
}: {
  name: string;
  className?: string;
  active?: boolean;
  labels?: boolean;
}) {
  const pcs = chordTones(name);
  if (!pcs.length) return null;
  const spec = chordSpec(name);
  const bassPc = spec ? ((spec.bass % 12) + 12) % 12 : pcs[0];
  const flats = prefersFlats(spec?.root ?? 0);
  const lit = new Set(pcs);
  // A black bass starts its octave on the white key beneath it.
  const startPc = BLACK_PC.has(bassPc) ? (bassPc + 11) % 12 : bassPc;

  // Semitone offsets from the octave's first key, split by key colour.
  const whites: number[] = [];
  const blacks: number[] = [];
  for (let k = 0; k <= 12; k++) (BLACK_PC.has((startPc + k) % 12) ? blacks : whites).push(k);
  const whiteIndex = new Map(whites.map((k, i) => [k, i]));
  const pcOfKey = (k: number) => (startPc + k) % 12;
  // Only the lowest occurrence of the bass pitch class is the bass key.
  const isBass = (k: number) => k < 12 && pcOfKey(k) === bassPc;

  return (
    <svg className={cn("pkb", active && "cd-active", className)} viewBox={`0 0 ${KB_W} ${KB_H}`} role="img" tabIndex={0}
      aria-label={`${name} piano chord: ${pcs.map((p) => noteName(p, flats)).join(", ")}, bass ${noteName(bassPc, flats)}`}>
      <title>{name} piano chord</title>
      <rect className="pkb-frame" x={0.5} y={0.5} width={KB_W - 1} height={KB_H - 1} rx={6} />
      {whites.map((k) => {
        const x = PAD + whiteIndex.get(k)! * KEY_W;
        const hot = lit.has(pcOfKey(k));
        const bass = isBass(k);
        return (
          <g key={k}>
            <rect className={cn("pkb-w", hot && "hot", bass && "bass")} x={x} y={PAD} width={KEY_W - 1.2} height={KEY_H} rx={2.5} />
            {hot && labels && (
              <text className={cn("pkb-n", bass && "bass")} x={x + (KEY_W - 1.2) / 2} y={PAD + KEY_H - 6} textAnchor="middle">{noteName(pcOfKey(k), flats)}</text>
            )}
          </g>
        );
      })}
      {blacks.map((k) => {
        // A black key straddles the boundary after the white key a semitone below.
        const cx = PAD + (whiteIndex.get(k - 1)! + 1) * KEY_W;
        const hot = lit.has(pcOfKey(k));
        const bass = isBass(k);
        return (
          <g key={k}>
            <rect className={cn("pkb-b", hot && "hot", bass && "bass")} x={cx - BLACK_W / 2} y={PAD} width={BLACK_W} height={BLACK_H} rx={2} />
            {hot && labels && (
              <text className={cn("pkb-nb", bass && "bass")} x={cx} y={PAD + BLACK_H - 4} textAnchor="middle">{noteName(pcOfKey(k), flats)}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

/* ---------- 4-string fretboard (bass / ukulele) ---------- */

function Fretboard({
  name,
  open,
  labels,
  className,
  active = false,
}: {
  name: string;
  open: number[];
  labels: string[];
  className?: string;
  active?: boolean;
}) {
  const shape: FretShape | null = shapeFor(name, open);
  if (!shape) return null;
  const spec = chordSpec(name);
  const bassPc = spec ? ((spec.bass % 12) + 12) % 12 : -1;

  const W = 74;
  const left = 13;
  const right = 69;
  const top = 10;
  const rowH = 13;
  const H = Math.ceil(top + rowH * shape.rows + 17);
  const bottom = top + rowH * shape.rows;
  const dx = (right - left) / 3;
  const xs = (s: number) => left + s * dx;
  const fretY = (fret: number) => top + (fret - shape.baseFret + 0.5) * rowH;

  return (
    <span className={cn("inline-flex flex-col items-center gap-0.5", className)}>
      <svg className={cn("cd fbd", active && "cd-active")} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-label={`${name} chord diagram`}>
        <title>{name}</title>
        {shape.baseFret === 1 ? (
          <line className="cd-nut" x1={left - 1} y1={top} x2={right + 1} y2={top} />
        ) : (
          <text className="cd-fretno" x={1.5} y={top + rowH * 0.7}>{shape.baseFret}fr</text>
        )}
        {Array.from({ length: shape.rows + 1 }, (_, i) => (
          <line key={`f${i}`} className="cd-fret" x1={left} y1={top + rowH * i} x2={right} y2={top + rowH * i} />
        ))}
        {Array.from({ length: 4 }, (_, s) => (
          <line key={`s${s}`} className="cd-string" x1={xs(s)} y1={top} x2={xs(s)} y2={bottom} />
        ))}
        {shape.frets.map((f, s) => {
          const x = xs(s);
          if (f < 0) {
            return (
              <g key={s} className="cd-mute">
                <line x1={x - 3.4} y1={top + 3} x2={x + 3.4} y2={top + rowH - 3} />
                <line x1={x + 3.4} y1={top + 3} x2={x - 3.4} y2={top + rowH - 3} />
              </g>
            );
          }
          if (f === 0) {
            return <circle key={s} className="cd-open" cx={x} cy={top + rowH + 4.5} r={2.6} />;
          }
          const pc = ((open[s] + f) % 12 + 12) % 12;
          const isBass = s === 0 && pc === bassPc;
          return <circle key={s} className={cn("cd-dot", isBass && "cd-bassdot")} cx={x} cy={fretY(f)} r={3.4} />;
        })}
        {shape.barre && (
          <rect className="cd-barre" x={xs(shape.barre.from) - 3} y={fretY(shape.barre.fret) - 1.7}
            width={xs(shape.barre.to) - xs(shape.barre.from) + 6} height={3.4} rx={1.7} />
        )}
        {labels.map((l, s) => (
          <text key={s} className="fbd-label" x={xs(s)} y={H - 3} textAnchor="middle">{l}</text>
        ))}
      </svg>
    </span>
  );
}

export const BassDiagram = memo(function BassDiagram(props: { name: string; className?: string; active?: boolean }) {
  return <Fretboard {...props} open={BASS_OPEN} labels={BASS_LABELS} />;
});

export const UkuleleDiagram = memo(function UkuleleDiagram(props: { name: string; className?: string; active?: boolean }) {
  return <Fretboard {...props} open={UKU_OPEN} labels={UKU_LABELS} />;
});

/* ---------- dispatcher ---------- */

/** Instrument-appropriate chord visual. `name` is the sounding chord; callers apply capo shapes for guitar only. */
export function InstrumentDiagram({
  name,
  instrument,
  className,
  active = false,
  showFret = false,
  labels = true,
}: {
  name: string;
  instrument: Instrument;
  className?: string;
  active?: boolean;
  /** Show the guitar fret shape (e.g. "x32010") under the diagram. */
  showFret?: boolean;
  /** Piano only: note names inside the lit keys. Off where the keyboard renders too small to read them. */
  labels?: boolean;
}) {
  switch (instrument) {
    case "piano": return <PianoKeys name={name} className={className} active={active} labels={labels} />;
    case "bass": return <BassDiagram name={name} className={className} active={active} />;
    case "ukulele": return <UkuleleDiagram name={name} className={className} active={active} />;
    case "guitar": return <ChordDiagram name={name} className={className} active={active} showFret={showFret} />;
    case "chords": return null;
  }
}
