import type { PointerEvent as ReactPointerEvent } from "react";
import type { StemId } from "./audio";
import { PLAYLIST, SECTION_TONE, SONG, type Section } from "./song";
import type { ControlCommand, KeyBinds, MidiBinds } from "./controls";
import { prettyCombo } from "./controls";
import { Icon } from "./ui";
import { StemMixer } from "./Dock";
import { STAGES, type LeftTab, type NamedLoop, type StemState } from "./workbench";

type Props = {
  tab: LeftTab;
  title: string;
  artist: string;
  named: NamedLoop[];
  loop: { a: number; b: number } | null;
  loopOn: boolean;
  loopName: string;
  setLoopName: (v: string) => void;
  saveLoop: () => void;
  loadLoop: (n: NamedLoop) => void;
  deleteLoop: (id: number) => void;
  setSectionLoop: (s: Section) => void;
  sectionsReady: boolean;
  stemsReady: boolean;
  stemsPct: number;
  stems: StemState;
  onStem: (id: StemId, patch: Partial<StemState[StemId]>) => void;
  gainOf: (id: StemId) => number;
  onResizeStart?: (e: ReactPointerEvent) => void;
  procMode: "gpu" | "light";
  quality: "fast" | "best";
  onProcMode: (m: "gpu" | "light") => void;
  onQuality: (q: "fast" | "best") => void;
  reanalyse: () => void;
  progress: Record<string, number>;
  analysing?: string;
  failed?: string[];
  onRetryStage?: (id: string) => void;
  onSimulateFail?: () => void;
  commands: ControlCommand[];
  binds: KeyBinds;
  midiBinds: MidiBinds;
  listening: string | null;
  setListening: (id: string | null) => void;
  resetBinds: () => void;
  openLinker: () => void;
  exportLinks: () => void;
};

const TAB_LABEL: Record<LeftTab, string> = {
  songs: "Songs", loops: "Loops", sections: "Sections", mixer: "Mixer",
  analysis: "Analysis", controls: "Controls",
};

export default function SidePanel(p: Props) {
  const badge =
    p.tab === "songs" ? `${PLAYLIST.length}`
      : p.tab === "loops" ? `${p.named.length} saved`
        : p.tab === "sections" ? `${SONG.sections.length}`
          : p.tab === "mixer" ? (p.stemsReady ? "Ready" : `${Math.floor(p.stemsPct)}%`)
            : p.tab === "analysis" ? (p.failed?.length ? `${p.failed.length} failed` : p.analysing ? `${Math.floor(p.progress[p.analysing] ?? 0)}%` : "Complete")
              : `${p.commands.length} actions`;

  const queued = PLAYLIST.filter((s) => s.title !== p.title);
  const groups = Array.from(new Set(p.commands.map((c) => c.group)));

  return (
    <aside className="side-panel" aria-label={TAB_LABEL[p.tab]}>
      {p.onResizeStart && <i className="rsz rsz-side" onPointerDown={p.onResizeStart} aria-hidden="true" />}
      <div className="panel-head">
        <span>{TAB_LABEL[p.tab]}</span>
        <span className="panel-badge">{badge}</span>
      </div>
      <div className="panel-scroll" key={p.tab}>
        {p.tab === "songs" && (
          <>
            <div className="side-block">
              <div className="field-label">Now open</div>
              <div className="now-song">
                <span className="mini-cover blue"><Icon name="waveform" size={17} /></span>
                <div><b>{p.title}</b><em>{p.artist}</em></div>
                <span className="badge ok"><i />Open</span>
              </div>
            </div>
            <div className="side-block">
              <div className="field-label">Up next</div>
              <div className="queue-list">
                {queued.map((s) => (
                  <div key={s.title} className="queue-item">
                    <span className="mini-cover"><Icon name="music" size={14} /></span>
                    <div><b>{s.title}</b><em>{s.meta}</em></div>
                    <span className="badge neutral">Queued</span>
                  </div>
                ))}
                {!queued.length && <p className="hint">Nothing queued. Add more songs from the Library.</p>}
              </div>
              <p className="hint">Add songs with a local file or a direct audio link. Streaming-site links are not supported.</p>
            </div>
          </>
        )}

        {p.tab === "loops" && (
          <div className="side-block">
            <div className="field-label">Saved loops</div>
            <div className="loop-list">
              {p.named.map((n) => {
                const active = !!p.loop && p.loop.a === n.a && p.loop.b === n.b;
                return (
                  <div key={n.id} className={`loop-item ${active && p.loopOn ? "active" : ""}`}>
                    <button type="button" className="loop-main" onClick={() => p.loadLoop(n)}>
                      <span className="loop-badge"><Icon name="loop" size={13} /></span>
                      <span className="loop-text"><b>{n.name}</b><em>Bars {n.a + 1}–{n.b + 1} · {n.b - n.a + 1} bars</em></span>
                    </button>
                    <button type="button" className="icon-btn danger" onClick={() => p.deleteLoop(n.id)} aria-label={`Delete ${n.name}`}><Icon name="trash" size={14} /></button>
                  </div>
                );
              })}
              {!p.named.length && <p className="hint">No saved loops yet. Set an A–B range on the timeline, then name it here.</p>}
            </div>
            <div className="inline-form">
              <input className="text-input" value={p.loopName} placeholder="Name current loop"
                onChange={(e) => p.setLoopName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && p.saveLoop()} aria-label="Loop name" />
              <button type="button" className="btn btn-sm" onClick={p.saveLoop} disabled={!p.loop}>Save</button>
            </div>
            <p className="hint">Tip: drag the A and B handles on the timeline, or press <b>A</b>/<b>B</b> while playing.</p>
          </div>
        )}

        {p.tab === "sections" && (
          <div className="side-block">
            <div className="field-label">Sections</div>
            {p.sectionsReady ? (
              <div className="section-list">
                {SONG.sections.map((s) => {
                  const active = !!p.loop && p.loop.a === s.start && p.loop.b === s.start + s.len - 1;
                  return (
                    <button type="button" key={s.name + s.start} className={`section-row ${active ? "active" : ""}`}
                      onClick={() => p.setSectionLoop(s)}>
                      <i style={{ background: SECTION_TONE[s.name] }} />
                      <span>{s.name}</span>
                      <em>Bars {s.start + 1}–{s.start + s.len}</em>
                    </button>
                  );
                })}
              </div>
            ) : <p className="hint">Sections appear once All-In-One finishes labelling. Chords and beats are already available.</p>}
            <p className="hint">Click a section to loop it. Sections also show as coloured bands on the timeline.</p>
          </div>
        )}

        {p.tab === "mixer" && (
          <div className="side-block mixer-panel">
            <p className="hint">Stem levels, solo and mute. The same strips live in the bottom dock's Stems tab.</p>
            <StemMixer stemsReady={p.stemsReady} stemsPct={p.stemsPct} stems={p.stems} onStem={p.onStem} gainOf={p.gainOf} />
          </div>
        )}

        {p.tab === "analysis" && (
          <>
            <div className="side-block">
              <div className="field-label">Processor</div>
              <div className="choice-row">
                {(["light", "gpu"] as const).map((m) => (
                  <button type="button" key={m} className={`choice ${p.procMode === m ? "on" : ""}`} onClick={() => p.onProcMode(m)}>
                    <b>{m === "light" ? "Light" : "GPU"}</b><span>{m === "light" ? "CPU · low memory" : "NVIDIA card"}</span>
                  </button>
                ))}
              </div>
              <div className="field-label spaced">Quality</div>
              <div className="choice-row">
                {(["fast", "best"] as const).map((q) => (
                  <button type="button" key={q} className={`choice ${p.quality === q ? "on" : ""}`} onClick={() => p.onQuality(q)}>
                    <b>{q === "fast" ? "Fast" : "Best"}</b><span>{q === "fast" ? "Quick pass" : "Slower, cleaner"}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="side-block">
              <div className="field-label">Pipeline</div>
              <ul className="stages">
                {STAGES.map((s) => {
                  const background = (["stems", "notes", "sections", "lyrics"] as string[]).includes(s.id);
                  const pct = background ? (p.progress[s.id] ?? 0) : 100;
                  const failed = !!p.failed?.includes(s.id);
                  const running = background && !failed && pct < 100 && p.analysing === s.id;
                  const state = pct >= 100 ? "ready" : failed ? "failed" : running ? "running" : "waiting";
                  const stateLabel = state === "ready" ? "Ready" : state === "failed" ? "Failed" : state === "running" ? `${Math.floor(pct)}%` : "Waiting";
                  return (
                    <li key={s.id} className={state === "ready" ? "ok" : state === "running" ? "run" : state === "failed" ? "fail" : ""}>
                      <span className="st-icon">
                        {state === "ready" ? <Icon name="check" size={12} />
                          : state === "running" ? <i className="spinner" />
                            : state === "failed" ? <Icon name="alert" size={12} />
                              : <Icon name="clock" size={11} />}
                      </span>
                      <span className="st-name">{s.label}<em>{failed ? `${s.tool} · error` : s.tool}</em></span>
                      <span className="st-pct">{stateLabel}</span>
                      {state === "failed" && p.onRetryStage && (
                        <button type="button" className="st-retry" onClick={() => p.onRetryStage!(s.id)}>
                          <Icon name="reset" size={11} />Retry
                        </button>
                      )}
                      <i className="st-bar" style={{ transform: `scaleX(${pct / 100})` }} />
                    </li>
                  );
                })}
              </ul>
              <div className="side-actions">
                <button type="button" className="btn btn-sm btn-wide" onClick={p.reanalyse}><Icon name="reset" size={14} />Re-run background stages</button>
                {p.onSimulateFail && (
                  <button type="button" className="btn btn-sm" onClick={p.onSimulateFail} title="Demo: fail the next unfinished stage">
                    <Icon name="alert" size={13} />Simulate failure
                  </button>
                )}
              </div>
              <p className="hint">Models run one at a time to stay inside 8 GB RAM. Playback, beats, key and chords come first; stems, notes, sections and lyrics finish in the background. The event log lives in the bottom dock's Analysis tab.</p>
            </div>
          </>
        )}

        {p.tab === "controls" && (
          <>
            <div className="side-block">
              <p className="hint">Every action is a command with a stable ID. Bind keys here, link MIDI CCs in the Control Linker, then export the map to wire into app code.</p>
              <div className="side-actions">
                <button type="button" className="btn btn-sm btn-accent-soft" onClick={p.openLinker}><Icon name="command" size={14} />Control Linker…</button>
                <button type="button" className="icon-btn bordered" onClick={p.exportLinks} title="Export control map JSON" aria-label="Export control map"><Icon name="download" size={15} /></button>
                <button type="button" className="btn btn-sm" onClick={p.resetBinds}>Reset keys</button>
              </div>
            </div>
            {groups.map((g) => (
              <div className="cmd-group" key={g}>
                <div className="field-label">{g}</div>
                {p.commands.filter((c) => c.group === g).map((c) => (
                  <div className="cmd-row" key={c.id}>
                    <button type="button" className="cmd-run" onClick={c.run} title={c.description || `Run ${c.id}`} data-command={c.id}>
                      <span>{c.label}</span><code>{c.id}</code>
                    </button>
                    <button type="button" className={`keycap ${p.listening === c.id ? "listening" : ""} ${p.midiBinds[c.id] ? "has-midi" : ""}`}
                      onClick={() => p.setListening(p.listening === c.id ? null : c.id)} aria-label={`Rebind ${c.label}`}>
                      {p.listening === c.id ? "Press…" : p.binds[c.id] ? prettyCombo(p.binds[c.id]) : "Unbound"}
                      {p.midiBinds[c.id] && p.listening !== c.id && <i className="midi-dot" title="MIDI linked" />}
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}
