import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { StemId } from "./audio";
import { PLAYLIST, SECTION_TONE, type Section } from "./song";
import type { ControlCommand, KeyBinds, MidiBinds } from "./controls";
import { prettyCombo } from "./controls";
import { Icon } from "./ui";
import { StemMixer } from "./Dock";
import { STEMS, type LeftTab, type NamedLoop, type StemState } from "./workbench";
import { REAL_STEPS, type JobView, type RealStepId, type SongAnalysis } from "./analysis";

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
  serverOk: boolean | null;
  job: JobView | null;
  analysis: SongAnalysis | null;
  audioState: "none" | "loading" | "ready" | "error";
  onStartJob: (file: File, steps: RealStepId[]) => void;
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
  const runningStep = p.job && p.job.state !== "done" && p.job.state !== "error"
    ? REAL_STEPS.find((s) => p.job!.steps[s.id]?.state === "running")
    : undefined;
  const badge =
    p.tab === "songs" ? `${PLAYLIST.length}`
      : p.tab === "loops" ? `${p.named.length} saved`
        : p.tab === "sections" ? `${p.sections.length}`
          : p.tab === "mixer" ? (p.stemsReady ? "Ready" : `${Math.floor(p.stemsPct)}%`)
            : p.tab === "analysis"
              ? p.serverOk === false ? "Offline"
                : p.job?.state === "error" ? "Failed"
                  : runningStep ? `${Math.floor(p.job?.steps[runningStep.id]?.pct ?? 0)}%`
                    : p.analysis ? "Loaded" : "Idle"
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

/* ---- real analysis job console ---- */

function AnalysisTab({ p }: { p: Props }) {
  const [file, setFile] = useState<File | null>(null);
  const [steps, setSteps] = useState<RealStepId[]>(["demucs", "beats", "chords", "key"]);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const job = p.job;
  const busy = !!job && job.state !== "done" && job.state !== "error";
  const stepInfo = (id: RealStepId) => job?.steps[id];

  const toggle = (id: RealStepId) =>
    setSteps((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <>
      <div className="side-block">
        <div className="field-label">Audio file</div>
        <button type="button" className="btn btn-sm btn-wide" onClick={() => fileRef.current?.click()} disabled={busy}>
          <Icon name="music" size={14} />{file ? file.name : "Choose audio…"}
        </button>
        <input ref={fileRef} type="file" accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a" hidden
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {p.serverOk === false && (
          <p className="ana-warn"><Icon name="alert" size={12} />Analysis server offline — run <code>python analysis/server.py</code> in the project venv.</p>
        )}
        {p.serverOk === true && !p.analysis && !job && (
          <p className="hint">Demucs stem separation is optional — untick it to analyse beats, chords and key on the mix only.</p>
        )}
      </div>

      <div className="side-block">
        <div className="field-label">Steps</div>
        <div className="ana-steps">
          {REAL_STEPS.map((s) => {
            const info = stepInfo(s.id);
            const on = steps.includes(s.id);
            return (
              <label key={s.id} className={`ana-step ${info?.state === "done" ? "ok" : info?.state === "failed" ? "fail" : info?.state === "running" ? "run" : ""}`}>
                <input type="checkbox" checked={on} disabled={busy || (!!info && info.state !== "queued" && info.state !== "failed")}
                  onChange={() => toggle(s.id)} />
                <span className="ana-step-name">{s.label}<em>{s.tool}{s.optional ? " · optional" : ""}</em></span>
                <span className="ana-step-state">
                  {info?.state === "done" ? `${info.seconds?.toFixed(0)}s`
                    : info?.state === "failed" ? "Failed"
                      : info?.state === "running" ? `${Math.floor(info.pct ?? 0)}%`
                        : info?.state === "queued" ? "Queued" : ""}
                </span>
              </label>
            );
          })}
        </div>
        <div className="side-actions">
          <button type="button" className="btn btn-sm btn-accent-soft btn-wide"
            disabled={!file || p.serverOk !== true || busy || !steps.length}
            onClick={() => file && p.onStartJob(file, steps)}>
            <Icon name="play" size={14} />{busy ? "Analysing…" : "Run analysis"}
          </button>
        </div>
        {job?.state === "error" && <p className="ana-warn"><Icon name="alert" size={12} />{job.error}</p>}
        {p.audioState === "loading" && <p className="hint">Loading audio into the player…</p>}
        {p.audioState === "error" && <p className="ana-warn"><Icon name="alert" size={12} />Could not decode the audio file.</p>}
        {p.analysis && (
          <p className="ana-done"><Icon name="check" size={12} />
            Loaded <b>{p.analysis.audioName}</b>
            {p.analysis.bpm ? ` · ${p.analysis.bpm} bpm` : ""}
            {p.analysis.key ? ` · ${p.analysis.key.key} ${p.analysis.key.mode}` : ""}
            {p.analysis.hasStems ? " · stems ready" : ""}
          </p>
        )}
        {p.analysis && p.onResetAnalysis && (
          <button type="button" className="btn btn-sm btn-wide" onClick={p.onResetAnalysis} disabled={busy}>
            <Icon name="back" size={14} />Back to demo chart
          </button>
        )}
      </div>

      {job && job.log.length > 0 && (
        <div className="side-block">
          <div className="field-label">Log</div>
          <pre className="ana-log">{job.log.slice(-30).join("\n")}</pre>
        </div>
      )}
    </>
  );
}
