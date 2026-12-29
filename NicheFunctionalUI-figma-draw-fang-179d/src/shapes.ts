import { chordSpec, chordTones } from "./theory";

/**
 * Generic 4-string chord shapes (bass, ukulele) — brute-force search over
 * muted/open/fretted options, cached per chord symbol. The lowest sounding
 * string must carry the chord's bass note (root, or the slash note), which
 * keeps D/F# honest on every instrument.
 */

export type FretShape = {
  /** Fret per string, low → high. -1 = muted, 0 = open. */
  frets: number[];
  baseFret: number;
  rows: number;
  barre: { fret: number; from: number; to: number } | null;
};

const MAX_FRET = 12;
const cache = new Map<string, FretShape | null>();

const bit = (pc: number) => 1 << (((pc % 12) + 12) % 12);

export function shapeFor(name: string, open: number[]): FretShape | null {
  const key = `${name}|${open.join(",")}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const spec = chordSpec(name);
  if (!spec || open.length !== 4) {
    cache.set(key, null);
    return null;
  }
  const pcs = chordTones(name);
  if (!pcs.length) {
    cache.set(key, null);
    return null;
  }
  const needMask = pcs.reduce((m, pc) => m | bit(pc), 0);
  const bassPc = ((spec.bass % 12) + 12) % 12;

  // Every string: muted, open, or fretted 1..MAX_FRET.
  const perString: number[][] = open.map((o) => [-1, 0, ...Array.from({ length: MAX_FRET }, (_, i) => i + 1)]);
  let best = null as { score: number; shape: FretShape } | null;

  const walk = (s: number, frets: number[], sounding: number[], presentMask: number, minF: number, maxF: number) => {
    if (s === 4) {
      if (sounding.length < 3) return;
      if ((presentMask & needMask) !== needMask) return;
      const lowPc = ((open[sounding[0]] + frets[sounding[0]]) % 12 + 12) % 12;
      if (lowPc !== bassPc) return;

      const muted = 4 - sounding.length;
      const pos = maxF;
      const span = minF === 99 ? 0 : maxF - minF;
      let score = 0;
      score += muted * 6;
      score += span * 2.2;
      if (pos > 5) score += (pos - 5) * 3;
      score -= sounding.filter((str) => frets[str] === 0).length * 1.2; // open strings are easy
      score -= Math.min(sounding.length, 4) * 0.4;
      // Root doubled on the lowest string is already guaranteed; reward extra roots up top.
      let roots = 0;
      for (const str of sounding) if (((open[str] + frets[str]) % 12 + 12) % 12 === spec.root) roots++;
      score -= Math.min(roots - 1, 2) * 0.6;

      // Simple barre when 2+ adjacent strings share the lowest fret.
      let barre: FretShape["barre"] = null;
      const fretted = sounding.filter((str) => frets[str] > 0);
      if (fretted.length >= 2) {
        const bf = Math.min(...fretted.map((str) => frets[str]));
        const atBarre = sounding.filter((str) => frets[str] === bf);
        if (atBarre.length >= 2) {
          const lo = Math.min(...atBarre), hi = Math.max(...atBarre);
          let clear = true;
          for (let str = lo; str <= hi; str++) if (frets[str] < bf && frets[str] >= 0) clear = false;
          if (clear) barre = { fret: bf, from: lo, to: hi };
        }
      }

      const baseFret = pos <= 4 ? 1 : Math.max(1, minF === 99 ? 1 : minF);
      const rows = Math.min(5, Math.max(4, pos - baseFret + 1));
      const shape: FretShape = { frets: [...frets], baseFret, rows, barre };
      if (!best || score < best.score) best = { score, shape };
      return;
    }
    for (const f of perString[s]) {
      frets[s] = f;
      if (f >= 0) {
        const pc = ((open[s] + f) % 12 + 12) % 12;
        const nMin = f > 0 ? Math.min(minF, f) : minF;
        const nMax = f > 0 ? Math.max(maxF, f) : maxF;
        if (nMax - (nMin === 99 ? nMax : nMin) <= 5)
          walk(s + 1, frets, [...sounding, s], presentMask | bit(pc), nMin, nMax);
      } else {
        walk(s + 1, frets, sounding, presentMask, minF, maxF);
      }
    }
    frets[s] = -1;
  };
  walk(0, [-1, -1, -1, -1], [], 0, 99, 0);

  const out = best?.shape ?? null;
  cache.set(key, out);
  return out;
}

/** Standard bass tuning, low → high: E A D G (MIDI 28 33 38 43). */
export const BASS_OPEN = [28, 33, 38, 43];
export const BASS_LABELS = ["E", "A", "D", "G"];

/** Standard ukulele tuning, low → high pitch order shown left→right: G C E A (MIDI 67 60 64 69). */
export const UKU_OPEN = [67, 60, 64, 69];
export const UKU_LABELS = ["G", "C", "E", "A"];
