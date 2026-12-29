const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export const pcOf = (n: string) => {
  const i = SHARP.indexOf(n);
  return i >= 0 ? i : FLAT.indexOf(n);
};
export const noteName = (pc: number, flats: boolean) => (flats ? FLAT : SHARP)[((pc % 12) + 12) % 12];

export function parseChord(name: string) {
  const m = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(name.trim());
  if (!m || pcOf(m[1]) < 0) return null;
  return { root: pcOf(m[1]), quality: m[2], bass: m[3] ? pcOf(m[3]) : null };
}

export const isValidChord = (n: string) => parseChord(n) !== null;

export function transposeChord(name: string, semis: number, flats: boolean) {
  const c = parseChord(name);
  if (!c) return name;
  const bass = c.bass === null ? "" : "/" + noteName(c.bass + semis, flats);
  return noteName(c.root + semis, flats) + c.quality + bass;
}

/** Flats read better in keys that are written with flats. */
export const prefersFlats = (keyPc: number) => [5, 10, 3, 8, 1].includes(((keyPc % 12) + 12) % 12);

export function chordTones(name: string) {
  const c = parseChord(name);
  if (!c) return [];
  const q = c.quality;
  const t = [0];
  if (q.startsWith("sus2")) t.push(2, 7);
  else if (q.startsWith("sus")) t.push(5, 7);
  else if (q.startsWith("dim")) t.push(3, 6);
  else if (q.startsWith("m") && !q.startsWith("maj")) t.push(3, 7);
  else t.push(4, 7);
  if (q.includes("maj7")) t.push(11);
  else if (/(^|m)(7|9)/.test(q) || q.includes("7")) t.push(10);
  if (q.includes("9") || q.includes("add9")) t.push(2);
  const pcs = t.map((x) => (c.root + x) % 12);
  if (c.bass !== null && !pcs.includes(c.bass)) pcs.push(c.bass);
  return [...new Set(pcs)];
}

export const chordRoot = (name: string) => parseChord(name)?.root ?? 0;
export const chordBass = (name: string) => {
  const c = parseChord(name);
  return c ? (c.bass ?? c.root) : 0;
};

/** Simplified chords: triads only, no slash bass, no extensions. */
export function simplifyChord(name: string) {
  const c = parseChord(name);
  if (!c) return name;
  const q = c.quality;
  const minor = q.startsWith("m") && !q.startsWith("maj");
  const rootName = name.match(/^[A-G][#b]?/)![0];
  return rootName + (minor ? "m" : q.startsWith("dim") ? "dim" : "");
}

export const midiFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const midiName = (m: number) => SHARP[m % 12] + (Math.floor(m / 12) - 1);
