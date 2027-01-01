import { useSyncExternalStore } from "react";
import { db, type Track } from "./db";
import {
  addSteps, fileUrl, getJob, keyLabel, loadResults, startJob, timeSignatureLabel,
  type JobView, type RealStepId, type SongAnalysis,
} from "./analysis";

/* App-wide analysis runner. Importing used to live inside the song screen, so
   pressing Back mid-analysis orphaned the job: the library row sat at 0%,
   disabled, and nothing ever applied the results. This module owns the whole
   lifecycle instead — waiting for the server, uploading, polling, persisting
   to Dexie — and the UI just observes its state. One job runs at a time; the
   rest queue behind it. */

export type ImportPhase = "idle" | "waiting" | "uploading" | "analysing" | "done" | "error" | "cancelled";

export type ImportState = {
  trackId: number;
  jobId: string | null;
  phase: ImportPhase;
  steps: JobView["steps"];
  /** The server's log tail, verbatim. */
  log: string[];
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
};

export type ServerInfo = { ok: boolean | null; capabilities: Partial<Record<RealStepId, boolean>> };

/** The pass every new song gets. Steps the server can't run are dropped. */
export const QUICK_STEPS: RealStepId[] = ["beats", "chords", "key", "notes"];
/** Steps the core pipeline always has; the optional ones depend on the server's capabilities. */
const CORE_STEPS: RealStepId[] = ["beats", "chords", "key"];

const states = new Map<number, ImportState>();
const listeners = new Set<() => void>();
const serverListeners = new Set<() => void>();
let server: ServerInfo = { ok: null, capabilities: {} };
let watching = false;
// Set by cancelTrack(); each run consumes its own entry, so a stale flag can
// never swallow a later retry.
const cancelRequested = new Set<number>();
let chain: Promise<unknown> = Promise.resolve();
let resumed = false;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function set(trackId: number, patch: Partial<ImportState>) {
  const prev = states.get(trackId);
  states.set(trackId, {
    trackId, jobId: null, phase: "idle", steps: {}, log: [], error: null, startedAt: Date.now(), finishedAt: null,
    ...prev, ...patch,
  });
  listeners.forEach((l) => l());
}

/* ---- server presence + capabilities (polled, so the UI reflects restarts) ---- */

async function probe(): Promise<boolean> {
  let next: ServerInfo;
  try {
    const r = await fetch("/api/health", { signal: AbortSignal.timeout(2500), cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { capabilities?: Record<string, boolean> };
    next = { ok: true, capabilities: j.capabilities ?? {} };
  } catch {
    next = { ok: false, capabilities: {} };
  }
  // Keep the same object while nothing changed, so subscribers don't re-render every poll.
  if (JSON.stringify(next) !== JSON.stringify(server)) {
    server = next;
    serverListeners.forEach((l) => l());
  }
  return next.ok === true;
}

/** Resolve once the analysis server answers; never rejects. False when cancelled. */
async function waitServer(trackId: number): Promise<boolean> {
  while (!(await probe())) {
    if (cancelRequested.has(trackId)) return false;
    await sleep(2000);
  }
  return true;
}

function watchServer() {
  if (watching) return;
  watching = true;
  void probe();
  window.setInterval(() => void probe(), 4000);
}

/* ---- persistence helpers ---- */

function overallPct(steps: JobView["steps"]): number {
  // Steps that will never run (not installed, failed, cancelled) sit outside
  // the total, or the bar would stall short of 100%.
  const all = Object.values(steps).filter((s) => s && s.state !== "unavailable" && s.state !== "failed" && s.state !== "cancelled");
  if (!all.length) return 0;
  const done = all.filter((s) => s?.state === "done").length;
  const running = all.find((s) => s?.state === "running");
  return Math.min(100, Math.round(((done + (running ? (running.pct ?? 0) / 100 : 0)) / all.length) * 100));
}

async function updateTrack(trackId: number, patch: Partial<Track>) {
  try { await db.tracks.update(trackId, { ...patch, updatedAt: Date.now() }); } catch { /* storage unavailable */ }
}

/** The song's audio as a File the server accepts: IndexedDB first, else the
    copy the server kept for a previous job (songs imported before the library
    was persisted have no stored blob). */
async function audioFile(t: Track): Promise<File | null> {
  const rec = await db.audio.get(t.id).catch(() => null);
  if (rec) return new File([rec.blob], rec.name || t.audioName || "audio", { type: rec.blob.type || "application/octet-stream" });
  if (!t.jobId || !t.audioName) return null;
  const ext = t.audioName.match(/\.[a-z0-9]+$/i)?.[0] ?? ".mp3";
  try {
    const r = await fetch(fileUrl(t.jobId, `source${ext}`));
    if (!r.ok) return null;
    const blob = await r.blob();
    await db.audio.put({ id: t.id, blob, name: t.audioName });
    return new File([blob], t.audioName, { type: blob.type || "application/octet-stream" });
  } catch {
    return null;
  }
}

async function finish(trackId: number, job: JobView) {
  const sa: SongAnalysis = await loadResults(job);
  const lastBeat = sa.beats?.[sa.beats.length - 1] ?? 0;
  const lastChord = sa.chords?.[sa.chords.length - 1]?.end ?? 0;
  const keyRuns = sa.keyChanges.length > 1
    ? [...new Set(sa.keyChanges.map((k) => keyLabel(k)))]
    : [];
  const tempos = [...new Set(sa.tempoChanges.map((t) => String(Math.round(t.bpm))))];
  await updateTrack(trackId, {
    analysis: sa,
    jobId: job.id,
    key: sa.key ? keyLabel(sa.key) : "Not detected",
    bpm: sa.bpm ?? 0,
    timeSignature: timeSignatureLabel(sa.timeSignature),
    keyChanges: keyRuns.length > 1 ? keyRuns : undefined,
    tempoChanges: tempos.length > 1 ? tempos : undefined,
    duration: Math.round(Math.max(lastBeat, lastChord)),
    progress: 100,
    state: "ready",
    error: null,
  });
  set(trackId, { phase: "done", jobId: job.id, finishedAt: Date.now() });
  // Cache the audio bytes in IndexedDB for server-backed (batch) songs so the
  // library keeps every song self-contained and reopenable offline.
  void (async () => {
    try {
      if (await db.audio.get(trackId)) return;
      const r = await fetch(sa.sourceUrl);
      if (!r.ok) return;
      const blob = await r.blob();
      if (blob.size) await db.audio.put({ id: trackId, blob, name: sa.audioName });
    } catch { /* the server copy still plays while it is up */ }
  })();
}

async function fail(trackId: number, error: string) {
  cancelRequested.delete(trackId);
  await updateTrack(trackId, { state: "error", error });
  set(trackId, { phase: "error", error, finishedAt: Date.now() });
}

/* ---- the run itself ---- */

async function run(trackId: number, wanted: RealStepId[], reuseJob: boolean) {
  if (cancelRequested.delete(trackId)) return; // cancelled while queued behind another song
  const t = await db.tracks.get(trackId);
  if (!t) return;
  set(trackId, { phase: "waiting", steps: {}, log: [], error: null, jobId: t.jobId ?? null, startedAt: Date.now(), finishedAt: null });
  await updateTrack(trackId, { state: "analysing", error: null, progress: 0 });
  try {
    if (!(await waitServer(trackId))) { await fail(trackId, "Cancelled"); return; }
    const steps = wanted.filter((s) => CORE_STEPS.includes(s) || server.capabilities[s] !== false);
    if (!steps.length) { await fail(trackId, "None of the selected steps can run on this machine — the analysis server is missing the packages they need."); return; }

    let job: JobView | null = null;
    if (reuseJob && t.jobId) {
      try {
        const prev = await getJob(t.jobId);
        if (prev.state === "done") {
          // A batch job can finish before its library row is picked up: use its
          // results straight away. A song that already has results runs extras.
          if (!t.analysis) { await finish(trackId, prev); return; }
          job = await addSteps(t.jobId, steps);
        } else if (prev.state === "error") {
          // A finished job already holds this song's audio; extra passes merge into its results.
          job = await addSteps(t.jobId, steps);
        } else if (prev.state === "queued" || prev.state === "running") {
          job = prev; // still in flight from before the app was closed — adopt it
        }
      } catch { /* unknown job (server restarted) — start a fresh one below */ }
    }
    if (!job) {
      const file = await audioFile(t);
      if (!file) { await fail(trackId, "The audio for this song is missing. Remove it from the library and add the file again."); return; }
      if (cancelRequested.has(trackId)) { await fail(trackId, "Cancelled"); return; }
      set(trackId, { phase: "uploading" });
      try { job = await startJob(file, steps); } catch (e) { await fail(trackId, e instanceof Error ? e.message : String(e)); return; }
    }
    set(trackId, { phase: "analysing", jobId: job.id, steps: job.steps, log: job.log });
    await updateTrack(trackId, { jobId: job.id, audioName: job.audioName ?? t.audioName });

    let misses = 0;
    for (;;) {
      await sleep(1000);
      if (cancelRequested.delete(trackId)) {
        // Cancelled while the upload was in flight: the job exists by now, so stop it server-side too.
        void fetch(`/api/jobs/${job.id}/cancel`, { method: "POST" }).catch(() => { /* older servers cannot cancel */ });
        await fail(trackId, "Cancelled");
        return;
      }
      let j: JobView | null = null;
      try { j = await getJob(job.id); } catch { misses++; }
      if (!j) {
        if (misses >= 5) { await fail(trackId, "Lost contact with the analysis server while it was working. Check that it is still running, then retry."); return; }
        continue;
      }
      misses = 0;
      set(trackId, { steps: j.steps, log: j.log, jobId: j.id });
      await updateTrack(trackId, { progress: overallPct(j.steps) });
      if (j.state === "done") { await finish(trackId, j); return; }
      if (j.state === "error") { await fail(trackId, j.error || "The analysis server reported an error — see the log for details."); return; }
      if (j.state === "cancelled") {
        cancelRequested.delete(trackId);
        await updateTrack(trackId, { state: "error", error: "Cancelled" });
        set(trackId, { phase: "cancelled", finishedAt: Date.now() });
        return;
      }
    }
  } catch (e) {
    await fail(trackId, e instanceof Error ? e.message : String(e));
  }
}

const enqueue = (fn: () => Promise<void>) => {
  chain = chain.then(fn, fn);
  return chain;
};

/* ---- public API ---- */

/** Analyse (or finish analysing) a song. `steps` defaults to the quick pass;
    `reuseJob` reuses the song's existing server job so extra passes merge. */
export function analyseTrack(trackId: number, steps: RealStepId[] = QUICK_STEPS, opts: { reuseJob?: boolean } = {}) {
  return enqueue(() => run(trackId, steps, opts.reuseJob ?? true));
}

export const retryTrack = (trackId: number) => analyseTrack(trackId);

export function cancelTrack(trackId: number) {
  const s = states.get(trackId);
  if (s && !["waiting", "uploading", "analysing"].includes(s.phase)) return;
  cancelRequested.add(trackId);
  if (s?.phase === "analysing" && s.jobId) {
    void fetch(`/api/jobs/${s.jobId}/cancel`, { method: "POST" }).catch(() => { /* older servers cannot cancel; the client simply stops listening */ });
  }
  void updateTrack(trackId, { state: "error", error: "Cancelled", progress: 0 });
  set(trackId, { phase: "cancelled", finishedAt: Date.now() });
}

/** Pick up songs that were mid-analysis when the app was closed. */
async function resumeAll() {
  if (resumed) return;
  resumed = true;
  const pending = await db.tracks.where("state").anyOf("queued", "analysing").toArray().catch(() => [] as Track[]);
  for (const t of pending) void analyseTrack(t.id);
}

/** Start server watching and resume interrupted songs; call once from the app root. */
export function initImporter() {
  watchServer();
  void resumeAll();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const subscribeServer = (l: () => void) => { serverListeners.add(l); return () => { serverListeners.delete(l); }; };
const snapshot = () => server;

/** Live import state for one song (null when it has never been imported in this session). */
export function useImportState(trackId: number): ImportState | null {
  return useSyncExternalStore(subscribe, () => states.get(trackId) ?? null);
}

/** Analysis server presence + which optional steps it can run. */
export function useServerInfo(): ServerInfo {
  return useSyncExternalStore(subscribeServer, snapshot, snapshot);
}

export const importBusy = (s: ImportState | null) => !!s && (s.phase === "waiting" || s.phase === "uploading" || s.phase === "analysing");

/** Overall progress of an import, 0–100. */
export const importPct = (s: ImportState | null) => (s ? overallPct(s.steps) : 0);
