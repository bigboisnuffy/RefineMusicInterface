import { useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { StemId } from "./audio";
import { PLAYLIST, SECTION_TONE, type Section } from "./song";
import type { ControlCommand, KeyBinds, MidiBinds } from "./controls";
import { prettyCombo } from "./controls";
import { Icon } from "./ui";
import { StemMixer } from "./Dock";
import { STEMS, type LeftTab, type NamedLoop, type StemState } from "./workbench";
import { REAL_STEPS, type RealStepId, type SongAnalysis, type StepState } from "./analysis";
import { importBusy, importPct, type ImportState, type ServerInfo } from "./importer";
import { Equalizer } from "./Screens";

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
  sections: Section[];
  sectionsReady: boolean;
  stemsReady: boolean;
  stemsPct: number;
  stemItems?: { id: StemId; label: string; note: string }[];
  stems: StemState;
  onStem: (id: StemId, patch: Partial<StemState[StemId]>) => void;
  gainOf: (id: StemId) => number;
  onResizeStart?: (e: ReactPointerEvent) => void;
  editMode?: boolean;
  onHidePanel?: () => void;
  server: ServerInfo;
  /** Live import state from the app-wide importer (null before this song's first run). */
  imp: ImportState | null;
  /** True while the song has no usable analysis yet (first import, or a retry). */
  pending: boolean;
  analysis: SongAnalysis | null;
  audioState: "none" | "loading" | "ready" | "error";
  /** The one import control: run the ticked steps on this song's audio. */
  onRunSteps: (steps: RealStepId[]) => void;
  onCancel?: () => void;
  onResetAnalysis?: () => void;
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
  const runningStep = p.imp && importBusy(p.imp)
    ? REAL_STEPS.find((s) => p.imp!.steps[s.id]?.state === "running")
    : undefined;
  const badge =
    p.tab === "songs" ? `${PLAYLIST.length}`
      : p.tab === "loops" ? `${p.named.length} saved`
        : p.tab === "sections" ? `${p.sections.length}`
          : p.tab === "mixer" ? (p.stemsReady ? "Ready" : `${Math.floor(p.stemsPct)}%`)
            : p.tab === "analysis"
              ? p.server.ok === false ? "Offline"
                : p.imp?.phase === "error" ? "Failed"
                  : p.imp?.phase === "cancelled" ? "Cancelled"
                    : runningStep ? `${importPct(p.imp)}%`
                      : p.analysis ? "Loaded" : p.pending ? "Queued" : "Idle"
              : `${p.commands.length} actions`;

  const queued = PLAYLIST.filter((s) => s.title !== p.title);
  const groups = Array.from(new Set(p.commands.map((c) => c.group)));

  return (
    <aside className="side-panel" aria-label={TAB_LABEL[p.tab]}>
      {p.onResizeStart && <i className="rsz rsz-side" onPointerDown={p.onResizeStart} aria-hidden="true" />}
      <div className="panel-head">
        <span>{TAB_LABEL[p.tab]}</span>
        <span className="panel-badge">{badge}</span>
        {p.editMode && p.onHidePanel && (
          <button type="button" className="icon-btn panel-hide" onClick={p.onHidePanel} aria-label={`Hide ${TAB_LABEL[p.tab]} panel`} title="Hide panel"><Icon name="x" size={14} /></button>
        )}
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
          </div>
        )}

        {p.tab === "sections" && (
          <div className="side-block">
            <div className="field-label">Sections</div>
            {p.sectionsReady ? (
              <div className="section-list">
                {p.sections.map((s) => {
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
            ) : <p className="hint">No sections were detected — this analysis pipeline does not label song sections yet.</p>}
          </div>
        )}

        {p.tab === "mixer" && (
          <div className="side-block mixer-panel">
            <StemMixer stemsReady={p.stemsReady} stemsPct={p.stemsPct} stems={p.stems} onStem={p.onStem} gainOf={p.gainOf} items={p.stemItems ?? STEMS} />
          </div>
        )}

        {p.tab === "analysis" && <AnalysisTab p={p} />}

        {p.tab === "controls" && (
          <>
            <div className="side-block">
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

/* ---- analysis console ----
   One control imports: tick steps and run them on the song's own audio. The
   old panel had a second file picker ("Choose audio…") next to "Run analysis",
   which read as two import buttons and could silently swap the open song's
   analysis for a different file's; picking files belongs to "Add song". */

function AnalysisTab({ p }: { p: Props }) {
  const imp = p.imp;
  const busy = importBusy(imp);
  const failedRun = imp?.phase === "error" || imp?.phase === "cancelled";
  // Explicit ticks override the defaults for the next run.
  const [picked, setPicked] = useState<Partial<Record<RealStepId, boolean>>>({});
  const stepInfo = (id: RealStepId) => imp?.steps[id];
  const isDone = (id: RealStepId) =>
    stepInfo(id)?.state === "done" || (id === "demucs" && !!p.analysis?.hasStems) || (id === "notes" && !!p.analysis?.notes);
  const available = (id: RealStepId) => id === "beats" || id === "chords" || id === "key" || p.server.capabilities[id] !== false;
  // Before the first analysis: the quick pass. After it: the optional passes
  // this machine can run and that have not run yet.
  const defaults: RealStepId[] = ((p.analysis ? ["demucs", "notes"] : ["beats", "chords", "key", "notes"]) as RealStepId[])
    .filter((id) => !p.analysis || (!isDone(id) && available(id)));
  const ticked = (id: RealStepId) => picked[id] ?? defaults.includes(id);
  // Steps the server cannot run are never requested, so they never count here.
  const selected = REAL_STEPS.filter((s) => ticked(s.id) && available(s.id)).map((s) => s.id);
  const toggle = (id: RealStepId) => setPicked((s) => ({ ...s, [id]: !ticked(id) }));

  const tracked = REAL_STEPS.filter((s) => stepInfo(s.id));
  const running = tracked.find((s) => stepInfo(s.id)!.state === "running");
  const pct = importPct(imp);
  const label = busy
    ? "Analysing…"
    : failedRun || (p.pending && !p.analysis)
      ? "Retry analysis"
      : p.analysis
        ? selected.length ? `Run ${selected.length} step${selected.length === 1 ? "" : "s"}` : "Tick a step to run it"
        : "Run analysis";

  return (
    <>
      <div className="side-block">
        <div className="field-label">Audio file</div>
        <div className="ana-file" title={p.analysis?.audioName}>
          <span className="mini-cover"><Icon name="music" size={14} /></span>
          <div><b>{p.analysis?.audioName ?? p.title}</b><em>{p.analysis ? `${p.analysis.bpm ? `${p.analysis.bpm} bpm` : "tempo pending"} · ${p.analysis.timeSignature ? `${p.analysis.timeSignature.numerator}/${p.analysis.timeSignature.denominator}` : "4/4"}${p.analysis.keyChanges?.length > 1 ? ` · ${p.analysis.keyChanges.length} keys` : ""} · ${p.analysis.key ? `${p.analysis.key.key} ${p.analysis.key.mode}` : "key pending"}` : "Imported with this song"}</em></div>
        </div>
        {p.server.ok === false ? (
          <p className="ana-warn"><Icon name="alert" size={12} />Analysis engine offline — it starts with the dev server. Songs you run are picked up as soon as it answers.</p>
        ) : !p.analysis && !busy && !failedRun ? (
          <p className="hint">New songs are analysed automatically. Tick extra steps (stem splitting for the mixer, note transcription for the piano roll) and run them here — they add to this song's results.</p>
        ) : null}
      </div>

      {busy && (
        <div className="side-block ana-progress-block">
          <div className="field-label">{imp?.phase === "waiting" ? "Waiting for the engine" : imp?.phase === "uploading" ? "Sending audio" : "Analysing…"}</div>
          <div className="ana-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ transform: `scaleX(${Math.max(0.03, pct / 100)})` }} />
          </div>
          <div className="ana-progress-meta">
            <span>{running ? <><Equalizer bars={3} /> {running.label}</> : imp?.phase === "analysing" ? "Starting…" : "Queued"}</span>
            <span>{pct}%</span>
          </div>
          {running && <p className="hint">{running.hint}</p>}
        </div>
      )}

      <div className="side-block">
        <div className="field-label">Steps</div>
        <div className="ana-steps">
          {REAL_STEPS.map((s) => {
            const info = stepInfo(s.id);
            const done = isDone(s.id);
            // "" while the step has never been requested in this session.
            const state: StepState | "" = info?.state ?? (done ? "done" : "");
            const on = ticked(s.id);
            const can = available(s.id);
            return (
              <label key={s.id} className={`ana-step ${state === "done" ? "ok" : state === "failed" || state === "unavailable" ? "fail" : state === "running" ? "run" : ""} ${can ? "" : "off"}`}
                title={state === "running" ? undefined : state === "unavailable" ? info?.error : can ? s.hint : `${s.tool} is not installed on this machine`}>
                <input type="checkbox" checked={on && can} disabled={busy || !can || (!!p.analysis && done)} onChange={() => toggle(s.id)} />
                <span className="ana-step-name">{s.label}<em>{s.tool}{s.optional ? " · optional" : ""}{can ? "" : " · not installed"}</em></span>
                <span className="ana-step-state">
                  {state === "done" ? info?.seconds !== undefined ? `${Math.round(info.seconds)}s` : "Done"
                    : state === "failed" ? "Failed"
                      : state === "unavailable" ? "Not installed"
                        : state === "running" ? <><Equalizer bars={3} /> {Math.floor(info?.pct ?? 0)}%</>
                          : state === "cancelled" ? "Cancelled" : can ? "" : "—"}
                </span>
                {state === "running" && <span className="ana-step-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0.03, (info?.pct ?? 0) / 100)})` }} /></span>}
              </label>
            );
          })}
        </div>
        <div className="side-actions">
          <button type="button" className="btn btn-sm btn-accent-soft btn-wide"
            disabled={busy || !selected.length} onClick={() => p.onRunSteps(selected)}>
            <Icon name={failedRun ? "restart" : busy ? "pulse" : "play"} size={14} />{label}
          </button>
          {busy && p.onCancel && (
            <button type="button" className="btn btn-sm" onClick={p.onCancel}><Icon name="x" size={14} />Cancel</button>
          )}
        </div>
        {failedRun && <p className="ana-warn"><Icon name="alert" size={12} />{imp?.error}</p>}
        {p.audioState === "loading" && <p className="hint">Loading audio into the player…</p>}
        {p.audioState === "error" && <p className="ana-warn"><Icon name="alert" size={12} />Could not decode the audio file.</p>}

        {p.analysis && (
          <p className="ana-done"><Icon name="check" size={12} />
            {p.analysis.bpm ? `${p.analysis.bpm} bpm` : "Tempo pending"}
            {p.analysis.timeSignature ? ` · ${p.analysis.timeSignature.numerator}/${p.analysis.timeSignature.denominator}` : ""}
            {p.analysis.tempoChanges?.length > 1 ? ` · ${p.analysis.tempoChanges.length} tempos` : ""}
            {p.analysis.key ? ` · ${p.analysis.key.key} ${p.analysis.key.mode}` : ""}
            {p.analysis.keyChanges?.length > 1 ? ` · ${p.analysis.keyChanges.length} keys` : ""}
            {p.analysis.hasStems ? " · stems ready" : ""}
            {p.analysis.notes ? ` · ${p.analysis.notes.length} notes` : ""}
            {p.analysis.verification?.amended ? ` · ${p.analysis.verification.amended} chords amended` : ""}
            {p.analysis.verification?.nc_filled ? ` · ${p.analysis.verification.nc_filled} N.C. filled` : ""}
          </p>
        )}
      </div>

      {imp && imp.log.length > 0 && (
        <div className="side-block">
          <div className="field-label">Log</div>
          <pre className="ana-log">{imp.log.slice(-30).join("\n")}</pre>
        </div>
      )}
    </>
  );
}
