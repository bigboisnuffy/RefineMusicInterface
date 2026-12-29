import { useEffect, useRef } from "react";
import { Guitar, Play, Volume2 } from "lucide-react";
import { ChordDiagram } from "./ChordDiagram";
import { fretText, voicingFor } from "./guitar";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { Button } from "./components/ui/button";
import { Badge } from "./components/ui/badge";
import { cn } from "./lib/utils";

export type ChordEntry = {
  shape: string;
  sounding: string;
  count: number;
  bars: number[];
};

export default function ChordChart({
  title,
  entries,
  capo,
  activeShape,
  focusShape,
  onStrum,
  onJumpToBar,
  onClose,
}: {
  title: string;
  entries: ChordEntry[];
  capo: number;
  activeShape?: string;
  focusShape?: string | null;
  onStrum?: (frets: number[]) => void;
  onJumpToBar?: (barIndex: number) => void;
  onClose: () => void;
}) {
  const focusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focusShape && focusRef.current) {
      focusRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [focusShape]);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-[920px] max-h-[86vh] flex flex-col gap-0 p-0">
        <DialogHeader className="pr-14">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--blue-soft)] text-[var(--blue-hi)]">
              <Guitar className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <DialogTitle>Guitar chord chart</DialogTitle>
                {activeShape && (
                  <Badge variant="default" className="font-mono">
                    Now: {activeShape}
                  </Badge>
                )}
              </div>
              <DialogDescription>
                {title} · {entries.length} unique chord{entries.length === 1 ? "" : "s"}
                {capo > 0 ? ` · capo ${capo} shapes` : " · standard tuning, no capo"}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {capo > 0 && (
            <div className="mb-4 rounded-[var(--r-sm)] border border-[var(--primary)]/30 bg-[var(--blue-soft)] px-3 py-2 text-xs text-[var(--foreground)]">
              Capo on fret {capo}: diagrams show the playable shapes. Each chord sounds {capo} semitone{capo === 1 ? "" : "s"} higher.
            </div>
          )}

          {entries.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {entries.map((e) => {
                const v = voicingFor(e.shape);
                const isActive = !!activeShape && e.shape === activeShape;
                const isFocused = !!focusShape && e.shape === focusShape;
                return (
                  <div
                    key={e.shape}
                    ref={isFocused ? focusRef : undefined}
                    className={cn(
                      "group relative flex flex-col items-center gap-1.5 rounded-[var(--r-md)] border bg-[var(--surface-2)] p-3 text-center transition-all",
                      isActive
                        ? "border-[var(--primary)] bg-[var(--blue-soft)] ring-1 ring-[var(--primary)]/40"
                        : isFocused
                          ? "border-[var(--blue-hi)] ring-1 ring-[var(--blue-hi)]/40"
                          : "border-[var(--border)] hover:border-[var(--hairline-3)] hover:bg-[var(--surface-3)]",
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1 text-[10px] text-[var(--muted-foreground)]">
                      {isActive ? (
                        <Badge variant="default" className="px-1.5 py-0 text-[9.5px]">Playing</Badge>
                      ) : (
                        <span>{e.count}×</span>
                      )}
                      {v && onStrum && (
                        <button
                          type="button"
                          onClick={() => onStrum(v.frets)}
                          title={`Strum ${e.shape}`}
                          aria-label={`Strum ${e.shape}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[var(--r-sm)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-4)] hover:text-[var(--foreground)] cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => v && onStrum?.(v.frets)}
                      className="flex flex-col items-center gap-1 bg-transparent border-0 p-0 cursor-pointer"
                      title={v ? `Click to hear ${e.shape}` : undefined}
                    >
                      <ChordDiagram name={e.shape} active={isActive} className="w-[74px] text-[var(--text-2)]" />
                      <span className="text-[17px] font-semibold tracking-tight text-[var(--foreground)]">{e.shape}</span>
                      <code className="font-mono text-[10.5px] text-[var(--muted-foreground)]">
                        {v ? fretText(v) : "No shape"}
                      </code>
                    </button>

                    {capo > 0 && (
                      <span className="text-[10px] text-[var(--teal)]">sounds {e.sounding}</span>
                    )}

                    {e.bars.length > 0 && onJumpToBar && (
                      <div className="mt-1 flex flex-wrap items-center justify-center gap-1">
                        {e.bars.slice(0, 4).map((b) => (
                          <button
                            key={b}
                            type="button"
                            onClick={() => { onJumpToBar(b); onClose(); }}
                            className="inline-flex items-center gap-0.5 rounded bg-[var(--surface-3)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)] cursor-pointer"
                            title={`Jump to bar ${b + 1}`}
                          >
                            <Play className="h-2.5 w-2.5" />{b + 1}
                          </button>
                        ))}
                        {e.bars.length > 4 && (
                          <span className="font-mono text-[9.5px] text-[var(--text-3)]">+{e.bars.length - 4}</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-[var(--muted-foreground)]">
              No chords yet. Split a bar or edit a chord to add some.
            </div>
          )}
        </div>

        <DialogFooter>
          <span className="text-[11px] text-[var(--muted-foreground)]">
            Low E → high e · <b className="text-[var(--foreground)]">×</b> muted · <b className="text-[var(--foreground)]">○</b> open · click any chord to strum
          </span>
          <Button size="sm" onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
