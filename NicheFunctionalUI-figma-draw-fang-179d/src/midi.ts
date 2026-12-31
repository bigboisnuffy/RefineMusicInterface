import { chordBass, chordTones } from "./theory";
import type { Bar } from "./song";

/**
 * Minimal Standard MIDI File (format 1) writer — no dependencies.
 * Track 0 carries the tempo map (from the detected beat grid when available,
 * so tempo drift is preserved), track 1 carries the chord chart as sustained
 * notes: chord tones an octave above middle C, the bass note an octave below.
 */

const TPQ = 480; // ticks per quarter note (one beat = one quarter in 4/4)

const vlq = (n: number): number[] => {
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
};

const str = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f);
const u32 = (n: number) => [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const u16 = (n: number) => [(n >> 8) & 255, n & 255];

const meta = (type: number, data: number[]) => [0, type, ...vlq(data.length), ...data];

type MidiNote = { tick: number; endTick: number; pitch: number; vel: number };

/** Chord chart -> note list. `name` is the chord symbol as written in the chart. */
export function chartNotes(bars: Bar[]): MidiNote[] {
  const events: { start: number; end: number; name: string }[] = [];
  bars.forEach((b, bi) =>
    b.cells.forEach((c, ci) => {
      const next = b.cells[ci + 1];
      events.push({
        start: bi * 4 + c.beat,
        end: next ? bi * 4 + next.beat : (bi + 1) * 4,
        name: c.name,
      });
    }),
  );
  events.sort((a, b) => a.start - b.start);

  const notes: MidiNote[] = [];
  for (const ev of events) {
    const pcs = chordTones(ev.name);
    if (!pcs.length || ev.end <= ev.start) continue;
    const t0 = Math.round(ev.start * TPQ);
    const t1 = Math.round(ev.end * TPQ);
    pcs.forEach((pc) => notes.push({ tick: t0, endTick: t1, pitch: 60 + pc, vel: 84 }));
    // Bass note an octave below middle C — follows slash chords too.
    notes.push({ tick: t0, endTick: t1, pitch: 48 + chordBass(ev.name), vel: 96 });
  }
  return notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
}

/** Build a .mid file for the chart. `beatTimes` (song seconds per beat) writes
    a real tempo map so analysed songs keep their detected tempo drift. */
export function buildChartMidi(opts: {
  title: string;
  bpm: number;
  bars: Bar[];
  beatTimes?: number[] | null;
}): Uint8Array {
  const { title, bpm, bars, beatTimes } = opts;
  const notes = chartNotes(bars);
  const chartTicks = bars.length * 4 * TPQ;
  const lastTick = Math.max(chartTicks, ...notes.map((n) => n.endTick)) + TPQ * 4;

  // ---- conductor track: name + tempo map ----
  const cond: number[] = [];
  let last = 0;
  const tempoAt = (tick: number, usPerQuarter: number) => {
    const clamped = Math.min(1_000_000, Math.max(5_000, Math.round(usPerQuarter)));
    cond.push(...vlq(tick - last), ...meta(0x51, u24(clamped)));
    last = tick;
  };
  tempoAt(0, (60 / Math.max(20, bpm)) * 1_000_000);
  if (beatTimes && beatTimes.length > 2) {
    // One tempo event per detected beat interval.
    for (let i = 1; i < beatTimes.length; i++) {
      const dt = beatTimes[i] - beatTimes[i - 1];
      if (dt <= 0.005 || dt > 3) continue;
      const tick = Math.round(i * TPQ);
      if (tick <= last) continue;
      tempoAt(tick, dt * 1_000_000);
    }
  }
  cond.push(...vlq(lastTick - last), ...meta(0x2f, []));

  // ---- notes track ----
  const evs: { tick: number; data: number[] }[] = [];
  for (const n of notes) {
    evs.push({ tick: n.tick, data: [0x90, n.pitch, n.vel] });
    evs.push({ tick: n.endTick, data: [0x80, n.pitch, 0x40] });
  }
  evs.sort((a, b) => a.tick - b.tick || (a.data[0] === 0x80 ? -1 : b.data[0] === 0x80 ? 1 : 0)); // note-offs first at same tick
  const trk: number[] = [];
  let cur = 0;
  for (const e of evs) {
    trk.push(...vlq(e.tick - cur), ...e.data);
    cur = e.tick;
  }
  trk.push(...vlq(lastTick - cur), ...meta(0x2f, []));

  const track = (data: number[]) => [...str("MTrk"), ...u32(data.length), ...data];
  const nameMeta = meta(0x03, str(title.slice(0, 60)));
  const conductor = [...vlq(0), ...nameMeta, ...cond];

  const head = [...str("MThd"), ...u32(6), ...u16(1), ...u16(2), ...u16(TPQ)];
  const bytes = new Uint8Array([...head, ...track(conductor), ...track(trk)]);
  return bytes;
}

const u24 = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

/** Trigger a browser download for binary data. */
export function downloadBlob(filename: string, data: Uint8Array, type: string) {
  const blob = new Blob([data as unknown as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
