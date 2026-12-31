"""Compare lv-chordia vs BTC chord outputs on the same songs.

Agreement = fraction of 1-second grid points where both models assign the
same chord (after normalising to the app's label syntax via the same rules
stage_chords applies). Also prints both models' condensed progressions and,
for the synthetic songs, the ground-truth progression from the generator.
"""
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
ANALYSIS = HERE.parent

# Same conversion the app's harteToApp() applies (see src/analysis.ts QUAL_MAP).
QUAL = {
    "": "", "maj": "", "min": "m", "min7": "m7", "maj7": "maj7", "7": "7",
    "dim": "dim", "dim7": "dim7", "aug": "aug", "sus2": "sus2", "sus4": "sus4",
    "m7b5": "m7b5", "7sus4": "7sus4", "9": "9", "maj9": "maj9", "min9": "m9",
    "11": "11", "13": "13",
}


def to_app(label: str) -> str:
    if label in ("", "N", "n", "X", "no chord"):
        return "N.C."
    main, slash, bass = label.partition("/")
    root, sep, quality = main.partition(":")
    if quality not in QUAL:
        return root  # unknown quality -> plain root, like the app does
    out = root + QUAL[quality]
    if re.fullmatch(r"[A-G][#b]?", bass):
        out += "/" + bass
    return out


def chord_at(segs, t):
    for s in segs:
        if s["start"] <= t < s["end"]:
            return to_app(s["chord"])
    return "N.C."


def condensed(segs):
    """Collapse consecutive segments with the same app-level chord."""
    out = []
    for s in segs:
        c = to_app(s["chord"])
        if out and out[-1][0] == c:
            out[-1][2] = s["end"]
        else:
            out.append([c, s["start"], s["end"]])
    return out


SONGS = [
    ("test song (C major, C-G-Am-F, 100 bpm)", "lv_test_song/chords.json", ANALYSIS / "test_out/chords.json"),
    ("variant A (A minor, Am-F-C-E7, 120 bpm)", "lv_variant_a_am_120bpm/chords.json", HERE / "variant_a_am_120bpm_btc.json"),
    ("variant B (G major, Am7-D7-Gmaj7-Em7, 85 bpm)", "lv_variant_b_gmaj_85bpm/chords.json", HERE / "variant_b_gmaj_85bpm_btc.json"),
    ("real song (3:20 mp3)", "source_lv.json", ANALYSIS / "jobs/ec98794e-b13e-43db-97a4-b121658ee4a8/out/chords.json"),
]

for title, lv_rel, btc_path in SONGS:
    lv = json.load(open(HERE / lv_rel, encoding="utf-8"))
    btc = json.load(open(btc_path, encoding="utf-8"))
    end = min(max(s["end"] for s in lv), max(s["end"] for s in btc))
    grid = [t * 0.5 for t in range(int(end * 2))]
    agree = sum(chord_at(lv, t) == chord_at(btc, t) for t in grid)
    print(f"\n=== {title} ===")
    print(f"  segments: lv-chordia {len(lv)}, BTC {len(btc)}   1s-grid agreement: {agree}/{len(grid)} = {agree / len(grid):.0%}")
    print("  lv-chordia:", " | ".join(f"{c}@{a:.1f}-{b:.1f}" for c, a, b in condensed(lv))[:400])
    print("  BTC:       ", " | ".join(f"{c}@{a:.1f}-{b:.1f}" for c, a, b in condensed(btc))[:400])

# All converted labels must be in the app's quality map (chart/diagram safe).
unknown = set()
for _, lv_rel, _ in SONGS:
    for s in json.load(open(HERE / lv_rel, encoding="utf-8")):
        main, _, _ = s["chord"].partition("/")
        _, _, q = main.partition(":")
        if q not in QUAL:
            unknown.add(s["chord"])
print("\nlabels outside the app's quality map:", unknown or "none")
