import type { Bar, Cell } from "./song";
import { chordTones, pcOf } from "./theory";

/* Client for the local analysis server (analysis/server.py).
   The Vite dev server proxies /api -> http://127.0.0.1:8765. */

export type RealStepId = "demucs" | "beats" | "chords" | "key" | "notes";
export const REAL_STEPS: { id: RealStepId; label: string; tool: string; optional?: boolean; hint: string }[] = [
  { id: "demucs", label: "Split stems", tool: "Demucs", optional: true, hint: "Isolate drums, bass, other and vocals into separate tracks. Slowest step — run it only when you want the mixer stems." },
  { id: "beats", label: "Beats, tempo & meter", tool: "Beat This!", hint: "Find the beat grid, downbeats, tempo changes and time signature so the chart lines up with the audio." },
  { id: "chords", label: "Chords", tool: "lv-chordia + notes", hint: "Label which chord is playing at each moment — then cross-check with the detected notes and drop spurious segments." },
  { id: "key", label: "Key & modulations", tool: "S-KEY (ChromaNet)", hint: "Estimate the song's key, mode and any key changes from its chroma content." },
  { id: "notes", label: "Notes", tool: "Basic Pitch", hint: "Transcribe the performed notes — verifies and amends the detected chords and feeds the piano roll." },
];

/** `unavailable` = the server lacks the step's package; `cancelled` = the job was stopped while this step was pending. */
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

/** One transcribed note event (seconds). */
export type NoteEvent = { pitch: number; start: number; end: number; amp: number };

export type TimeSignature = { numerator: number; denominator: number; beatsPerBar: number };
export type TimeSignatureChange = TimeSignature & { time: number; beat: number };
export type TempoChange = { time: number; beat: number; bpm: number };
export type KeyChange = {
  start: number; end: number;
  startBeat?: number; endBeat?: number;
  key: string; mode: "major" | "minor"; confidence: number;
};
export type KeyInfo = { key: string; mode: string; confidence: number; engine?: string };
/** One cleaned chord segment from the analysis server (times in song seconds, Harte chord label). */
export type ChordSegment = {
  start: number; end: number; chord: string;
  confidence?: number; amended?: boolean; original?: string;
};
/** A chord block on the beat timeline (beats, exact — may be fractional). */
export type ChordBlock = { start: number; end: number; name: string };
export type Verification = { notes_engine?: string; segments?: number; amended?: number; nc_filled?: number; removed?: number };

export type SongAnalysis = {
  jobId: string;
  audioName: string;
  sourceUrl: string;
  stemUrls: Partial<Record<"drums" | "bass" | "other" | "vocals", string>>;
  hasStems: boolean;
  bpm: number | null;
  beats: number[] | null; // song seconds per beat index
  key: KeyInfo | null;
  /** Key regions covering the whole song; one entry when the key never changes. */
  keyChanges: KeyChange[];
  /** Detected tempo map; one entry for steady-tempo songs. */
  tempoChanges: TempoChange[];
  timeSignature: TimeSignature;
  timeSignatureChanges: TimeSignatureChange[];
  chords: ChordSegment[] | null; // cleaned (and notes-amended) server segments
  notes: NoteEvent[] | null; // transcription, when the step ran
  bars: Bar[] | null;
  beatsPerBar: number;
  totalBeats: number;
  notesEngine?: string | null;
  verification?: Verification | null;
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

/** Queue every supported audio file in a local folder (a path on the server machine). */
export async function startBatch(path: string, steps: RealStepId[]): Promise<{ count: number; jobs: JobView[] }> {
  const r = await fetch("/api/jobs/batch", {
    method: "POST",
    body: new URLSearchParams({ path, steps: steps.join(",") }),
  });
  if (!r.ok) throw new Error(`server rejected the batch (${r.status}): ${(await r.text()).slice(0, 200)}`);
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

type RawChord = { start: number; end: number; chord: string; confidence?: number; amended?: boolean; original?: string };
type RawBeats = {
  beats: number[]; downbeats: number[]; tempo_bpm: number | null;
  tempo_changes?: { time: number; beat?: number; bpm: number }[];
  time_signature?: { numerator?: number; denominator?: number; beats_per_bar?: number };
  time_signature_changes?: { time?: number; beat?: number; numerator?: number; denominator?: number; beats_per_bar?: number }[];
};
type RawKey = {
  key: string; mode: string; confidence: number; engine?: string;
  changes?: { start: number; end: number; key: string; mode?: string; confidence?: number }[];
};
type RawAnalysis = {
  stems?: Record<string, string>;
  beats?: RawBeats;
  chords?: RawChord[];
  key?: RawKey;
  notes?: NoteEvent[];
  notes_engine?: string;
  verification?: Verification;
};

/* Harte notation -> the app's chord-name syntax. Unknown qualities fall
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

/** First/last interval of a beat grid, used to extrapolate past either edge. */
const edgeGap = (grid: number[], atEnd: boolean) => {
  const i = atEnd ? grid.length - 1 : 1;
  const g = atEnd ? grid[i] - grid[i - 1] : grid[i] - grid[i - 1];
  return g > 1e-4 ? g : 0.5;
};

/** Song seconds at a (fractional) beat index over a detected beat grid. */
export function secAtBeatGrid(b: number, grid: number[] | null | undefined, bpm = 120): number {
  if (!grid || grid.length < 2) return (b * 60) / bpm;
  if (b < 0) return grid[0] + b * edgeGap(grid, false);
  const last = grid.length - 1;
  if (b >= last) return grid[last] + (b - last) * edgeGap(grid, true);
  const i = Math.floor(b);
  const a = grid[i];
  const c = grid[i + 1];
  return a + (c - a) * (b - i);
}

/** Fractional beat index at a song second (inverse of secAtBeatGrid). Extrapolates
    past the last detected beat with its last interval so a trailing chord or
    note maps to a sensible beat instead of collapsing onto the last beat. */
export function beatAtSecGrid(s: number, grid: number[] | null | undefined, bpm = 120): number {
  if (!grid || grid.length < 2) return (s * bpm) / 60;
  if (s <= grid[0]) return 0;
  const last = grid.length - 1;
  if (s >= grid[last]) return last + (s - grid[last]) / edgeGap(grid, true);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (grid[mid] <= s) lo = mid; else hi = mid;
  }
  return lo + (s - grid[lo]) / Math.max(1e-6, grid[hi] - grid[lo]);
}

/* ---- time signature, tempo map, key regions ---- */

const clampBpb = (n: number | undefined, fallback = 4) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 2 && v <= 16 ? v : fallback;
};

function normalizeTimeSignature(raw: RawBeats | undefined): TimeSignature {
  const ts = raw?.time_signature;
  const numerator = clampBpb(ts?.numerator, 4);
  const denominator = [2, 4, 8, 16].includes(Number(ts?.denominator)) ? Number(ts?.denominator) : 4;
  const beatsPerBar = clampBpb(ts?.beats_per_bar, numerator);
  return { numerator, denominator, beatsPerBar };
}

function normalizeTempoChanges(raw: RawBeats | undefined, beats: number[] | null, bpm: number | null): TempoChange[] {
  const grid = beats && beats.length > 1 ? beats : null;
  const baseBpm = bpm ?? (grid ? 60 / medianBeatGap(grid) : 120);
  const list = raw?.tempo_changes ?? [];
  const out: TempoChange[] = [];
  for (const c of list) {
    const t = Number(c.time);
    const b = Number(c.bpm);
    if (!Number.isFinite(t) || !Number.isFinite(b) || b <= 0) continue;
    let beat = grid ? beatAtSecGrid(t, grid, baseBpm) : Number(c.beat);
    if (!Number.isFinite(beat)) beat = 0;
    const item: TempoChange = { time: t, beat: Math.max(0, beat), bpm: b };
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.bpm - b) < 0.5 && Math.abs(prev.beat - beat) < 0.5) continue;
    out.push(item);
  }
  if (!out.length) return [{ time: grid?.[0] ?? 0, beat: 0, bpm: Math.round(baseBpm * 10) / 10 }];
  out.sort((a, b) => a.beat - b.beat);
  // Always cover beat 0, so lookups before the first change have an answer.
  if (out[0].beat > 0.01) out.unshift({ time: grid?.[0] ?? 0, beat: 0, bpm: out[0].bpm });
  return out;
}

const normMode = (m: string | undefined): "major" | "minor" => (String(m).toLowerCase().startsWith("min") ? "minor" : "major");

function normalizeKeyChanges(rawKey: RawKey | undefined, beats: number[] | null, bpm: number | null, totalBeats: number, duration: number): KeyChange[] {
  if (!rawKey) return [];
  const grid = beats && beats.length > 1 ? beats : null;
  const baseBpm = bpm ?? 120;
  const beatAt = (s: number) => (grid ? beatAtSecGrid(s, grid, baseBpm) : (s * baseBpm) / 60);
  const raw = (rawKey.changes ?? [])
    .filter((c) => c && Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start && c.key)
    .map((c) => ({
      start: Math.max(0, c.start),
      end: Math.max(0, c.end),
      key: String(c.key).trim(),
      mode: normMode(c.mode ?? rawKey.mode),
      confidence: Number.isFinite(c.confidence) ? Number(c.confidence) : 0,
    }))
    .sort((a, b) => a.start - b.start);
  if (!raw.length) {
    return [{ start: 0, end: Math.max(1, duration || grid?.[grid.length - 1] || 1), startBeat: 0, endBeat: totalBeats, key: rawKey.key, mode: normMode(rawKey.mode), confidence: rawKey.confidence ?? 0 }];
  }
  const merged: typeof raw = [];
  for (const seg of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.key === seg.key && prev.mode === seg.mode && seg.start - prev.end < 1.5) {
      prev.end = Math.max(prev.end, seg.end);
      prev.confidence = Math.max(prev.confidence, seg.confidence);
    } else if (prev && seg.start < prev.end) {
      merged.push({ ...seg, start: prev.end });
    } else {
      merged.push({ ...seg });
    }
  }
  const out: KeyChange[] = merged.map((seg, i) => {
    const startBeat = i === 0 ? 0 : Math.max(0, beatAt(seg.start));
    const endBeat = i === merged.length - 1 ? totalBeats : Math.min(totalBeats, Math.max(startBeat, beatAt(seg.end)));
    return { ...seg, startBeat, endBeat: Math.max(startBeat, endBeat) };
  });
  // Guarantee a region at beat 0.
  if (!out.length || (out[0].startBeat ?? 0) > 0.01) {
    out.unshift({ start: 0, end: out[0]?.start ?? 1, startBeat: 0, endBeat: out[0]?.startBeat ?? totalBeats, key: rawKey.key, mode: normMode(rawKey.mode), confidence: rawKey.confidence ?? 0 });
  }
  return out;
}

/* ---- chord blocks and bars ---- */

const EPS = 1e-4;
const isNC = (name: string) => name === "N.C." || name === "N" || name === "";

/** Convert cleaned server chord segments (seconds, Harte labels) into exact
    chord blocks on the beat timeline. Adjacent identical chords merge, short
    gaps are held over rather than becoming false N.C., and spurious short
    N.C. segments are absorbed by their neighbours. */
export function buildChordBlocks(
  chords: ChordSegment[] | null | undefined,
  beats: number[] | null | undefined,
  bpm: number | null | undefined,
  totalBeats: number,
  r: Rules = RULES,
): ChordBlock[] {
  const snap = (x: number) => (Math.abs(x - Math.round(x)) < r.snap ? Math.round(x) : x);
  if (!chords?.length || totalBeats <= 0) return [];
  const bpmF = bpm ?? 120;
  const mapped = chords
    .map((c) => {
      const a = beats && beats.length > 1 ? beatAtSecGrid(c.start, beats, bpmF) : (c.start * bpmF) / 60;
      const b = beats && beats.length > 1 ? beatAtSecGrid(c.end, beats, bpmF) : (c.end * bpmF) / 60;
      const name = harteToApp(c.chord);
      return { start: Math.max(0, snap(a)), end: Math.min(totalBeats, snap(b)), name };
    })
    .filter((c) => c.end - c.start > EPS)
    .sort((a, b) => a.start - b.start);
  if (!mapped.length) return [];

  const raw: ChordBlock[] = [];
  let cursor = 0;
  for (const seg of mapped) {
    let s = seg.start;
    const e = seg.end;
    if (e <= cursor + EPS) continue;
    if (s > cursor + EPS) {
      const prev = raw[raw.length - 1];
      if (prev) prev.end = s; // hold the previous chord through a short gap
      else raw.push({ start: 0, end: s, name: "N.C." });
    }
    if (s < cursor) s = cursor;
    const prev = raw[raw.length - 1];
    if (prev && prev.name === seg.name && Math.abs(prev.end - s) < 0.05) {
      prev.end = e;
    } else {
      raw.push({ start: s, end: e, name: seg.name });
    }
    cursor = e;
  }
  if (cursor < totalBeats - EPS) {
    const last = raw[raw.length - 1];
    if (last) last.end = totalBeats; // trailing chord holds to the end
  }

  // Clean-up pass: merge equal neighbours, absorb tiny segments and spurious
  // N.C. stretches when the song really has chords.
  const hasChords = raw.some((b) => !isNC(b.name));
  const cleaned: ChordBlock[] = [];
  for (const blk of raw) {
    const dur = blk.end - blk.start;
    const prev = cleaned[cleaned.length - 1];
    if (dur < 0.12 && prev) { prev.end = blk.end; continue; } // micro-segment
    if (prev && prev.name === blk.name) { prev.end = blk.end; continue; }
    cleaned.push({ ...blk });
  }
  // Short N.C. blocks are detector noise, never a real rest.
  const out: ChordBlock[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const blk = cleaned[i];
    const dur = blk.end - blk.start;
    if (isNC(blk.name) && hasChords && dur < 2) {
      const prev = out[out.length - 1];
      const next = cleaned[i + 1];
      if (prev) prev.end = blk.end;
      else if (next) { next.start = blk.start; out.push({ ...next, start: 0 }); i++; }
      else continue;
      continue;
    }
    const prev = out[out.length - 1];
    if (prev && prev.name === blk.name) prev.end = blk.end;
    else out.push({ ...blk });
  }
  const ghosts = reduceGhosts(out, hasChords, r);
  // Trim/merge boundaries cleanly and guarantee coverage from 0 to totalBeats.
  if (!ghosts.length) return [];
  if (ghosts[0].start > 0.01) ghosts[0].start = 0;
  for (let i = 1; i < ghosts.length; i++) ghosts[i].start = ghosts[i - 1].end;
  ghosts[ghosts.length - 1].end = totalBeats;
  return ghosts.filter((b) => b.end - b.start > EPS);
}

/* ---- ghost chords ----
   Detector flicker shows up as chord fragments far shorter than any written
   change: a sub-beat blip that splits a steady bar, or a chord sandwiched
   between two stretches of the same chord. Written changes hold at least a
   beat (even fast syncopations), so absorption is gated on both an absolute
   length and a ratio to the surviving neighbour — steady fast changes, where
   every block is similarly short, are left alone. */

/** Never absorb a block longer than this (beats). */
const GHOST_MAX_BEATS = 0.75;
/** …and never one this large a fraction of its longer neighbour. */
const GHOST_RATIO = 0.4;
/** Same chord on both sides: absorb an odd block out up to a full beat. */
const GHOST_SANDWICH_BEATS = 1;

/** The v2 thresholds, kept so edits saved on a v2 chart can be recognised. */
export const V2_RULES = { max: GHOST_MAX_BEATS, ratio: GHOST_RATIO, sandwich: GHOST_SANDWICH_BEATS, snap: 0 };
/** Current rules: absorb more ghosts, and put near-beat changes on the beat. */
const RULES = { max: 1, ratio: 0.5, sandwich: 1.1, snap: 0.15 };
type Rules = typeof RULES;

function reduceGhosts(blocks: ChordBlock[], hasChords: boolean, r: Rules): ChordBlock[] {
  const segs = blocks.map((b) => ({ ...b }));
  const durOf = (b: ChordBlock) => b.end - b.start;
  let changed = true;
  while (changed && segs.length > 1) {
    changed = false;
    // Identical neighbours merge first, so sandwich absorption can chain.
    const merged: ChordBlock[] = [];
    for (const s of segs) {
      const prev = merged[merged.length - 1];
      if (prev && prev.name === s.name) prev.end = s.end;
      else merged.push({ ...s });
    }
    segs.length = 0;
    segs.push(...merged);
    for (let i = 0; i < segs.length && segs.length > 1; ) {
      const blk = segs[i];
      const dur = durOf(blk);
      const prev = segs[i - 1] ?? null;
      const next = segs[i + 1] ?? null;
      const sandwich =
        !!prev && !!next && prev.name === next.name && !isNC(blk.name) &&
        dur < r.sandwich && dur < durOf(prev) && dur < durOf(next);
      // The neighbour that takes the absorbed span: prefer a sounding chord
      // over a rest, then the longer side.
      let take = prev ?? next;
      if (prev && next) {
        if (isNC(prev.name) && !isNC(next.name)) take = next;
        else if (!isNC(prev.name) && isNC(next.name)) take = prev;
        else if (durOf(next) > durOf(prev)) take = next;
      }
      const blip =
        !isNC(blk.name) && !!take && (!hasChords || !isNC(take.name)) &&
        dur < r.max && dur < r.ratio * durOf(take);
      if (!sandwich && !blip) { i++; continue; }
      if (take === next) next.start = blk.start; // no left neighbour (or it is a rest)
      else prev.end = blk.end;
      segs.splice(i, 1);
      changed = true;
    }
  }
  return segs;
}

/** Number of bars needed to cover both the beat grid and every chord. */
function barCountFor(beats: number[] | null, bpb: number, lastChordBeat: number): number {
  const gridBars = beats && beats.length > 1 ? Math.ceil((beats.length - 1) / bpb) : 0;
  const chordBars = lastChordBeat > 0 ? Math.ceil((lastChordBeat - 1e-3) / bpb) : 0;
  return Math.max(1, gridBars, chordBars);
}

/** Chord segments -> cleaned blocks -> the chart's bars. Shared by loadResults
    (fresh imports) and barsFromAnalysis (re-opening a stored song) so both
    always go through the current chart pipeline. */
function deriveBars(chords: ChordSegment[], beats: number[], bpm: number | null, bpb: number, r: Rules = RULES): Bar[] {
  const beatAt = (s: number) => beatAtSecGrid(s, beats, bpm ?? 120);
  const lastChordBeat = Math.max(0, ...chords.map((c) => beatAt(c.end)));
  const totalBeats = barCountFor(beats, bpb, lastChordBeat) * bpb;
  return buildBars(buildChordBlocks(chords, beats, bpm, totalBeats, r), bpb, totalBeats);
}

/** Rebuild the chart bars from a stored analysis. Bars are derived data, so
    reopening a song re-derives them from its cleaned chord segments — a chart
    improvement applies to songs imported by an older pipeline too. */
export function barsFromAnalysis(sa: SongAnalysis | null | undefined, r: Rules = RULES): Bar[] | null {
  if (!sa) return null;
  const bpb = Math.max(1, Math.round(sa.beatsPerBar ?? 4));
  if (!sa.chords?.length || !sa.beats?.length) return sa.bars ?? null;
  return deriveBars(sa.chords, sa.beats, sa.bpm, bpb, r);
}

/** Build the chord chart from exact chord blocks. A chord that continues from
    the previous bar produces a `hold` cell at beat 0, which the chart merges
    into one long block; mid-bar changes keep their exact fractional beat. */
export function buildBars(blocks: ChordBlock[], bpb: number, totalBeats: number): Bar[] {
  const nBars = Math.max(1, Math.round(totalBeats / bpb));
  const bars: Bar[] = [];
  for (let i = 0; i < nBars; i++) {
    const b0 = i * bpb;
    const b1 = b0 + bpb;
    const cells: Cell[] = [];
    for (const blk of blocks) {
      if (blk.end <= b0 + EPS || blk.start >= b1 - EPS) continue;
      const s = Math.max(blk.start, b0);
      const local = Math.round((s - b0) * 1000) / 1000;
      const hold = local <= EPS && blk.start < b0 - EPS;
      cells.push(hold ? { beat: 0, name: blk.name, hold: true } : { beat: Math.max(0, local), name: blk.name });
    }
    cells.sort((a, b) => a.beat - b.beat);
    if (!cells.length) {
      const prev = bars[bars.length - 1]?.cells;
      const lastName = prev?.[prev.length - 1]?.name;
      cells.push(lastName ? { beat: 0, name: lastName, hold: true } : { beat: 0, name: "N.C." });
    } else if (cells[0].beat > 0.001) {
      const prev = bars[bars.length - 1]?.cells;
      const lastName = prev?.[prev.length - 1]?.name;
      cells.unshift(lastName ? { beat: 0, name: lastName, hold: true } : { beat: 0, name: "N.C." });
    }
    bars.push({ cells });
  }
  return bars;
}

/** Flatten a bar chart into exact chord events on the global beat timeline.
    Cells keep their fractional `beat`; the end of a cell is the next cell (in
    the same bar or the next bar) or the end of the song. */
export function barsToEvents(bars: Bar[], bpb: number, totalBeats: number) {
  const list: { start: number; end: number; name: string; bar: number; cell: number }[] = [];
  bars.forEach((b, bi) => b.cells.forEach((c) => list.push({
    start: bi * bpb + c.beat, end: 0, name: c.name, bar: bi, cell: 0,
  })));
  // Keep cell indices stable even when cells were held or sorted.
  let k = 0;
  bars.forEach((b, bi) => b.cells.forEach((c, ci) => { list[k].cell = ci; k++; }));
  for (let i = 0; i < list.length; i++) list[i].end = i + 1 < list.length ? list[i + 1].start : totalBeats;
  return list.filter((e) => e.end > e.start + EPS);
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
  const rawBpm = raw.beats?.tempo_bpm ?? (gap > 0 ? Math.round(60 / gap) : null);
  const timeSignature = normalizeTimeSignature(raw.beats);
  const bpb = timeSignature.beatsPerBar;
  const bpmF = rawBpm ?? 120;

  const beatAt = (s: number) => (beats && beats.length > 1 ? beatAtSecGrid(s, beats, bpmF) : (s * bpmF) / 60);
  const chords = raw.chords?.length ? raw.chords : null;
  const lastChordBeat = chords ? Math.max(0, ...chords.map((c) => beatAt(c.end))) : 0;
  const totalBeats = barCountFor(beats, bpb, lastChordBeat) * bpb;
  const bars = beats && chords?.length ? deriveBars(chords, beats, rawBpm, bpb) : null;

  const tempoChanges = normalizeTempoChanges(raw.beats, beats, rawBpm);
  const bpm = rawBpm ?? Math.round(tempoChanges[0].bpm);
  const lastBeatSec = beats?.length ? beats[beats.length - 1] : 0;
  const lastChordSec = chords ? Math.max(0, ...chords.map((c) => c.end)) : 0;
  const duration = Math.max(lastBeatSec, lastChordSec);
  const keyInfo: KeyInfo | null = raw.key?.key
    ? { key: raw.key.key, mode: raw.key.mode, confidence: raw.key.confidence ?? 0, engine: raw.key.engine }
    : null;
  const keyChanges = normalizeKeyChanges(raw.key, beats, rawBpm, totalBeats, duration);
  const tsChanges = (raw.beats?.time_signature_changes ?? [])
    .filter((c) => c && Number.isFinite(Number(c.time ?? c.beat)))
    .map((c) => {
      // Map from seconds through the aligned grid when possible, so a trimmed
      // pickup doesn't shift meter-change markers.
      const beat = Number.isFinite(Number(c.time)) && beats && beats.length > 1
        ? beatAt(Number(c.time))
        : Number.isFinite(Number(c.beat)) ? Number(c.beat) : 0;
      const numerator = clampBpb(c.numerator, timeSignature.numerator);
      const denominator = [2, 4, 8, 16].includes(Number(c.denominator)) ? Number(c.denominator) : timeSignature.denominator;
      return { time: Number(c.time ?? 0), beat, numerator, denominator, beatsPerBar: clampBpb(c.beats_per_bar, numerator) };
    })
    .sort((a, b) => a.beat - b.beat);

  return {
    jobId: job.id,
    audioName: job.audioName ?? "audio",
    sourceUrl: fileUrl(job.id, `source${ext}`),
    stemUrls,
    hasStems: Object.keys(stemUrls).length > 0,
    bpm,
    beats,
    key: keyInfo,
    keyChanges,
    tempoChanges,
    timeSignature,
    timeSignatureChanges: tsChanges,
    chords,
    notes: raw.notes?.length ? raw.notes : null,
    bars,
    beatsPerBar: bpb,
    totalBeats,
    notesEngine: raw.notes_engine ?? null,
    verification: raw.verification ?? null,
  };
}

/** Key region active at a beat (falls back to the global key). */
export function keyAtBeat(analysis: SongAnalysis | null | undefined, beat: number): KeyInfo | null {
  if (!analysis) return null;
  const regions = analysis.keyChanges;
  if (regions.length > 1) {
    const hit = regions.find((r) => (r.startBeat ?? 0) <= beat + 1e-6 && (r.endBeat ?? Infinity) > beat - 1e-6)
      ?? regions[regions.length - 1];
    if (hit) return { key: hit.key, mode: hit.mode, confidence: hit.confidence, engine: analysis.key?.engine };
  }
  return analysis.key;
}

/** Tempo (BPM) active at a beat according to the detected tempo map. */
export function bpmAtBeat(analysis: SongAnalysis | null | undefined, beat: number, fallback: number): number {
  const list = analysis?.tempoChanges;
  if (!list?.length) return analysis?.bpm ?? fallback;
  let bpm = list[0].bpm;
  for (const c of list) {
    if (c.beat <= beat + 1e-6) bpm = c.bpm;
    else break;
  }
  return Math.round(bpm);
}

/** Display label for a key region, e.g. "G major". */
export const keyLabel = (k: { key: string; mode: string } | null | undefined) => (k ? `${k.key} ${k.mode}` : "");

/** Format a time signature as "4/4", "6/8", "3/4"… */
export const timeSignatureLabel = (ts: TimeSignature) => `${ts.numerator}/${ts.denominator}`;

/* ---- beat-grid ↔ seconds helpers (shared by piano roll & chord verify) ---- */

/** Fraction (0–1) of a chord's pitch classes heard in [t0, t1) by the
    transcription — the chord-verification score shown in the chord chart.
    Returns null when there is nothing to compare. */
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
