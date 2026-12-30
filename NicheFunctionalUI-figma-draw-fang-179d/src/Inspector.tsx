import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Icon, Segmented } from "./ui";
import { Switch } from "./components/ui/switch";
import { Slider } from "./components/ui/slider";
import { Button } from "./components/ui/button";
import { clamp, type CustomPreset, type PresetName } from "./workbench";
import type { Instrument } from "./settings";
import { InstrumentDiagram } from "./InstrumentDiagram";
import type { ChordBlockMode, ChordDiagramSize, NashvilleMode, NumeralSystem, StretchQuality, UiCustomization } from "./customize";

export type Ramp = { on: boolean; step: number; max: number };

type Props = {
  semis: number;
  capo: number;
  simple: boolean;
  speed: number;
  loop: { a: number; b: number } | null;
  loopOn: boolean;
  ramp: Ramp;
  repeats: number;
  metro: boolean;
  countOn: boolean;
  follow: boolean;
  showLyrics: boolean;
  perRow: number;
  curBar: number;
  effBpm: number;
  keyInfo: string;
  closedSecs: Record<string, boolean>;
  toggleSec: (id: string) => void;
  run: (id: string) => void;
  setSimple: (v: boolean) => void;
  setSpeed: (v: number) => void;
  setLoopOn: (v: boolean) => void;
  shiftLoop: (end: "a" | "b", d: number) => void;
  setRepeats: (v: number) => void;
  setRamp: (r: Ramp) => void;
  setMetro: (v: boolean) => void;
  setCountOn: (v: boolean) => void;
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
    <aside className="inspector" aria-label="Inspector">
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
            <div className="row-between">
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
            <div className="row-between">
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
            <div className="flex gap-1.5">
              <Button variant="soft" size="sm" className="flex-1" onClick={() => p.run("chord.chart")}>
                <Icon name="guitar" size={14} />Chord chart
              </Button>
              <Button variant="secondary" size="sm" className="flex-1" onClick={p.onOpenCustomize}>
                <SlidersHorizontal className="h-3.5 w-3.5" />Customize UI
              </Button>
            </div>
          </>
        ))}

        {sec("instrument", "Instrument", p.instrument, (
          <>
            <div className="insp-diagram">
              {p.instrument === "chords"
                ? <b className="insp-chord-name">{p.diagramName}</b>
                : <InstrumentDiagram name={p.diagramName} instrument={p.instrument} className="insp-cd" active />}
            </div>
            <Segmented size="sm" value={p.instrument} onChange={p.onInstrument} label="Instrument"
              options={[
                { value: "piano", label: "Piano", title: "Keyboard showing chord tones and slash bass" },
                { value: "guitar", label: "Guitar", title: "Fretboard diagrams, follows capo" },
                { value: "bass", label: "Bass", title: "Four-string fretboard with chord tones" },
                { value: "ukulele", label: "Ukulele", title: "GCEA chord shapes" },
                { value: "chords", label: "Chords", title: "Chord names only" },
              ]} />
          </>
        ))}

        {sec("pitch", "Pitch", p.semis ? `${p.semis > 0 ? "+" : ""}${p.semis} st` : "Original", (
          <>
            <div className="key-summary"><i className="dot blue" /><b>{p.keyInfo}</b></div>
            <div className="stepper">
              <button type="button" onClick={() => p.run("key.down")} aria-label="Down a semitone"><Icon name="minus" size={15} /></button>
              <output>{p.semis > 0 ? `+${p.semis}` : p.semis}<small>semitones</small></output>
              <button type="button" onClick={() => p.run("key.up")} aria-label="Up a semitone"><Icon name="plus" size={15} /></button>
              <button type="button" className="stepper-reset" onClick={() => p.run("key.reset")} disabled={!p.semis}>Reset</button>
            </div>
            <div className="row-between">
              <label>Capo</label>
              <div className="mini-stepper">
                <button type="button" onClick={() => p.run("capo.down")} aria-label="Capo down"><Icon name="minus" size={13} /></button>
                <output>{p.capo || "Off"}</output>
                <button type="button" onClick={() => p.run("capo.up")} aria-label="Capo up"><Icon name="plus" size={13} /></button>
              </div>
            </div>
            <div className="row-between">
              <span className="row-label">Simplified chords</span>
              <Switch checked={p.simple} onCheckedChange={p.setSimple} aria-label="Simplified chords" />
            </div>
          </>
        ))}

        {sec("pitchref", "Pitch reference", p.ui.nashvilleMode === "off" ? "Off" : p.ui.nashvilleMode === "both" ? "Chords + #s" : "Numbers", (
          <>
            <div className="row-between">
              <label>Nashville numbers</label>
              <Segmented size="sm" value={p.ui.nashvilleMode}
                onChange={(v) => p.onUiChange({ ...p.ui, nashvilleMode: v as NashvilleMode })}
                label="Show Nashville numbers on transport and chart"
                options={[
                  { value: "off", label: "Off" },
                  { value: "both", label: "Chords + #s" },
                  { value: "on", label: "Numbers only" },
                ]} />
            </div>
            <div className="row-between">
              <label>Numerals</label>
              <Segmented size="sm" value={p.ui.numberSystem}
                onChange={(v) => p.onUiChange({ ...p.ui, numberSystem: v as NumeralSystem })}
                label="Numeral style for scale degrees"
                options={[
                  { value: "roman", label: "Roman" },
                  { value: "arabic", label: "Arabic" },
                ]} />
            </div>
            <div className="row-between">
              <label>Minor keys from relative major</label>
              <Switch checked={p.ui.nashvilleFromRelativeMajor} onCheckedChange={(v) => p.onUiChange({ ...p.ui, nashvilleFromRelativeMajor: v })} aria-label="Count from relative major in minor keys" />
            </div>
          </>
        ))}

        {sec("tempo", "Tempo", `${p.effBpm} bpm`, (
          <>
            <div className="tempo-top">
              <b>{p.speed}<small>%</small></b>
              <span>{p.effBpm} bpm effective</span>
            </div>
            <Slider
              min={40}
              max={150}
              step={1}
              value={[p.speed]}
              onValueChange={([v]) => p.setSpeed(v)}
              aria-label="Speed"
            />
            <div className="tempo-scale"><span>40%</span><span>95%</span><span>150%</span></div>
            <div className="chip-row">
              {[50, 70, 85, 100, 110].map((v) => (
                <button type="button" key={v} className={`chip ${p.speed === v ? "on" : ""}`} onClick={() => p.setSpeed(v)}>{v}%</button>
              ))}
            </div>
          </>
        ))}

        {sec("loop", "Loop", `${p.repeats} repeat${p.repeats === 1 ? "" : "s"}`, (
          <>
            <div className="row-between">
              <label>Looping</label>
              <Switch checked={p.loopOn} onCheckedChange={p.setLoopOn} aria-label="Looping" disabled={!p.loop} />
            </div>
            {p.loop ? (
              <div className="range-box">
                <div className="range-row">
                  <span className="range-tag">A</span>
                  <button type="button" onClick={() => p.shiftLoop("a", -1)} aria-label="Start earlier"><Icon name="minus" size={13} /></button>
                  <b>Bar {p.loop.a + 1}</b>
                  <button type="button" onClick={() => p.shiftLoop("a", 1)} aria-label="Start later"><Icon name="plus" size={13} /></button>
                </div>
                <div className="range-row">
                  <span className="range-tag">B</span>
                  <button type="button" onClick={() => p.shiftLoop("b", -1)} aria-label="End earlier"><Icon name="minus" size={13} /></button>
                  <b>Bar {p.loop.b + 1}</b>
                  <button type="button" onClick={() => p.shiftLoop("b", 1)} aria-label="End later"><Icon name="plus" size={13} /></button>
                </div>
              </div>
            ) : <p className="hint">No loop range. Press A and B while playing, or Shift-click bars in the chart.</p>}
            <div className="btn-grid">
              <Button variant="secondary" size="sm" onClick={() => p.run("loop.setA")}>A = bar {p.curBar + 1}</Button>
              <Button variant="secondary" size="sm" onClick={() => p.run("loop.setB")}>B = bar {p.curBar + 1}</Button>
              <Button variant="secondary" size="sm" onClick={() => p.setRepeats(0)}>Reset count</Button>
              <Button variant="secondary" size="sm" onClick={() => p.run("loop.clear")} disabled={!p.loop}>Clear loop</Button>
            </div>
            <div className="row-between">
              <label>Speed up each repeat</label>
              <Switch checked={p.ramp.on} onCheckedChange={(on) => p.setRamp({ ...p.ramp, on })} aria-label="Speed ramp" />
            </div>
            {p.ramp.on && (
              <div className="ramp-row">
                <span>+</span>
                <input type="number" min={1} max={20} value={p.ramp.step} aria-label="Speed increase per repeat"
                  onChange={(e) => p.setRamp({ ...p.ramp, step: clamp(Number(e.target.value) || 1, 1, 20) })} />
                <span>% up to</span>
                <input type="number" min={50} max={150} value={p.ramp.max} aria-label="Maximum speed"
                  onChange={(e) => p.setRamp({ ...p.ramp, max: clamp(Number(e.target.value) || 100, 50, 150) })} />
                <span>%</span>
              </div>
            )}
          </>
        ))}

        {sec("click", "Click", p.metro ? "On" : "Off", (
          <>
            <div className="row-between"><label>Metronome</label><Switch checked={p.metro} onCheckedChange={p.setMetro} aria-label="Metronome" /></div>
            <div className="row-between"><label>Count-in</label><Switch checked={p.countOn} onCheckedChange={p.setCountOn} aria-label="Count-in" /></div>
          </>
        ))}

        {sec("engine", "Audio engine", p.ui.stretchQuality === "cheaper" ? "Fast" : "High", (
          <div className="row-between">
            <label>Stretch quality</label>
            <Segmented size="sm" value={p.ui.stretchQuality}
              onChange={(v) => p.onUiChange({ ...p.ui, stretchQuality: v as StretchQuality })}
              label="Time-stretch engine quality (requires reloading audio)"
              options={[
                { value: "cheaper", label: "Fast" },
                { value: "default", label: "High" },
              ]} />
          </div>
        ))}

        {sec("view", "View", `${p.perRow} per row`, (
          <>
            <div className="row-between">
              <label>Bars per row</label>
              <Segmented size="sm" value={String(p.perRow)} onChange={(v) => p.setPerRow(Number(v))} label="Bars per row"
                options={[{ value: "2", label: "2" }, { value: "4", label: "4" }, { value: "8", label: "8" }]} />
            </div>
            <div className="row-between">
              <label>Chord text</label>
              <Segmented size="sm" value={String(p.ui.chordScale >= 115 ? "lg" : p.ui.chordScale <= 90 ? "sm" : "md")} label="Chord text size"
                onChange={(v) => p.onUiChange({ ...p.ui, chordScale: v === "sm" ? 85 : v === "lg" ? 125 : 100 })}
                options={[{ value: "sm", label: "S" }, { value: "md", label: "M" }, { value: "lg", label: "L" }]} />
            </div>
            <div className="row-between">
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
