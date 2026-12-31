import type { Bar } from "./song";
import { chordTones, pcOf } from "./theory";

/* Client for the local analysis server (analysis/server.py).
   The Vite dev server proxies /api -> http://127.0.0.1:8765. */

export type RealStepId = "demucs" | "beats" | "chords" | "key" | "notes";
export const REAL_STEPS: { id: RealStepId; label: string; tool: string; optional?: boolean; hint: string }[] = [
  { id: "demucs", label: "Split stems", tool: "Demucs", optional: true, hint: "Isolate drums, bass, other and vocals into separate tracks. Slowest step — run it only when you want the mixer stems." },
  { id: "beats", label: "Beats & tempo", tool: "Beat This!", hint: "Find the beat grid, downbeats and tempo so the chart lines up with the audio." },
  { id: "chords", label: "Chords", tool: "lv-chordia", hint: "Label which chord is playing at each moment of the song." },
  { id: "key", label: "Key", tool: "Chroma profiles", hint: "Estimate the song's key and mode from its pitch content." },
  { id: "notes", label: "Notes", tool: "Basic Pitch", optional: true, hint: "Transcribe the performed notes — verifies the detected chords and feeds the piano roll." },
];

/** `unavailable` = the server lacks the step's package (basic-pitch, Demucs);
    `cancelled` = the job was stopped while this step was pending. */
export type StepState = "queued" | "running" | "done" | "failed" | "cancelled" | "unavailable";
export type StepInfo = { state: StepState; pct?: number; seconds?: number; peakRamGb?: number; error?: string };
export type JobState = "queued" | "running" | "done" | "error" | "cancelled";
export type JobView = {
  id: string;
  state: JobState;
  steps: Partial<Record<RealStepId, StepInfo>>;
  error?: string | null;
  log: string[];
  audioName?: string;
};

/** One note from the Basic Pitch transcription step. */
export type NoteEvent = { pitch: number; start: number; end: number; amp: number };

export type SongAnalysis = {
  jobId: string;
  audioName: string;
  sourceUrl: string;
  stemUrls: Partial<Record<"drums" | "bass" | "other" | "vocals", string>>;
  hasStems: boolean;
  bpm: number | null;
  beats: number[] | null; // song seconds per beat index
  key: { key: string; mode: string; confidence: number } | null;
  chords: { start: number; end: number; chord: string }[] | null;
  notes: NoteEvent[] | null; // Basic Pitch transcription, when the step ran
  bars: Bar[] | null;
  totalBeats: number;
};

export const fileUrl = (jobId: string, rel: string) => `/api/jobs/${jobId}/files/${rel}`;

export async function health(): Promise<boolean> {
  try {
    const r = await fetch("/api/health", { signal: AbortSignal.timeout(2500) });
    return r.ok;
  } catch {
    return false;
  }
}

export async function startJob(file: File, steps: RealStepId[]): Promise<JobView> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("steps", steps.join(","));
  const r = await fetch("/api/jobs", { method: "POST", body: fd });
  if (!r.ok) throw new Error(`server rejected the job (${r.status}): ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export async function getJob(id: string): Promise<JobView> {
  const r = await fetch(`/api/jobs/${id}`);
  if (!r.ok) throw new Error(`job lookup failed (${r.status})`);
  return r.json();
}

/** Run more steps on a finished job; the server merges them into its results. */
export async function addSteps(id: string, steps: RealStepId[]): Promise<JobView> {
  const r = await fetch(`/api/jobs/${id}/steps`, { method: "POST", body: new URLSearchParams({ steps: steps.join(",") }) });
  if (!r.ok) throw new Error(`server rejected the extra steps (${r.status}): ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

type RawAnalysis = {
  stems?: Record<string, string>;
  beats?: { beats: number[]; downbeats: number[]; tempo_bpm: number | null };
  chords?: { start: number; end: number; chord: string }[];
  key?: { key: string; mode: string; confidence: number };
  notes?: NoteEvent[];
};

/* BTC (Harte notation) -> the app's chord-name syntax. Unknown qualities fall
   back to the plain root rather than producing an invalid chord. */
const QUAL_MAP: Record<string, string> = {
  "": "", maj: "", M: "", major: "",
  min: "m", m: "m", minor: "m", "-": "m",
  "5": "5", dim: "dim", "°": "dim", aug: "aug", "+": "aug",
  sus2: "sus2", sus4: "sus4", sus: "sus4", "7sus4": "7sus4",
  "6": "6", maj6: "6", M6: "6", min6: "m6", m6: "m6",
  "7": "7", dom7: "7", maj7: "maj7", M7: "maj7", min7: "m7", m7: "m7", "-7": "m7",
  dim7: "dim7", m7b5: "m7b5", min7b5: "m7b5", "ø": "m7b5", "ø7": "m7b5",
  aug7: "aug7", "9": "9", maj9: "maj9", min9: "m9", m9: "m9",
  add9: "add9", madd9: "madd9", "11": "11", m11: "m11", "13": "13", m13: "m13",
};

export function harteToApp(harte: string): string {
  const h = harte.trim();
  if (!h || h === "N" || h === "n" || h === "no chord" || h === "-") return "N.C.";
  const slash = h.indexOf("/");
  const main = slash >= 0 ? h.slice(0, slash) : h;
  const bass = slash >= 0 ? h.slice(slash + 1) : "";
  const ci = main.indexOf(":");
  const root = ci >= 0 ? main.slice(0, ci) : main;
  const qual = ci >= 0 ? main.slice(ci + 1) : "";
  const q = QUAL_MAP[qual];
  if (q === undefined) return pcOf(root) < 0 ? "N.C." : root; // unknown quality -> plain root
  let out = root + q;
  // Harte slash bass is a scale degree (e.g. /3), not a note name — only keep
  // it when it already looks like a note.
  if (/^[A-G][#b]?$/.test(bass)) out += "/" + bass;
  return out;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Repair detector glitches so bar counting stays on the beat grid: beats
    that land far too soon after their predecessor are double triggers and are
    dropped; gaps long enough to have swallowed beats get interpolated ones.
    Without this one extra beat shifts every later bar by a beat. */
export function cleanBeats(beats: number[]): number[] {
  if (beats.length < 3) return beats;
  const sorted = [...beats].sort((a, b) => a - b);
  const dedup = sorted.filter((b, i) => i === 0 || b - sorted[i - 1] > 0.02);
  if (dedup.length < 3) return dedup;
  const med = median(dedup.slice(1).map((b, i) => b - dedup[i]).filter((d) => d > 0)) || 0.5;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length; i++) {
    const prev = out[out.length - 1];
    const gap = dedup[i] - prev;
    if (gap < med * 0.55) continue; // double trigger — the grid already has a beat here
    const n = Math.max(1, Math.round(gap / med));
    for (let k = 1; k < n; k++) out.push(prev + (gap * k) / n);
    out.push(dedup[i]);
  }
  return out;
}

/** Median beat period (seconds) of a beat grid — used for tempo fallback. */
export function medianBeatGap(beats: number[] | null | undefined): number {
  if (!beats || beats.length < 2) return 0;
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).filter((d) => d > 0);
  return median(gaps);
}

/** Build a 4/4 chord chart from BTC segments + detected beat times. */
export function buildBars(chords: { start: number; end: number; chord: string }[], beats: number[]): Bar[] {
  const nBars = Math.max(1, Math.floor((beats.length - 1) / 4));
  const chordAt = (sec: number) => {
    const seg = chords.find((c) => sec >= c.start && sec < c.end);
    return seg ? harteToApp(seg.chord) : "N.C.";
  };
  const bars: Bar[] = [];
  for (let i = 0; i < nBars; i++) {
    const cells: { beat: number; name: string }[] = [];
    for (let b = 0; b < 4; b++) {
      const bi = i * 4 + b;
      if (bi >= beats.length - 1) break;
      const name = chordAt(beats[bi]);
      const last = cells[cells.length - 1];
      if (last && last.name === name) continue;
      cells.push({ beat: b, name });
    }
    if (!cells.length) cells.push({ beat: 0, name: "N.C." });
    bars.push({ cells });
  }
  return bars;
}

/** Fetch and assemble everything the player needs from a finished job. */
export async function loadResults(job: JobView): Promise<SongAnalysis> {
  if (job.state !== "done") throw new Error("job is not finished");
  const base = `/api/jobs/${job.id}/files/out`;
  const raw = (await (await fetch(`${base}/analysis.json`)).json()) as RawAnalysis;
  const ext = (job.audioName ?? "audio.wav").match(/\.[a-z0-9]+$/i)?.[0] ?? ".wav";

  const stemUrls: SongAnalysis["stemUrls"] = {};
  for (const s of ["drums", "bass", "other", "vocals"] as const) {
    const rel = raw.stems?.[s];
    if (rel) stemUrls[s] = fileUrl(job.id, `out/${rel}`);
  }

  let rawBeats = raw.beats?.beats ?? null;
  // The repaired grid is what the chart and the playhead both use.
  let beats = rawBeats ? cleanBeats(rawBeats) : null;
  // Align bar 1 to the first detected downbeat: beats before it are pickup or
  // count-in and would shift every later bar boundary by up to three beats.
  const downbeats = raw.beats?.downbeats ?? [];
  if (beats && beats.length > 8 && downbeats.length) {
    const firstDb = downbeats[0];
    let idx = 0;
    let best = Infinity;
    beats.forEach((b, i) => {
      const d = Math.abs(b - firstDb);
      if (d < best) { best = d; idx = i; }
    });
    const med = medianBeatGap(beats);
    if (idx > 0 && best < med * 0.6) beats = beats.slice(idx);
  }
  // Tempo fallback: if the tracker didn't report a BPM, derive it from the
  // cleaned grid so the UI never shows a blank tempo.
  const gap = medianBeatGap(beats);
  const bpm = raw.beats?.tempo_bpm ?? (gap > 0 ? Math.round(60 / gap) : null);
  return {
    jobId: job.id,
    audioName: job.audioName ?? "audio",
    sourceUrl: fileUrl(job.id, `source${ext}`),
    stemUrls,
    hasStems: Object.keys(stemUrls).length > 0,
    bpm,
    beats,
    key: raw.key ?? null,
    chords: raw.chords ?? null,
    notes: raw.notes?.length ? raw.notes : null,
    bars: beats && raw.chords ? buildBars(raw.chords, beats) : null,
    totalBeats: beats ? beats.length : 0,
  };
}

/* ---- beat-grid ↔ seconds helpers (shared by piano roll & chord verify) ---- */

/** Song seconds at a (fractional) beat index over a detected beat grid. */
export function secAtBeatGrid(b: number, grid: number[] | null | undefined, bpm = 120): number {
  if (!grid || grid.length < 2) return (b * 60) / bpm;
  const i = Math.min(grid.length - 1, Math.max(0, Math.floor(b)));
  const a = grid[i];
  const c = grid[Math.min(i + 1, grid.length - 1)];
  return a + (c - a) * Math.min(1, Math.max(0, b - i));
}

/** Fractional beat index at a song second (inverse of secAtBeatGrid). */
export function beatAtSecGrid(s: number, grid: number[] | null | undefined, bpm = 120): number {
  if (!grid || grid.length < 2) return (s * bpm) / 60;
  if (s <= grid[0]) return 0;
  if (s >= grid[grid.length - 1]) return grid.length - 1;
  let lo = 0;
  let hi = grid.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (grid[mid] <= s) lo = mid; else hi = mid;
  }
  return lo + (s - grid[lo]) / Math.max(1e-6, grid[hi] - grid[lo]);
}

/** Fraction (0–1) of a chord's pitch classes heard in [t0, t1) by the
    Basic Pitch transcription — the chord-verification score shown in the
    chord chart. Returns null when there is nothing to compare. */
export function chordMatch(notes: NoteEvent[] | null | undefined, chordName: string, t0: number, t1: number): number | null {
  if (!notes?.length || t1 <= t0) return null;
  const pcs = chordTones(chordName);
  if (!pcs.length) return null;
  const heard = new Set<number>();
  for (const n of notes) {
    if (n.end <= t0 || n.start >= t1) continue;
    heard.add(((n.pitch % 12) + 12) % 12);
  }
  if (!heard.size) return null;
  return pcs.filter((p) => heard.has(p)).length / pcs.length;
}
