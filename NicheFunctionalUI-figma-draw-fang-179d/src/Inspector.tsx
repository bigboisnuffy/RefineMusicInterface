import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Icon, Segmented } from "./ui";
import { Switch } from "./components/ui/switch";
import { Button } from "./components/ui/button";
import type { CustomPreset, PresetName } from "./workbench";
import type { Instrument } from "./settings";
import { InstrumentDiagram } from "./InstrumentDiagram";
import type { ChordBlockMode, ChordDiagramSize, UiCustomization } from "./customize";

const INST_OPTIONS: { value: Instrument; label: string; title: string }[] = [
  { value: "piano", label: "Piano", title: "Keyboard showing chord tones and slash bass" },
  { value: "guitar", label: "Guitar", title: "Fretboard diagrams, follows capo" },
  { value: "bass", label: "Bass", title: "Four-string fretboard with chord tones" },
  { value: "ukulele", label: "Ukulele", title: "GCEA chord shapes" },
  { value: "chords", label: "Chords", title: "Chord names only" },
];

type Props = {
  showLyrics: boolean;
  perRow: number;
  closedSecs: Record<string, boolean>;
  toggleSec: (id: string) => void;
  run: (id: string) => void;
  setPerRow: (v: number) => void;
  setFollow: (v: boolean) => void;
  setShowLyrics: (v: boolean) => void;
  ui: UiCustomization;
  onUiChange: (next: UiCustomization) => void;
  onOpenCustomize: () => void;
  instrument: Instrument;
  onInstrument: (v: Instrument) => void;
  diagramName: string;
  onPreset: (name: PresetName) => void;
  onResizeStart?: (e: ReactPointerEvent) => void;
  editMode?: boolean;
  onHidePanel?: () => void;
  customPresets: CustomPreset[];
  onApplyCustomPreset: (p: CustomPreset) => void;
  onDeleteCustomPreset: (id: string) => void;
  onSaveCurrentPreset: () => void;
  onResetLayout: () => void;
  follow: boolean;
};

export default function Inspector(p: Props) {
  const sec = (id: string, title: string, aside: string, body: ReactNode) => {
    const closed = !!p.closedSecs[id];
    return (
      <section className={`sec ${closed ? "closed" : ""}`}>
        <button type="button" className="sec-head" onClick={() => p.toggleSec(id)} aria-expanded={!closed}>
          <Icon name="chevronRight" size={13} />
          <span>{title}</span>
          <em>{aside}</em>
        </button>
        <div className="sec-body"><div className="sec-inner">{body}</div></div>
      </section>
    );
  };

  return (
    <aside className="inspector inspector-right" aria-label="Inspector">
      {p.onResizeStart && <i className="rsz rsz-insp" onPointerDown={p.onResizeStart} aria-hidden="true" />}
      <div className="panel-head">
        <span>Inspector</span>
        {p.editMode && p.onHidePanel && (
          <button type="button" className="icon-btn panel-hide" onClick={p.onHidePanel} aria-label="Hide inspector panel" title="Hide panel"><Icon name="x" size={14} /></button>
        )}
      </div>
      <div className="panel-scroll inspector-scroll">
        {sec("chords", "Chord display", p.ui.chordBlockMode === "all" ? "All blocks" : p.ui.chordBlockMode === "active" ? "Active" : "Hidden", (
          <>
            <div className="row-between stack">
              <label>Show on blocks</label>
              <Segmented size="sm" value={p.ui.chordBlockMode}
                onChange={(v) => p.onUiChange({ ...p.ui, chordBlockMode: v as ChordBlockMode })}
                label="Show chord diagrams on blocks"
                options={[
                  { value: "all", label: "All" },
                  { value: "active", label: "Live" },
                  { value: "off", label: "Off" },
                ]} />
            </div>
            <div className="row-between stack">
              <label>Diagram size</label>
              <Segmented size="sm" value={p.ui.chordDiagramSize}
                onChange={(v) => p.onUiChange({ ...p.ui, chordDiagramSize: v as ChordDiagramSize })}
                label="Chord diagram size"
                options={[
                  { value: "sm", label: "S" },
                  { value: "md", label: "M" },
                  { value: "lg", label: "L" },
                ]} />
            </div>
            <div className="row-between">
              <label>Split-bar diagrams</label>
              <Switch checked={p.ui.showSplitDiagrams} onCheckedChange={(v) => p.onUiChange({ ...p.ui, showSplitDiagrams: v })} aria-label="Split-bar diagrams" />
            </div>
            <div className="row-between">
              <label>Fret text on blocks</label>
              <Switch checked={p.ui.showFretTextOnBlocks} onCheckedChange={(v) => p.onUiChange({ ...p.ui, showFretTextOnBlocks: v })} aria-label="Fret text on blocks" />
            </div>
            <div className="row-between">
              <label>Transport diagram</label>
              <Switch checked={p.ui.showNowPlayingDiagram} onCheckedChange={(v) => p.onUiChange({ ...p.ui, showNowPlayingDiagram: v })} aria-label="Now playing diagram" />
            </div>
            <div className="row-between">
              <label>Highlight active dots</label>
              <Switch checked={p.ui.showFingerHighlight} onCheckedChange={(v) => p.onUiChange({ ...p.ui, showFingerHighlight: v })} aria-label="Highlight active chord dots" />
            </div>
            <div className="insp-actions">
              <Button variant="soft" size="sm" onClick={() => p.run("chord.chart")}>
                <Icon name="guitar" size={14} />Chord chart
              </Button>
              <Button variant="secondary" size="sm" onClick={p.onOpenCustomize}>
                <SlidersHorizontal className="h-3.5 w-3.5" />Customize UI
              </Button>
            </div>
          </>
        ))}

        {sec("instrument", "Instrument", p.instrument, (
          <>
            <div className="insp-diagram">
              {p.instrument === "chords"
                ? <b key={p.diagramName} className="insp-chord-name">{p.diagramName}</b>
                : <InstrumentDiagram key={`${p.instrument}:${p.diagramName}`} name={p.diagramName} instrument={p.instrument} className="insp-cd"
                    active={p.ui.showFingerHighlight} showFret={p.ui.showFretTextOnBlocks} />}
            </div>
            <div className="inst-pick" role="group" aria-label="Instrument">
              {INST_OPTIONS.map((o) => (
                <button key={o.value} type="button" title={o.title} aria-pressed={p.instrument === o.value}
                  className={p.instrument === o.value ? "on" : ""} onClick={() => p.onInstrument(o.value)}>
                  {o.label}
                </button>
              ))}
            </div>
          </>
        ))}

        {sec("view", "View", `${p.perRow} per row`, (
          <>
            <div className="row-between stack">
              <label>Bars per row</label>
              <Segmented size="sm" value={String(p.perRow)} onChange={(v) => p.setPerRow(Number(v))} label="Bars per row"
                options={[{ value: "2", label: "2" }, { value: "4", label: "4" }, { value: "8", label: "8" }]} />
            </div>
            <div className="row-between stack">
              <label>Chord text</label>
              <Segmented size="sm" value={String(p.ui.chordScale >= 115 ? "lg" : p.ui.chordScale <= 90 ? "sm" : "md")} label="Chord text size"
                onChange={(v) => p.onUiChange({ ...p.ui, chordScale: v === "sm" ? 85 : v === "lg" ? 125 : 100 })}
                options={[{ value: "sm", label: "S" }, { value: "md", label: "M" }, { value: "lg", label: "L" }]} />
            </div>
            <div className="row-between stack">
              <label>Density</label>
              <Segmented size="sm" value={p.ui.density === "spacious" ? "comfortable" : p.ui.density} label="Density"
                onChange={(v) => p.onUiChange({ ...p.ui, density: v as "comfortable" | "compact" })}
                options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
            </div>
            <div className="row-between"><label>Follow playhead</label><Switch checked={p.follow} onCheckedChange={p.setFollow} aria-label="Follow playhead" /></div>
            <div className="row-between"><label>Show lyrics</label><Switch checked={p.showLyrics} onCheckedChange={p.setShowLyrics} aria-label="Show lyrics" /></div>
            <Button variant="secondary" size="sm" className="w-full" onClick={() => p.run("view.focus")} data-command="view.focus">
              <Icon name="focus" size={14} />Toggle focus mode
            </Button>
            <div className="field-label" style={{ marginTop: 10 }}>Layout presets</div>
            <div className="chip-row">
              {([["practice", "Practice"], ["edit", "Edit"], ["perform", "Perform"]] as [PresetName, string][]).map(([id, label]) => (
                <button key={id} type="button" className="chip" onClick={() => p.onPreset(id)}>{label}</button>
              ))}
            </div>
            {p.customPresets.length > 0 && (
              <div className="preset-list">
                {p.customPresets.map((cp) => (
                  <div key={cp.id} className="preset-item">
                    <button type="button" className="chip grow" onClick={() => p.onApplyCustomPreset(cp)} title="Apply this layout">{cp.name}</button>
                    <button type="button" className="icon-btn preset-del" onClick={() => p.onDeleteCustomPreset(cp.id)} aria-label={`Delete preset ${cp.name}`}><Icon name="trash" size={13} /></button>
                  </div>
                ))}
              </div>
            )}
            <div className="btn-grid">
              <Button variant="secondary" size="sm" onClick={p.onSaveCurrentPreset}>Save current layout</Button>
              <Button variant="secondary" size="sm" onClick={p.onResetLayout}>Reset layout</Button>
            </div>
          </>
        ))}
      </div>
    </aside>
  );
}
