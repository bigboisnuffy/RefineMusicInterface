import { memo } from "react";
import { fretText, voicingFor } from "./guitar";
import { cn } from "./lib/utils";

/** Open-string names, low E → high e (standard tuning). */
const STRING_NAMES = ["E", "A", "D", "G", "B", "e"];

/**
 * Compact guitar chord diagram (vertical, low E on the left).
 * Colours come from CSS variables so it adapts live to any theme & accent.
 * The SVG is focusable so keyboard users can land on it and hear the
 * aria-label; string names sit under the nut for readability.
 */
export const ChordDiagram = memo(function ChordDiagram({
  name,
  className,
  active = false,
  showFret = false,
}: {
  name: string;
  className?: string;
  active?: boolean;
  showFret?: boolean;
}) {
  const v = voicingFor(name);
  if (!v) return null;

  const W = 66;
  const left = 13;
  const right = 60;
  const top = 13;
  const rowH = 13;
  const bottom = top + rowH * v.rows;
  const labelY = bottom + 8.5;
  const H = Math.ceil(labelY + 2);
  const dx = (right - left) / 5;
  const xs = (s: number) => left + s * dx;
  const fretY = (fret: number) => top + (fret - v.baseFret + 0.5) * rowH;
  const barre = v.barre;
  const label = fretText(v);

  return (
    <span className={cn("inline-flex flex-col items-center gap-0.5", className)}>
      <svg
        className={cn("cd", active && "cd-active")}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        tabIndex={0}
        aria-label={`${name} guitar chord, frets ${label}`}
      >
        <title>{name} · {label}</title>
        {v.baseFret === 1 ? (
          <line className="cd-nut" x1={left - 1.5} y1={top} x2={right + 1.5} y2={top} />
        ) : (
          <text className="cd-fretno" x={1.5} y={top + rowH * 0.72}>{v.baseFret}fr</text>
        )}
        {Array.from({ length: v.rows + 1 }, (_, i) => (
          <line key={`f${i}`} className="cd-fret" x1={left} y1={top + rowH * i} x2={right} y2={top + rowH * i} />
        ))}
        {Array.from({ length: 6 }, (_, s) => (
          <line key={`s${s}`} className="cd-string" x1={xs(s)} y1={top} x2={xs(s)} y2={bottom} />
        ))}
        {v.frets.map((f, s) => {
          const x = xs(s);
          if (f < 0) {
            return (
              <g key={s} className="cd-mute">
                <line x1={x - 2.4} y1={top - 6.6} x2={x + 2.4} y2={top - 2.2} />
                <line x1={x + 2.4} y1={top - 6.6} x2={x - 2.4} y2={top - 2.2} />
              </g>
            );
          }
          if (f === 0) return <circle key={s} className="cd-open" cx={x} cy={top - 4.6} r={2.3} />;
          return null;
        })}
        {barre && (
          <rect
            className="cd-barre"
            x={xs(barre.from) - 3.5}
            y={fretY(barre.fret) - 3.3}
            width={xs(barre.to) - xs(barre.from) + 7}
            height={6.6}
            rx={3.3}
          />
        )}
        {v.frets.map((f, s) => {
          if (f <= 0) return null;
          if (barre && f === barre.fret && s >= barre.from && s <= barre.to) return null;
          return <circle key={s} className="cd-dot" cx={xs(s)} cy={fretY(f)} r={3.4} />;
        })}
        {STRING_NAMES.map((l, s) => (
          <text key={s} className="cd-stringname" x={xs(s)} y={labelY} textAnchor="middle">{l}</text>
        ))}
      </svg>
      {showFret && (
        <span className="font-mono text-[9.5px] leading-none tracking-tight text-[var(--text-3)]">
          {label}
        </span>
      )}
    </span>
  );
});
