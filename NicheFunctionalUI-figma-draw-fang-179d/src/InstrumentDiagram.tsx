import { memo } from "react";
import { ChordDiagram } from "./ChordDiagram";
import { shapeFor, BASS_OPEN, BASS_LABELS, UKU_OPEN, UKU_LABELS, type FretShape } from "./shapes";
import { chordSpec, chordTones, noteName, prefersFlats } from "./theory";
import type { Instrument } from "./settings";
import { cn } from "./lib/utils";

/* ---------- piano keyboard ---------- */

const BLACK_PC = new Set([1, 3, 6, 8, 10]);
const KEY_W = 15;
const LO_MIDI = 48; // C3
const HI_MIDI = 72; // C5

/**
 * Compact piano keyboard with chord tones lit. The notated bass note (root,
 * or the slash note) gets the loop colour on its lowest occurrence, so
 * inversions and slash chords like D/F# read at a glance.
 */
export const PianoKeys = memo(function PianoKeys({
  name,
  className,
  active = false,
}: {
  name: string;
  className?: string;
  active?: boolean;
}) {
  const pcs = chordTones(name);
  if (!pcs.length) return null;
  const spec = chordSpec(name);
  const bassPc = spec ? ((spec.bass % 12) + 12) % 12 : pcs[0];
  const flats = prefersFlats(spec?.root ?? 0);
  const lit = new Set(pcs);

  const whites: number[] = [];
  const blacks: number[] = [];
  for (let m = LO_MIDI; m <= HI_MIDI; m++) (BLACK_PC.has(m % 12) ? blacks : whites).push(m);
  const whiteIndex = new Map(whites.map((m, i) => [m, i]));
  const lowestBass = blacks.concat(whites).filter((m) => m % 12 === bassPc).sort((a, b) => a - b)[0];

  const W = whites.length * KEY_W;
  const H = 80;
  const blackW = KEY_W * 0.6;
  const blackH = H * 0.6;

  return (
    <svg className={cn("pkb", active && "cd-active", className)} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name} piano chord`}>
      <title>{name} piano chord</title>
      {whites.map((m) => {
        const i = whiteIndex.get(m)!;
        const x = i * KEY_W;
        const isChord = lit.has(m % 12);
        const isBass = m === lowestBass;
        return (
          <g key={m}>
            <rect className={cn("pkb-w", isChord && "hot", isBass && "bass")} x={x + 0.5} y={0.5} width={KEY_W - 1} height={H - 24} rx={2} />
            {isChord && (
              <text className={cn("pkb-n", isBass && "bass")} x={x + KEY_W / 2} y={H - 9} textAnchor="middle">{noteName(m % 12, flats)}</text>
            )}
          </g>
        );
      })}
      {blacks.map((m) => {
        // A black key sits on the boundary after the white key a semitone below it.
        const below = m - 1;
        if (!whiteIndex.has(below)) return null;
        const i = whiteIndex.get(below)!;
        const isChord = lit.has(m % 12);
        const isBass = m === lowestBass;
        const x = (i + 1) * KEY_W - blackW / 2;
        return (
          <g key={m}>
            <rect className={cn("pkb-b", isChord && "hot", isBass && "bass")} x={x} y={0.5} width={blackW} height={blackH} rx={2} />
            {isChord && (
              <text className={cn("pkb-nb", isBass && "bass")} x={x + blackW / 2} y={blackH + 10} textAnchor="middle">{noteName(m % 12, flats)}</text>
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
      <svg className={cn("cd fbd", active && "cd-active")} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name} chord diagram`}>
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
}: {
  name: string;
  instrument: Instrument;
  className?: string;
  active?: boolean;
  /** Show the guitar fret shape (e.g. "x32010") under the diagram. */
  showFret?: boolean;
}) {
  switch (instrument) {
    case "piano": return <PianoKeys name={name} className={className} active={active} />;
    case "bass": return <BassDiagram name={name} className={className} active={active} />;
    case "ukulele": return <UkuleleDiagram name={name} className={className} active={active} />;
    case "guitar": return <ChordDiagram name={name} className={className} active={active} showFret={showFret} />;
    case "chords": return null;
  }
}
