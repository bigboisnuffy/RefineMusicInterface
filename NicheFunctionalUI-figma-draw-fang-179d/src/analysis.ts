import type { Bar } from "./song";
import { pcOf } from "./theory";

/* Client for the local analysis server (analysis/server.py).
   The Vite dev server proxies /api -> http://127.0.0.1:8765. */

export type RealStepId = "demucs" | "beats" | "chords" | "key";
export const REAL_STEPS: { id: RealStepId; label: string; tool: string; optional?: boolean }[] = [
  { id: "demucs", label: "Split stems", tool: "Demucs", optional: true },
  { id: "beats", label: "Beats & tempo", tool: "Beat This!" },
  { id: "chords", label: "Chords", tool: "lv-chordia" },
  { id: "key", label: "Key", tool: "Chroma profiles" },
];

export type StepInfo = { state: "queued" | "running" | "done" | "failed"; pct?: number; seconds?: number; peakRamGb?: number; error?: string };
export type JobView = {
  id: string;
  state: "queued" | "running" | "done" | "error";
  steps: Partial<Record<RealStepId, StepInfo>>;
  error?: string | null;
  log: string[];
  audioName?: string;
};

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

/** Repair detector glitches so bar counting stays on the downbeats: a beat
    that lands far too soon after its predecessor is a double trigger and is
    dropped; a gap long enough to have swallowed a beat gets interpolated
    ones. Without this one extra beat shifts every later bar by a beat. */
export function cleanBeats(beats: number[]): number[] {
  if (beats.length < 3) return beats;
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).filter((d) => d > 0).sort((a, b) => a - b);
  const med = gaps[Math.floor(gaps.length / 2)] || 0.5;
  const out = [beats[0]];
  for (let i = 1; i < beats.length; i++) {
    const prev = out[out.length - 1];
    const gap = beats[i] - prev;
    const n = Math.round(gap / med);
    for (let k = 1; k < n; k++) out.push(prev + (gap * k) / n);
    if (gap > med * 0.5) out.push(beats[i]);
  }
  return out;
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

  const rawBeats = raw.beats?.beats ?? null;
  // The repaired grid is what the chart and the playhead both use.
  const beats = rawBeats ? cleanBeats(rawBeats) : null;
  return {
    jobId: job.id,
    audioName: job.audioName ?? "audio",
    sourceUrl: fileUrl(job.id, `source${ext}`),
    stemUrls,
    hasStems: Object.keys(stemUrls).length > 0,
    bpm: raw.beats?.tempo_bpm ?? null,
    beats,
    key: raw.key ?? null,
    chords: raw.chords ?? null,
    bars: beats && raw.chords ? buildBars(raw.chords, beats) : null,
    totalBeats: beats ? beats.length : 0,
  };
}
