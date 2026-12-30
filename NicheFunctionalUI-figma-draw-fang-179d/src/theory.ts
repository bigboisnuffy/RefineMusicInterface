const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export const pcOf = (n: string) => {
  const i = SHARP.indexOf(n);
  return i >= 0 ? i : FLAT.indexOf(n);
};
export const noteName = (pc: number, flats: boolean) => (flats ? FLAT : SHARP)[((pc % 12) + 12) % 12];

/**
 * Chord qualities we understand, as semitone offsets from the root.
 * Anything outside this table is rejected (so a typo like "Cxyz" is an
 * invalid chord instead of silently being treated as C major).
 */
const QUALITIES: Record<string, number[]> = {
  "": [0, 4, 7],
  maj: [0, 4, 7],
  M: [0, 4, 7],
  m: [0, 3, 7],
  min: [0, 3, 7],
  "-": [0, 3, 7],
  "5": [0, 7],
  dim: [0, 3, 6],
  "°": [0, 3, 6],
  aug: [0, 4, 8],
  "+": [0, 4, 8],
  sus: [0, 5, 7],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
  "6": [0, 4, 7, 9],
  maj6: [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  min6: [0, 3, 7, 9],
  "7": [0, 4, 7, 10],
  dom7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  M7: [0, 4, 7, 11],
  "Δ": [0, 4, 7, 11],
  "Δ7": [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  min7: [0, 3, 7, 10],
  "-7": [0, 3, 7, 10],
  mMaj7: [0, 3, 7, 11],
  mmaj7: [0, 3, 7, 11],
  "m(maj7)": [0, 3, 7, 11],
  "mM7": [0, 3, 7, 11],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  min7b5: [0, 3, 6, 10],
  "ø": [0, 3, 6, 10],
  "ø7": [0, 3, 6, 10],
  aug7: [0, 4, 8, 10],
  "7#5": [0, 4, 8, 10],
  "7b5": [0, 4, 6, 10],
  "9": [0, 4, 7, 10, 2],
  maj9: [0, 4, 7, 11, 2],
  M9: [0, 4, 7, 11, 2],
  m9: [0, 3, 7, 10, 2],
  min9: [0, 3, 7, 10, 2],
  add9: [0, 4, 7, 2],
  madd9: [0, 3, 7, 2],
  "m(add9)": [0, 3, 7, 2],
  add11: [0, 4, 7, 5],
  add13: [0, 4, 7, 9],
  "6add9": [0, 4, 7, 9, 2],
  "6/9": [0, 4, 7, 9, 2],
  m6add9: [0, 3, 7, 9, 2],
  "11": [0, 4, 7, 10, 2, 5],
  m11: [0, 3, 7, 10, 2, 5],
  maj11: [0, 4, 7, 11, 2, 5],
  "13": [0, 4, 7, 10, 2, 9],
  maj13: [0, 4, 7, 11, 2, 9],
  m13: [0, 3, 7, 10, 2, 9],
  "7sus4": [0, 5, 7, 10],
  "7sus2": [0, 2, 7, 10],
  "9sus4": [0, 5, 7, 10, 2],
  "maj7#11": [0, 4, 7, 11, 6],
  "maj7#5": [0, 4, 8, 11],
  "7b9": [0, 4, 7, 10, 1],
  "7#9": [0, 4, 7, 10, 3],
  "7#11": [0, 4, 7, 10, 6],
  "7b13": [0, 4, 7, 10, 8],
  "9#11": [0, 4, 7, 10, 2, 6],
  "maj9#11": [0, 4, 7, 11, 2, 6],
};

export type ParsedChord = { root: number; quality: string; bass: number | null };

export function parseChord(name: string): ParsedChord | null {
  const m = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(name.trim());
  if (!m) return null;
  const root = pcOf(m[1]);
  if (root < 0) return null;
  const quality = m[2];
  if (!(quality in QUALITIES)) return null;
  const bass = m[3] ? pcOf(m[3]) : null;
  if (bass !== null && bass < 0) return null;
  return { root, quality, bass };
}

export const isValidChord = (n: string) => parseChord(n) !== null;

/** Parsed chord plus its interval recipe (semitones above the root). */
export function chordSpec(name: string) {
  const c = parseChord(name);
  if (!c) return null;
  return {
    root: c.root,
    bass: c.bass ?? c.root,
    slash: c.bass !== null,
    quality: c.quality,
    intervals: QUALITIES[c.quality] ?? QUALITIES[""],
  };
}

export function transposeChord(name: string, semis: number, flats: boolean) {
  const c = parseChord(name);
  if (!c) return name;
  const bass = c.bass === null ? "" : "/" + noteName(c.bass + semis, flats);
  return noteName(c.root + semis, flats) + c.quality + bass;
}

/** Flats read better in keys that are written with flats. */
export const prefersFlats = (keyPc: number) => [5, 10, 3, 8, 1].includes(((keyPc % 12) + 12) % 12);

/** Pitch classes in a chord, root first, bass (if any) last. */
export function chordTones(name: string) {
  const c = parseChord(name);
  if (!c) return [];
  const intervals = QUALITIES[c.quality] ?? QUALITIES[""];
  const pcs = intervals.map((x) => (c.root + x) % 12);
  if (c.bass !== null && !pcs.includes(c.bass)) pcs.push(c.bass);
  return [...new Set(pcs)];
}

export const chordRoot = (name: string) => parseChord(name)?.root ?? 0;
export const chordBass = (name: string) => {
  const c = parseChord(name);
  return c ? (c.bass ?? c.root) : 0;
};

/** Simplified chords: plain triads, no slash bass, no extensions. */
export function simplifyChord(name: string) {
  const c = parseChord(name);
  if (!c) return name;
  const q = c.quality;
  const rootName = name.trim().match(/^[A-G][#b]?/)![0];
  if (q === "dim" || q === "°" || q === "m7b5" || q === "min7b5" || q === "ø" || q === "ø7" || q === "dim7") return rootName + "dim";
  if (q === "aug" || q === "+") return rootName + "aug";
  if (q === "sus2") return rootName + "sus2";
  if (q === "sus" || q === "sus4") return rootName + "sus4";
  if (q === "5") return rootName + "5";
  const minor = (q.startsWith("m") && !q.startsWith("maj")) || q.startsWith("min") || q.startsWith("-");
  return rootName + (minor ? "m" : "");
}

const ROMAN_DEGREE: Record<number, string> = { 1: "I", 2: "II", 3: "III", 4: "IV", 5: "V", 6: "VI", 7: "VII" };

/** "b3" | "5" | "7" → "♭III" | "V" | "VII"; lowercase=true → "iv", "vii" etc. */
function degreeTokenToRoman(token: string, lowercase = false): string {
  const m = token.match(/^b?([1-7])/);
  if (!m) return token;
  let r = ROMAN_DEGREE[Number(m[1])];
  if (token.startsWith("b")) r = "♭" + r;
  return lowercase ? r.toLowerCase() : r;
}

export type NumeralSystem = "arabic" | "roman";

/** Convert a chord name to its Nashville number in the given key.
    Major key: 1, 2m, 3m, 4, 5, 6m, 7° (and 7b5 for m7b5)
    Minor key (from minor tonic): 1m, 2°, b3, 4m, 5m, b6, b7
    Minor key (from relative major): 6m, 7°, 1, 2m, 3m, 4, 5
    Preserves qualities (4maj7, 5sus4), accidentals (b7), slash bass (D/F# in G = 5/7).
    system "roman" renders scale degrees as Roman numerals (I, ii, IV, V7, ♭VI…). */
export function chordToNashville(chord: string, keyPc: number, keyMode: "major" | "minor", countFromRelativeMajor = false, system: NumeralSystem = "arabic"): string {
  const c = parseChord(chord);
  if (!c) return chord;
  const { root, quality, bass } = c;
  const isMinorKey = keyMode === "minor";
  let tonicPc = keyPc;
  let degrees: { pc: number; num: string; alt: string }[];
  if (isMinorKey && !countFromRelativeMajor) {
    // Minor tonic degrees (Nashville from i)
    degrees = [
      { pc: tonicPc, num: "1", alt: "1m" },
      { pc: (tonicPc + 2) % 12, num: "2", alt: "2°" },
      { pc: (tonicPc + 3) % 12, num: "b3", alt: "b3" },
      { pc: (tonicPc + 5) % 12, num: "4", alt: "4m" },
      { pc: (tonicPc + 7) % 12, num: "5", alt: "5m" },
      { pc: (tonicPc + 8) % 12, num: "b6", alt: "b6" },
      { pc: (tonicPc + 10) % 12, num: "b7", alt: "b7" },
    ];
  } else if (isMinorKey && countFromRelativeMajor) {
    // Relative major degrees (vi = 6m)
    const relMajPc = (tonicPc + 3) % 12;
    degrees = [
      { pc: relMajPc, num: "1", alt: "6m" },
      { pc: (relMajPc + 2) % 12, num: "2", alt: "7°" },
      { pc: (relMajPc + 4) % 12, num: "3", alt: "1" },
      { pc: (relMajPc + 5) % 12, num: "4", alt: "2m" },
      { pc: (relMajPc + 7) % 12, num: "5", alt: "3m" },
      { pc: (relMajPc + 9) % 12, num: "6", alt: "4" },
      { pc: (relMajPc + 11) % 12, num: "7", alt: "5" },
    ];
    tonicPc = relMajPc;
  } else {
    // Major key degrees
    degrees = [
      { pc: tonicPc, num: "1", alt: "1" },
      { pc: (tonicPc + 2) % 12, num: "2", alt: "2m" },
      { pc: (tonicPc + 4) % 12, num: "3", alt: "3m" },
      { pc: (tonicPc + 5) % 12, num: "4", alt: "4" },
      { pc: (tonicPc + 7) % 12, num: "5", alt: "5" },
      { pc: (tonicPc + 9) % 12, num: "6", alt: "6m" },
      { pc: (tonicPc + 11) % 12, num: "7", alt: "7°" },
    ];
  }
  const deg = degrees.find((d) => d.pc === root);
  if (!deg) return chord; // root not diatonic — return as-is
  let num = deg.num;
  // Quality mapping: preserve extensions/alterations but use Nashville base
  let q = quality;
  const isMinor = (q.startsWith("m") && !q.startsWith("maj")) || q.startsWith("min") || q.startsWith("-");
  const isDim = q === "dim" || q === "°" || q === "dim7";
  const isM7b5 = q === "m7b5" || q === "min7b5" || q === "ø" || q === "ø7";
  const isAug = q === "aug" || q === "+";
  const isSus = q === "sus" || q === "sus4" || q === "sus2";
  // If the chord quality matches the expected diatonic quality, show just the number
  const expectedMinor = deg.alt.endsWith("m") || deg.alt.endsWith("°");
  if (expectedMinor && (isMinor || isM7b5)) num = deg.alt.replace(/m$/, "");
  else if (!expectedMinor && !isMinor && !isDim && !isM7b5 && !isAug && !isSus) num = deg.alt;
  else num = deg.num; // show bare number + quality
  // Add quality suffix (omit plain major, minor uses 'm')
  let suffix = "";
  if (isMinor && !isM7b5) suffix = "m";
  else if (isM7b5) suffix = "ø7";
  else if (isDim) suffix = "°7";
  else if (isAug) suffix = "+";
  else if (isSus) suffix = q === "sus2" ? "sus2" : "sus4";
  else if (q === "maj7" || q === "M7" || q === "Δ" || q === "Δ7") suffix = "maj7";
  else if (q === "7" || q === "dom7") suffix = "7";
  else if (q === "6") suffix = "6";
  else if (q === "9") suffix = "9";
  else if (q === "13") suffix = "13";
  else if (q) suffix = q; // fallback for other qualities
  // Slash bass
  let bassStr = "";
  if (bass !== null && bass !== root) {
    const bassDeg = degrees.find((d) => d.pc === bass);
    if (bassDeg) bassStr = "/" + bassDeg.num;
    else bassStr = "/" + noteName(bass, false);
  }
  if (system !== "roman") return num + suffix + bassStr;
  // Roman numerals: case carries the quality — minor/dim/half-dim lowercase,
  // the "m" suffix is dropped since lowercase already means minor.
  const lower = suffix === "m" || suffix.startsWith("°") || suffix.startsWith("ø");
  const rsuffix = suffix === "m" ? "" : suffix;
  const rb = bassStr.match(/^\/(b?[1-7])$/) ? "/" + degreeTokenToRoman(bassStr.slice(1)) : bassStr;
  return degreeTokenToRoman(num, lower) + rsuffix + rb;
}

export const midiFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const midiName = (m: number) => SHARP[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
