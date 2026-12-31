import { useEffect, useState } from "react";
import { REAL_STEPS, type RealStepId } from "./analysis";
import { importPct, type ImportState, type ServerInfo } from "./importer";
import type { Track } from "./db";
import { Icon } from "./ui";
import { Equalizer } from "./Screens";

/* Shown in the centre pane while a song is being imported. Before this the
   player showed a blank 8-bar chart (20 s of silence at the demo tempo) and a
   play button that did nothing audible, which read as a broken import. */

type Props = {
  title: string;
  audioName?: string;
  imp: ImportState | null;
  server: ServerInfo;
  track: Track | null | undefined;
  /** Analysis is in; the decoded audio is being loaded into the player. */
  loadingAudio: boolean;
  onRetry: () => void;
  onCancel: () => void;
};

type Mode = "queued" | "waiting" | "uploading" | "analysing" | "loading" | "error" | "cancelled";

const R = 54;
const CIRC = 2 * Math.PI * R;
const elapsedText = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function StepRow({ id, info }: { id: RealStepId; info: NonNullable<ImportState["steps"][RealStepId]> }) {
  const step = REAL_STEPS.find((s) => s.id === id)!;
  const pct = info.state === "done" ? 100 : info.pct ?? 0;
  const state = info.state;
  const settled = state === "done" || state === "failed" || state === "cancelled" || state === "unavailable";
  return (
    <li className={`imp-step ${state}`} data-step={id} title={state === "unavailable" ? info.error : undefined}>
      <span className="imp-step-dot" aria-hidden="true">
        {state === "running" ? <Equalizer bars={3} /> : state === "done" ? <Icon name="check" size={12} /> : state === "failed" ? <Icon name="x" size={12} /> : null}
      </span>
      <span className="imp-step-name">{step.label}<em>{step.tool}{step.optional ? " · optional" : ""}</em></span>
      <span className="imp-step-val">
        {state === "done" ? info.seconds !== undefined ? `${Math.round(info.seconds)}s` : "Done"
          : state === "failed" ? "Failed"
            : state === "running" ? `${Math.floor(pct)}%`
              : state === "cancelled" ? "Cancelled"
                : state === "unavailable" ? "Not installed" : "Queued"}
      </span>
      <span className="imp-step-bar" aria-hidden="true"><i style={{ transform: `scaleX(${settled ? (state === "done" ? 1 : 0) : Math.max(0.03, pct / 100)})` }} /></span>
    </li>
  );
}

export default function ImportStage({ title, audioName, imp, server, track, loadingAudio, onRetry, onCancel }: Props) {
  const mode: Mode = loadingAudio
    ? "loading"
    : !imp
      ? track?.state === "error" ? "error" : "queued"
      : imp.phase === "idle" || imp.phase === "done" ? "queued" : imp.phase;
  const [now, setNow] = useState(Date.now());
  const live = mode === "waiting" || mode === "uploading" || mode === "analysing" || mode === "loading";
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live]);

  const pct = importPct(imp);
  const stepIds = (Object.keys(imp?.steps ?? {}) as RealStepId[]).filter((id) => REAL_STEPS.some((s) => s.id === id));
  const running = REAL_STEPS.find((s) => imp?.steps[s.id]?.state === "running");
  const log = (imp?.log ?? []).filter((l) => l.trim() && !/^\s*\$/.test(l)).slice(-4);
  const error = imp?.phase === "error" || imp?.phase === "cancelled" ? imp.error : track?.state === "error" ? track.error : null;

  const head = {
    queued: ["Queued", "Waiting for the song ahead of it to finish"],
    waiting: ["Waiting for the analysis engine", server.ok === false
      ? "It starts with the dev server and usually takes a few seconds — this continues by itself once it is up."
      : "Connecting to the analysis engine…"],
    uploading: ["Sending audio", audioName ? audioName : title],
    analysing: ["Analysing", running ? `${running.label} · ${running.tool}` : "Starting the analysis…"],
    loading: ["Loading into the player", "Decoding the audio so playback can start"],
    error: ["Analysis didn't finish", error ?? "Something went wrong"],
    cancelled: ["Analysis cancelled", "The song is saved in your library — you can retry any time"],
  }[mode] as [string, string];

  return (
    <div className={`import-stage mode-${mode}`} role="status" aria-live="polite" aria-busy={live}>
      <div className="imp-card">
        <div className="imp-ring-wrap">
          <svg className="imp-ring" viewBox="0 0 128 128" width="128" height="128" aria-hidden="true">
            <circle className="imp-ring-track" cx="64" cy="64" r={R} />
            <circle className="imp-ring-fill" cx="64" cy="64" r={R}
              style={{ strokeDasharray: CIRC, strokeDashoffset: CIRC * (1 - (mode === "loading" ? 1 : pct) / 100) }} />
          </svg>
          <div className="imp-ring-center" aria-hidden="true">
            {mode === "error" ? <Icon name="alert" size={30} />
              : mode === "cancelled" ? <Icon name="x" size={28} />
                : mode === "loading" ? <Icon name="check" size={34} />
                  : mode === "analysing" ? <b key={pct}>{pct}<small>%</small></b>
                    : <Equalizer bars={5} />}
          </div>
        </div>

        <div className="imp-copy">
          <p className="eyebrow">Importing</p>
          <h2>{title}</h2>
          <p className="imp-head" key={head[0]}>{head[0]}</p>
          <p className="imp-sub">{head[1]}</p>
        </div>

        {mode === "analysing" && stepIds.length > 0 && (
          <ol className="imp-steps">
            {stepIds.map((id) => imp!.steps[id] && <StepRow key={id} id={id} info={imp!.steps[id]!} />)}
          </ol>
        )}
        {(mode === "waiting" || mode === "uploading" || mode === "queued") && (
          <div className={`indeterminate ${mode === "queued" ? "dim" : ""}`} aria-hidden="true"><i /></div>
        )}
        {mode === "loading" && <div className="indeterminate" aria-hidden="true"><i /></div>}

        {live && imp && (
          <p className="imp-meta"><span>{elapsedText(now - imp.startedAt)} elapsed</span><span>Playback unlocks when the chart is ready</span></p>
        )}
        {log.length > 0 && (mode === "analysing" || mode === "error" || mode === "cancelled") && (
          <pre className="imp-log" aria-hidden="true">{log.join("\n")}</pre>
        )}

        <div className="imp-actions">
          {(mode === "error" || mode === "cancelled") && (
            <button type="button" className="btn btn-primary" onClick={onRetry}><Icon name="restart" size={14} />Retry analysis</button>
          )}
          {(mode === "waiting" || mode === "uploading" || mode === "analysing" || mode === "queued") && (
            <button type="button" className="btn btn-secondary" onClick={onCancel}><Icon name="x" size={14} />Cancel</button>
          )}
        </div>
      </div>
    </div>
  );
}
