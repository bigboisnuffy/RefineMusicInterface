import { memo } from "react";
import { fretText, voicingFor } from "./guitar";
import { cn } from "./lib/utils";

/**
 * Compact guitar chord diagram (vertical, low E on the left).
 * Colours come from CSS variables so it adapts live to any theme & accent.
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

  const W = 62;
  const left = 11;
  const right = 57;
  const top = 11;
  const rowH = 12.4;
  const H = Math.ceil(top + rowH * v.rows + 3.5);
  const bottom = top + rowH * v.rows;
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
        aria-label={`${name} guitar chord, frets ${label}`}
      >
        <title>{name} · {label}</title>
        {v.baseFret === 1 ? (
          <line className="cd-nut" x1={left - 1} y1={top} x2={right + 1} y2={top} />
        ) : (
          <text className="cd-fretno" x={1.5} y={top + rowH * 0.7}>{v.baseFret}fr</text>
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
                <line x1={x - 2.2} y1={top - 6.4} x2={x + 2.2} y2={top - 2} />
                <line x1={x + 2.2} y1={top - 6.4} x2={x - 2.2} y2={top - 2} />
              </g>
            );
          }
          if (f === 0) return <circle key={s} className="cd-open" cx={x} cy={top - 4.2} r={2.1} />;
          return null;
        })}
        {barre && (
          <rect
            className="cd-barre"
            x={xs(barre.from) - 3.3}
            y={fretY(barre.fret) - 3.1}
            width={xs(barre.to) - xs(barre.from) + 6.6}
            height={6.2}
            rx={3.1}
          />
        )}
        {v.frets.map((f, s) => {
          if (f <= 0) return null;
          if (barre && f === barre.fret && s >= barre.from && s <= barre.to) return null;
          return <circle key={s} className="cd-dot" cx={xs(s)} cy={fretY(f)} r={3.1} />;
        })}
      </svg>
      {showFret && (
        <span className="font-mono text-[9.5px] leading-none tracking-tight text-[var(--text-3)]">
          {label}
        </span>
      )}
    </span>
  );
});
