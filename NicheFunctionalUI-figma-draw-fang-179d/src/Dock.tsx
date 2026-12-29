import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { StemId } from "./audio";
import { midiName } from "./theory";
import { Icon, Segmented } from "./ui";
import { BLACK, fmt, HI, LO, STEMS, type DockTab, type StemState } from "./workbench";

export type LogEntry = { t: number; msg: string; kind: "info" | "ok" | "warn" | "err" };

type MixerProps = {
  stemsReady: boolean;
  stemsPct: number;
  stems: StemState;
  onStem: (id: StemId, patch: Partial<StemState[StemId]>) => void;
  gainOf: (id: StemId) => number;
};

/** Stem strips — solo / mute / level. Shared by the bottom dock and the Mixer side panel. */
export function StemMixer(p: MixerProps) {
  return (
    <div className={`dock-body mixer-body ${p.stemsReady ? "" : "locked"}`}>
      {STEMS.map((s) => {
        const st = p.stems[s.id];
        const audible = p.gainOf(s.id) > 0;
        return (
          <div key={s.id} className={`strip ${audible ? "" : "off"}`}>
            <div className="strip-top"><span>{s.label}</span><b>{Math.round(st.vol * 100)}</b></div>
            <input className="slider strip-slider" type="range" min={0} max={1} step={0.01} value={st.vol}
              disabled={!p.stemsReady} onChange={(e) => p.onStem(s.id, { vol: Number(e.target.value) })} aria-label={`${s.label} volume`} />
            <div className="strip-meter"><i style={{ transform: `scaleX(${audible ? st.vol : 0})` }} /></div>
            <div className="strip-bottom">
              <div className="ms-row">
                <button type="button" className={`ms m ${st.mute ? "on" : ""}`} disabled={!p.stemsReady} onClick={() => p.onStem(s.id, { mute: !st.mute })} aria-label={`Mute ${s.label}`} aria-pressed={st.mute}>M</button>
                <button type="button" className={`ms s ${st.solo ? "on" : ""}`} disabled={!p.stemsReady} onClick={() => p.onStem(s.id, { solo: !st.solo })} aria-label={`Solo ${s.label}`} aria-pressed={st.solo}>S</button>
              </div>
              <em>{s.note}</em>
            </div>
          </div>
        );
      })}
      {!p.stemsReady && <div className="mixer-lock"><Icon name="clock" size={14} />Demucs is splitting stems — the mixer unlocks automatically.</div>}
    </div>
  );
}

type Props = MixerProps & {
  tab: DockTab;
  onTab: (t: DockTab) => void;
  midiStatus: string;
  onConnectMidi: () => void;
  curTones: number[];
  curRoot: number;
  onNote: (m: number) => void;
  log: LogEntry[];
  onClose: () => void;
};

export default function Dock(p: Props) {
  const keys: number[] = [];
  for (let m = LO; m <= HI; m++) keys.push(m);
  const whites = keys.filter((m) => !BLACK.has(m % 12));
  // On-screen keys play with pointer/touch and with Enter or Space when focused.
  const keyHandlers = (m: number) => ({
    onPointerDown: (e: ReactPointerEvent) => { e.preventDefault(); p.onNote(m); },
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); p.onNote(m); }
    },
  });

  const status =
    p.tab === "keys" ? p.midiStatus
      : p.tab === "stems" ? (p.stemsReady ? "5 stems · synth preview" : `Splitting stems · ${Math.floor(p.stemsPct)}%`)
        : `${p.log.length} events`;

  return (
    <section className="dock" aria-label={p.tab === "keys" ? "Keyboard" : p.tab === "stems" ? "Stems" : "Analysis log"}>
      <div className="dock-head">
        <Segmented size="sm" value={p.tab} onChange={p.onTab} label="Dock panel"
          options={[
            { value: "stems", label: <><Icon name="sliders" size={14} />Stems{!p.stemsReady && <em>{Math.floor(p.stemsPct)}%</em>}</> },
            { value: "keys", label: <><Icon name="piano" size={14} />Keyboard</> },
            { value: "analysis", label: <><Icon name="pulse" size={14} />Analysis</> },
          ]} />
        {p.tab === "keys" && (
          <button type="button" className="btn btn-sm" onClick={p.onConnectMidi}><Icon name="cable" size={14} />Connect MIDI</button>
        )}
        <span className="dock-status">{status}</span>
        <button type="button" className="icon-btn dock-close" onClick={p.onClose} aria-label="Close dock"><Icon name="x" size={15} /></button>
      </div>

      {p.tab === "keys" ? (
        <div className="dock-body">
          <div className="kb" role="group" aria-label="On-screen piano">
            {whites.map((m) => {
              const pc = m % 12;
              return (
                <button type="button" key={m} className={`wk ${p.curTones.includes(pc) ? "tone" : ""} ${pc === p.curRoot ? "root" : ""}`}
                  {...keyHandlers(m)} aria-label={midiName(m)}>
                  {pc === 0 && <span>{midiName(m)}</span>}
                </button>
              );
            })}
            {keys.filter((m) => BLACK.has(m % 12)).map((m) => {
              const wi = whites.filter((w) => w < m).length;
              const pc = m % 12;
              return (
                <button type="button" key={m} className={`bk ${p.curTones.includes(pc) ? "tone" : ""} ${pc === p.curRoot ? "root" : ""}`}
                  style={{ left: `${(wi / whites.length) * 100}%` }}
                  {...keyHandlers(m)} aria-label={midiName(m)} />
              );
            })}
          </div>
        </div>
      ) : p.tab === "stems" ? (
        <StemMixer stemsReady={p.stemsReady} stemsPct={p.stemsPct} stems={p.stems} onStem={p.onStem} gainOf={p.gainOf} />
      ) : (
        <div className="dock-body log-body">
          {p.log.length === 0 && <p className="hint">No analysis events yet.</p>}
          {p.log.map((l, i) => (
            <div key={i} className={`log-line ${l.kind}`}>
              <span className="log-t">{fmt(l.t)}</span>
              <span className="log-m">{l.msg}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
