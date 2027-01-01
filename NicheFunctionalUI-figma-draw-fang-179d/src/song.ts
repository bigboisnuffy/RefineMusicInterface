/** `hold` = the chord continues from the previous bar (rendered as one long block). */
export type Cell = { beat: number; name: string; hold?: boolean };
export type Bar = { cells: Cell[]; lyric?: string };
export type Section = { name: string; start: number; len: number };

const one = (n: string): Cell[] => [{ beat: 0, name: n }];
const two = (a: string, b: string): Cell[] => [{ beat: 0, name: a }, { beat: 2, name: b }];

const L = (cells: Cell[], lyric?: string): Bar => ({ cells, lyric });

export const SONG = {
  title: "Harbour Lights",
  artist: "Demo track (synthesised stems)",
  bpm: 96,
  keyPc: 7, // G major
  sections: [
    { name: "Intro", start: 0, len: 4 },
    { name: "Verse 1", start: 4, len: 8 },
    { name: "Chorus", start: 12, len: 8 },
    { name: "Verse 2", start: 20, len: 8 },
    { name: "Outro", start: 28, len: 4 },
  ] as Section[],
  bars: [
    L(one("G")), L(one("Em")), L(one("Cmaj7")), L(two("D", "Dsus4")),
    L(one("G"), "Streetlamps hum along the quay"),
    L(one("D/F#"), "salt wind folding up the sea"),
    L(one("Em7"), "every window turning gold"),
    L(one("Cmaj7"), "one more night I can't be told"),
    L(one("G"), "ropes are creaking, boats are tied"),
    L(one("D"), "somewhere a radio is low"),
    L(one("Em"), "all the things I meant to say"),
    L(two("Dsus4", "D"), "drift out slow"),
    L(one("C"), "Hold the lights, hold the lights"),
    L(one("G"), "keep them burning till the dawn"),
    L(one("D"), "hold the lights, hold the lights"),
    L(one("Em7"), "I'll be here when you're gone"),
    L(one("C"), "Hold the lights, hold the lights"),
    L(one("G/B"), "let the harbour bring you home"),
    L(two("Am7", "D"), "hold the lights"),
    L(one("G"), "you're not alone"),
    L(one("G"), "Morning pulls the tide away"),
    L(one("D/F#"), "gulls are arguing with the bell"),
    L(one("Em7"), "I fold the map along its crease"),
    L(one("Cmaj7"), "and learn to wish you well"),
    L(one("G"), "ropes untied and engine low"),
    L(one("D"), "the city shrinking in the glass"),
    L(one("Em"), "everything I meant to say"),
    L(two("Dsus4", "D"), "let it pass"),
    L(one("C")), L(one("G")), L(one("Am7")), L(one("G")),
  ] as Bar[],
};

export const SECTION_TONE: Record<string, string> = {
  Intro: "#98989d",
  "Verse 1": "#64d2ff",
  Chorus: "#ff9f0a",
  "Verse 2": "#64d2ff",
  Outro: "#98989d",
};

export const PLAYLIST = [
  { title: "Harbour Lights", meta: "G major · 96 bpm", ready: true },
  { title: "Slow Fade Parade", meta: "Queued", ready: false },
  { title: "Kitchen Table Blues", meta: "Queued", ready: false },
];
