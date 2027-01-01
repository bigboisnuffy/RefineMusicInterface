import Dexie, { type EntityTable } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import type { SongAnalysis } from "./analysis";

/* The library lives in IndexedDB (via Dexie) so imported songs survive a
   reload: the track list and analysis results in `tracks`, the audio bytes in
   `audio`, and what the player was doing last time in `practice`. */

export type TrackSource = "file" | "link" | "folder";
export type TrackState = "queued" | "analysing" | "ready" | "error";

// An interface (not a type alias) so Dexie can treat `id` as the generated key.
export interface Track {
  id: number;
  title: string;
  artist: string;
  /** Key as the library shows it: "G major", or "Detecting" until analysis reports one. */
  key: string;
  bpm: number;
  /** Time signature as shown in the library ("4/4", "3/4", "6/8"). */
  timeSignature?: string;
  /** Key changes when the song modulates, e.g. "G major → E minor" (indexed in Dexie). */
  keyChanges?: string[];
  /** Tempo changes when the tempo shifts, e.g. ["120", "128"]. */
  tempoChanges?: string[];
  /** Song length in seconds; 0 until the analysis has run. */
  duration: number;
  /** Analysis progress, 0–100. */
  progress: number;
  state: TrackState;
  error?: string | null;
  source: TrackSource;
  /** Human-readable "last opened" text for the library; see practisedText(). */
  practised: string;
  /** True for the bundled demo chart (no audio of its own). */
  demo?: boolean;
  audioName?: string;
  /** Server job that produced (or is producing) the analysis. */
  jobId?: string | null;
  /** Everything the player needs: beats, chords, key, bars, note events. */
  analysis?: SongAnalysis | null;
  /** What the player was doing when this song was last closed. */
  practice?: PracticeState | null;
  createdAt: number;
  updatedAt: number;
  openedAt?: number;
}

export type PracticeState = {
  pos: number;
  speed: number;
  semis: number;
  capo: number;
  simple: boolean;
  metro: boolean;
  loop: { a: number; b: number } | null;
  loopOn: boolean;
  at: number;
};

export type AudioRecord = { id: number; blob: Blob; name: string };

/** A freshly picked audio file on its way into the library. */
export type PendingSong = { title: string; source: TrackSource; file: File };

class PracticeRoomDB extends Dexie {
  // EntityTable lets add() omit the auto-increment id.
  tracks!: EntityTable<Track, "id">;
  audio!: EntityTable<AudioRecord, "id">;

  constructor() {
    super("practice-room");
    // Version 1: tracks (auto-increment id), audio keyed by the same id.
    this.version(1).stores({
      tracks: "++id, createdAt, state",
      audio: "id",
    });
    // Version 2: index the server job (batch/server-backed songs adopt their job)
    // and keep the extended song metadata indexed in the library.
    this.version(2).stores({
      tracks: "++id, createdAt, state, jobId, key",
      audio: "id",
    });
    this.on("populate", () => {
      void this.tracks.add({
        id: 1,
        title: "Harbour Lights",
        artist: "Demo track",
        key: "G major",
        bpm: 96,
        timeSignature: "4/4",
        duration: 0,
        progress: 100,
        state: "ready",
        source: "file",
        practised: "yesterday",
        demo: true,
        createdAt: 0,
        updatedAt: 0,
      });
    });
  }
}

/** The whole library, oldest first; undefined until IndexedDB has answered. */
export const useLibrary = () => useLiveQuery(() => db.tracks.orderBy("createdAt").toArray(), []);
/** One live track; undefined until loaded, null when it does not exist. */
export const useTrack = (id: number) => useLiveQuery(() => db.tracks.get(id), [id]);

export const db = new PracticeRoomDB();

/** Add imported songs (audio + metadata) in one transaction; returns their ids. */
export async function addTracks(items: PendingSong[]): Promise<number[]> {
  const now = Date.now();
  const ids = await db.transaction("rw", db.tracks, db.audio, async () => {
    const out: number[] = [];
    for (const it of items) {
      const name = it.title.trim() || "Untitled";
      const id = await db.tracks.add({
        title: name.replace(/\b\w/g, (c) => c.toUpperCase()),
        artist: "Imported",
        key: "Detecting",
        bpm: 0,
        duration: 0,
        progress: 0,
        state: "queued",
        source: it.source,
        practised: "never",
        audioName: it.file.name,
        createdAt: now + out.length,
        updatedAt: now,
      });
      await db.audio.put({ id, blob: it.file, name: it.file.name });
      out.push(id);
    }
    return out;
  });
  return ids;
}

/** Add songs that already have a server job (batch folder processing on the
    server machine): no audio blob is stored up front — the importer adopts the
    job by id and playback caches the source on first load. */
export async function addServerTracks(items: { title: string; audioName: string; jobId: string }[]): Promise<number[]> {
  const now = Date.now();
  return db.transaction("rw", db.tracks, async () => {
    const out: number[] = [];
    for (const it of items) {
      const id = await db.tracks.add({
        title: it.title.trim() || "Untitled",
        artist: "Imported",
        key: "Detecting",
        bpm: 0,
        duration: 0,
        progress: 0,
        state: "queued",
        source: "folder",
        practised: "never",
        audioName: it.audioName,
        jobId: it.jobId,
        createdAt: now + out.length,
        updatedAt: now,
      });
      out.push(id);
    }
    return out;
  });
}

/** Remove a song, its audio and analysis. */
export async function removeTrack(id: number) {
  await db.transaction("rw", db.tracks, db.audio, async () => {
    await db.audio.delete(id);
    await db.tracks.delete(id);
  });
}

export const trackReady = (t: Track) => t.state === "ready" || t.progress >= 100;

const DAY = 86_400_000;
export const fmtDuration = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

/** "Just now", "2 hours ago", "yesterday"… from a timestamp; `fallback` when there is none. */
export function ago(ts: number | undefined, fallback = "never"): string {
  if (!ts) return fallback;
  const d = Date.now() - ts;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.max(1, Math.round(d / 60_000))} min ago`;
  if (d < DAY) return `${Math.round(d / 3_600_000)} hours ago`;
  if (d < 2 * DAY) return "yesterday";
  if (d < 7 * DAY) return `${Math.floor(d / DAY)} days ago`;
  return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
