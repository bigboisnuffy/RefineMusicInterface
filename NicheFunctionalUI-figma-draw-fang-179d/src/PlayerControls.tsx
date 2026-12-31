import type { ReactNode } from "react";
import { Icon, Segmented } from "./ui";
import { Switch } from "./components/ui/switch";
import { Slider } from "./components/ui/slider";
import { Button } from "./components/ui/button";
import { clamp, type Ramp } from "./workbench";
import type { NashvilleMode, NumeralSystem, StretchQuality, UiCustomization } from "./customize";

type Props = {
  speed: number;
  effBpm: number;
  semis: number;
  capo: number;
  simple: boolean;
  keyInfo: string;
  loop: { a: number; b: number } | null;
  loopOn: boolean;
  ramp: Ramp;
  repeats: number;
  metro: boolean;
  countOn: boolean;
  curBar: number;
  ui: UiCustomization;
  setSpeed: (v: number) => void;
  setLoopOn: (v: boolean) => void;
  shiftLoop: (end: "a" | "b", d: number) => void;
  setRepeats: (v: number) => void;
  setRamp: (r: Ramp) => void;
  setMetro: (v: boolean) => void;
  setCountOn: (v: boolean) => void;
  setSimple: (v: boolean) => void;
  onUiChange: (next: UiCustomization) => void;
  run: (id: string) => void;
  onClose: () => void;
};

/**
 * Detailed practice controls live on the player/transport bar instead of a
 * second side rail, so the chord chart keeps the full width of the stage.
 */
export default function PlayerControls(p: Props) {
  const card = (title: string, aside: string, body: ReactNode, className = "") => (
    <section className={`pc-card ${className}`}>
      <div className="pc-card-head">
        <span>{title}</span>
        <em>{aside}</em>
      </div>
      <div className="pc-card-body">{body}</div>
    </section>
  );

  return (
    <section className="player-controls" id="player-controls" aria-label="Player controls">
      <div className="player-controls-head">
        <span className="pc-title"><Icon name="sliders" size={13} />Player controls</span>
        <button type="button" className="icon-btn tiny" onClick={p.onClose} aria-label="Hide player controls" title="Hide player controls">
          <Icon name="x" size={13} />
        </button>
      </div>
      <div className="pc-grid">
        {card("Tempo", `${p.effBpm} bpm`, (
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

        {card("Loop", `${p.repeats} repeat${p.repeats === 1 ? "" : "s"}`, (
          <>
            <div className="row-between pc-loop-row">
              <label>Looping</label>
              <Switch checked={p.loopOn} onCheckedChange={p.setLoopOn} aria-label="Looping" disabled={!p.loop} />
            </div>
            <div className="pc-loop-cols">
              <div className="pc-loop-range">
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
              </div>
              <div className="pc-loop-actions">
                <div className="btn-grid">
                  <Button variant="secondary" size="sm" onClick={() => p.run("loop.setA")}>A = bar {p.curBar + 1}</Button>
                  <Button variant="secondary" size="sm" onClick={() => p.run("loop.setB")}>B = bar {p.curBar + 1}</Button>
                  <Button variant="secondary" size="sm" onClick={() => p.setRepeats(0)}>Reset count</Button>
                  <Button variant="secondary" size="sm" onClick={() => p.run("loop.clear")} disabled={!p.loop}>Clear loop</Button>
                </div>
                <div className="row-between pc-loop-row">
                  <label>Speed up repeats</label>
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
              </div>
            </div>
          </>
        ), "pc-card-loop")}

        {card("Pitch", p.semis ? `${p.semis > 0 ? "+" : ""}${p.semis} st` : "Original", (
          <>
            <div className="key-summary pc-key-summary"><i className="dot blue" /><b>{p.keyInfo}</b></div>
            <div className="pc-pitch-grid">
              <div className="pc-pitch-main">
                <span className="pc-field-label">Transpose</span>
                <div className="stepper">
                  <button type="button" onClick={() => p.run("key.down")} aria-label="Down a semitone"><Icon name="minus" size={14} /></button>
                  <output>{p.semis > 0 ? `+${p.semis}` : p.semis}<small>semitones</small></output>
                  <button type="button" onClick={() => p.run("key.up")} aria-label="Up a semitone"><Icon name="plus" size={14} /></button>
                  <button type="button" className="stepper-reset" onClick={() => p.run("key.reset")} disabled={!p.semis}>Reset</button>
                </div>
              </div>
              <div className="pc-pitch-side">
                <div className="row-between">
                  <label>Capo</label>
                  <div className="mini-stepper">
                    <button type="button" onClick={() => p.run("capo.down")} aria-label="Capo down"><Icon name="minus" size={12} /></button>
                    <output>{p.capo || "Off"}</output>
                    <button type="button" onClick={() => p.run("capo.up")} aria-label="Capo up"><Icon name="plus" size={12} /></button>
                  </div>
                </div>
                <div className="row-between">
                  <label>Simplified chords</label>
                  <Switch checked={p.simple} onCheckedChange={p.setSimple} aria-label="Simplified chords" />
                </div>
              </div>
            </div>
          </>
        ), "pc-card-pitch")}

        {card("Click", p.metro ? "On" : "Off", (
          <>
            <div className="row-between"><label>Metronome</label><Switch checked={p.metro} onCheckedChange={p.setMetro} aria-label="Metronome" /></div>
            <div className="row-between"><label>Count-in</label><Switch checked={p.countOn} onCheckedChange={p.setCountOn} aria-label="Count-in" /></div>
          </>
        ))}

        {card("Audio engine", p.ui.stretchQuality === "cheaper" ? "Fast" : "High", (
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

        {card("Pitch reference", p.ui.nashvilleMode === "off" ? "Off" : p.ui.nashvilleMode === "both" ? "Chords + #s" : "Numbers", (
          <div className="pc-ref-grid">
            <div className="pc-ref-item">
              <span className="pc-field-label">Nashville numbers</span>
              <Segmented size="sm" value={p.ui.nashvilleMode}
                onChange={(v) => p.onUiChange({ ...p.ui, nashvilleMode: v as NashvilleMode })}
                label="Show Nashville numbers on transport and chart"
                options={[
                  { value: "off", label: "Off", title: "Hide Nashville numbers" },
                  { value: "both", label: "Both", title: "Show chords and Nashville numbers" },
                  { value: "on", label: "Only", title: "Show Nashville numbers only" },
                ]} />
            </div>
            <div className="pc-ref-item">
              <span className="pc-field-label">Numerals</span>
              <Segmented size="sm" value={p.ui.numberSystem}
                onChange={(v) => p.onUiChange({ ...p.ui, numberSystem: v as NumeralSystem })}
                label="Numeral style for scale degrees"
                options={[{ value: "roman", label: "Roman" }, { value: "arabic", label: "Arabic" }]} />
            </div>
            <div className="row-between pc-ref-switch">
              <label>Minor keys from relative major</label>
              <Switch checked={p.ui.nashvilleFromRelativeMajor} onCheckedChange={(v) => p.onUiChange({ ...p.ui, nashvilleFromRelativeMajor: v })} aria-label="Count from relative major in minor keys" />
            </div>
          </div>
        ), "pc-card-ref")}
      </div>
    </section>
  );
}
