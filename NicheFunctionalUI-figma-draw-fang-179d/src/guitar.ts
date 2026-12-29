import { chordSpec } from "./theory";

/**
 * Guitar chord voicings — standard tuning, low E to high e.
 *
 * A small, pruned search picks a comfortable, playable shape for any chord
 * symbol (including transposed and slash chords) instead of only a fixed
 * table. Results are cached, so the 30+ cards in the chart cost nothing after
 * the first lookup.
 */
export type Voicing = {
  /** Fret per string, low E → high e. -1 = muted, 0 = open. */
  frets: number[];
  /** First fret drawn on the diagram (1 = nut visible). */
  baseFret: number;
  /** Frets drawn on the diagram (4–6). */
  rows: number;
  /** Optional barre across strings from..to (inclusive, low E = 0). */
  barre: { fret: number; from: number; to: number } | null;
};

/** Open string MIDI notes, low E → high e. */
const OPEN = [40, 45, 50, 55, 59, 64];
const MAX_FRET = 12;
const cache = new Map<string, Voicing | null>();

type Need = {
  root: number;
  bass: number;
  slash: boolean;
  allowedMask: number;
  essentialMask: number;
  color: number[];
  essentialCount: number;
};

const bit = (pc: number) => 1 << (((pc % 12) + 12) % 12);
const bits = (mask: number) => {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
};

function needOf(name: string): Need | null {
  const spec = chordSpec(name);
  if (!spec) return null;
  const { root, bass, slash, quality, intervals } = spec;
  const pcs = [...new Set(intervals.map((x) => (root + x) % 12))];
  // Extended chords can drop the plain fifth — it is the least important tone.
  const keepFifth =
    intervals.length <= 3 ||
    quality === "5" ||
    quality.includes("sus") ||
    quality.includes("dim") ||
    quality.includes("aug") ||
    quality === "°" ||
    quality === "+" ||
    quality === "ø" ||
    quality === "ø7" ||
    quality === "m7b5" ||
    quality === "min7b5" ||
    quality === "7b5" ||
    quality === "7#5" ||
    quality === "aug7" ||
    quality === "maj7#5";
  const essential = pcs.filter((_, i) => keepFifth || intervals[i] % 12 !== 7);
  const essentialMask = essential.reduce((m, pc) => m | bit(pc), 0);
  const allowed = new Set<number>([...pcs, bass]);
  const allowedMask = [...allowed].reduce((m, pc) => m | bit(pc), 0);
  const color = [...allowed].filter((pc) => !essential.includes(pc));
  return {
    root,
    bass,
    slash,
    allowedMask,
    essentialMask,
    color,
    essentialCount: bits(essentialMask),
  };
}

function optionsFor(pc: number, allowedMask: number): number[] {
  const out: number[] = [];
  for (let f = 0; f <= MAX_FRET; f++) if (allowedMask & bit(pc + f)) out.push(f);
  return out;
}

function scoreCandidate(frets: number[], need: Need, span: number, strictBass: boolean): { score: number; voicing: Voicing } | null {
  const sounding: number[] = [];
  let open = 0;
  let muted = 0;
  let lowest = -1;
  let presentMask = 0;
  let minFret = 99;
  let maxFret = 0;
  for (let s = 0; s < 6; s++) {
    const f = frets[s];
    if (f < 0) {
      muted++;
      continue;
    }
    if (lowest < 0) lowest = s;
    sounding.push(s);
    const pc = (OPEN[s] + f) % 12;
    presentMask |= bit(pc);
    if (f === 0) open++;
    else {
      if (f < minFret) minFret = f;
      if (f > maxFret) maxFret = f;
    }
  }
  if (lowest < 0) return null;
  if ((presentMask & need.essentialMask) !== need.essentialMask) return null;
  const lowPc = (OPEN[lowest] + frets[lowest]) % 12;
  if (strictBass && lowPc !== need.bass) return null;
  if (!strictBass && !(presentMask & bit(need.bass))) return null;

  const count = sounding.length;
  const pos = maxFret;
  const first = lowest;
  const last = sounding[count - 1];
  let score = 0;

  // Stretch and position.
  score += span * 3.4;
  if (span >= 4) score += (span - 3) * 11;
  if (pos > 4) score += (pos - 4) * 2.1;
  if (pos >= 5) score += open * 5.5;
  else score -= open * 0.9;

  // Fuller chords sound better, but never leave awkward holes.
  score -= count * 1.05;
  if (count < 4) score += (4 - count) * 7.5;
  score += muted * 0.62;
  for (let s = first + 1; s < last; s++) if (frets[s] < 0) score += 2.3;
  if (first > 1) score += (first - 1) * 0.85;

  // Finger comfort between neighbouring fretted strings.
  for (let s = first; s < last; s++) {
    const a = frets[s];
    const b = frets[s + 1];
    if (a > 0 && b > 0) {
      const d = Math.abs(a - b);
      if (d > 2) score += (d - 2) * 1.7;
    }
  }

  // Root doubling anchors the chord.
  let roots = 0;
  for (let s = first; s <= last; s++) {
    const f = frets[s];
    if (f >= 0 && (OPEN[s] + f) % 12 === need.root) roots++;
  }
  score -= Math.min(roots, 2) * 0.5;

  // Colour tones: nice when present, never required (except for altered chords).
  for (const pc of need.color) if (presentMask & bit(pc)) score -= 0.95;

  // A clean barre shape is often the easiest way to play a mid-neck chord.
  let barre: Voicing["barre"] = null;
  if (minFret <= maxFret && minFret < 99) {
    const atMin = sounding.filter((s) => frets[s] === minFret);
    if (atMin.length >= 2) {
      const bf = atMin[0];
      const bl = atMin[atMin.length - 1];
      let clear = true;
      for (let s = bf; s <= bl; s++) if (frets[s] < minFret) clear = false;
      if (clear && (atMin.length >= 3 || (atMin.length === 2 && bl - bf >= 3))) {
        barre = { fret: minFret, from: bf, to: bl };
        if (pos <= 5) score -= 1.6;
      }
    }
  }

  const baseFret = pos <= 4 ? 1 : Math.max(1, minFret === 99 ? 1 : minFret);
  const rows = Math.min(6, Math.max(4, pos - baseFret + 1));
  return { score, voicing: { frets: [...frets], baseFret, rows, barre } };
}

/** Returns a cached, playable guitar voicing for a chord symbol (e.g. "D/F#", "Am7"). */
export function voicingFor(name: string): Voicing | null {
  const key = name.trim();
  if (cache.has(key)) return cache.get(key) ?? null;
  const need = needOf(key);
  if (!need) {
    cache.set(key, null);
    return null;
  }

  const opts: number[][] = [];
  for (let s = 0; s < 6; s++) opts.push([-1, ...optionsFor(OPEN[s] % 12, need.allowedMask)]);
  const frets = [-1, -1, -1, -1, -1, -1];

  const search = (strictBass: boolean, maxSpan: number): { score: number; voicing: Voicing } | null => {
    let best: { score: number; voicing: Voicing } | null = null;
    const walk = (s: number, mask: number, minF: number, maxF: number, sounding: number) => {
      if (s === 6) {
        if (sounding < 3) return;
        const res = scoreCandidate(frets, need, maxF > 0 ? maxF - minF : 0, strictBass);
        if (res && (!best || res.score < best.score)) best = res;
        return;
      }
      // Even if every remaining string adds a new needed tone, can we finish?
      const missing = bits(need.essentialMask & ~mask);
      if (missing > 6 - s) return;
      if (sounding + (6 - s) < 3) return;
      for (const f of opts[s]) {
        if (f > 0) {
          const lo = Math.min(minF, f);
          const hi = Math.max(maxF, f);
          if (hi - lo > maxSpan) continue;
          frets[s] = f;
          walk(s + 1, mask | bit(OPEN[s] + f), lo, hi, sounding + 1);
        } else if (f === 0) {
          frets[s] = 0;
          walk(s + 1, mask | bit(OPEN[s]), minF, maxF, sounding + 1);
        } else {
          frets[s] = -1;
          walk(s + 1, mask, minF, maxF, sounding);
        }
      }
      frets[s] = -1;
    };
    walk(0, 0, 99, 0, 0);
    return best;
  };

  let best = search(true, 4) ?? search(true, 5);
  if (!best) best = search(false, 4) ?? search(false, 5);
  const out = best?.voicing ?? null;
  cache.set(key, out);
  return out;
}

/** Human-readable fret shape, e.g. "x32010". */
export function fretText(v: Voicing): string {
  return v.frets.map((f) => (f < 0 ? "x" : String(f))).join("");
}
