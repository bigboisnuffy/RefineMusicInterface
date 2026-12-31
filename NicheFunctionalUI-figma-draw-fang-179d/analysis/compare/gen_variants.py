"""Generate two extra songs for chord-model comparison (adapted from
analysis/gen_test_song.py — same synthesis, different keys/progressions/tempo).

Variant A: A minor, Am-F-C-E7 (i-VI-III-V7), 120 BPM, 2 min.
Variant B: G major, Am7-D7-Gmaj7-Em7 (ii-V-I-vi), 85 BPM, 2 min.
"""
import math
import random
import struct
import wave
from pathlib import Path

SR = 22050
HERE = Path(__file__).resolve().parent


def gen(name: str, bpm: int, dur: float, prog: list[list[int]], roots: list[float], base: float) -> None:
    BEAT = 60.0 / bpm
    BAR = BEAT * 4
    random.seed(11)
    N = int(SR * dur)
    buf = [0.0] * N

    def add_tone(freq, start, dur, vol, kind="sine"):
        i0, i1 = int(start * SR), min(N, int((start + dur) * SR))
        for i in range(i0, i1):
            t = (i - i0) / SR
            env = min(1.0, t / 0.01) * math.exp(-t / max(dur * 0.9, 0.05))
            if kind == "sine":
                v = math.sin(2 * math.pi * freq * t)
            else:
                v = 2 * abs(2 * ((freq * t) % 1) - 1) - 1
            buf[i] += v * vol * env

    def add_noise(start, dur, vol, hp=False):
        i0, i1 = int(start * SR), min(N, int((start + dur) * SR))
        prev = 0.0
        state = {"l": 0.0}
        for i in range(i0, i1):
            t = (i - i0) / SR
            env = math.exp(-t / max(dur, 0.02))
            x = random.uniform(-1, 1)
            if hp:
                prev = 0.7 * (prev + x - state["l"])
                state["l"] = x
                x = prev
            buf[i] += x * vol * env

    n_bars = int(dur / BAR)
    for bar in range(n_bars):
        t0 = bar * BAR
        chord = prog[(bar // 2) % len(prog)]
        for semi in chord:
            f = base * (2 ** (semi / 12))
            add_tone(f, t0, BAR * 0.98, 0.05, "tri")
            add_tone(f * 2, t0, BAR * 0.98, 0.02, "sine")
        root = roots[(bar // 2) % len(roots)]
        for b in (0, 2):
            add_tone(root, t0 + b * BEAT, BEAT * 0.9, 0.22, "sine")
        for b in (0, 2):
            add_tone(120, t0 + b * BEAT, 0.18, 0.5, "sine")
        for b in (1, 3):
            add_noise(t0 + b * BEAT, 0.12, 0.3, hp=True)
        for e in range(8):
            add_noise(t0 + e * BEAT / 2, 0.03, 0.08, hp=True)

    peak = max(1e-6, max(abs(x) for x in buf))
    gain = 0.89 / peak
    out = HERE / f"{name}.wav"
    with wave.open(str(out), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        frames = bytearray()
        for x in buf:
            v = max(-1.0, min(1.0, x * gain))
            frames += struct.pack("<h", int(v * 32767))
        w.writeframes(bytes(frames))
    print(f"wrote {out.name} ({out.stat().st_size/1e6:.1f} MB, {dur/60:.0f} min, {bpm} bpm)")


# Both progressions are spelled as absolute semitones above C4 (261.63 Hz) so
# the pad voicings and the bass roots agree. Each bass root matches its chord.
_C4 = 261.63
PC = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}


def chord(root: str, intervals: list[int]) -> list[int]:
    """Pitch classes (semitones above C4) for root + intervals from the root."""
    return [PC[root] + i for i in intervals]


# Variant A: A minor — Am, F, C, E7
PROG_A = [chord("A", [0, 3, 7]), chord("F", [0, 4, 7]), chord("C", [0, 4, 7]), chord("E", [0, 4, 7, 10])]
ROOTS_A = [110.0, 87.31, 130.81, 82.41]  # A2, F2, C3, E2

# Variant B: G major — Am7, D7, Gmaj7, Em7
PROG_B = [chord("A", [0, 3, 7, 10]), chord("D", [0, 4, 7, 10]), chord("G", [0, 4, 7, 11]), chord("E", [0, 3, 7, 10])]
ROOTS_B = [110.0, 73.42, 98.0, 82.41]  # A2, D2, G2, E2

if __name__ == "__main__":
    gen("variant_a_am_120bpm", 120, 120.0, PROG_A, ROOTS_A, _C4)
    gen("variant_b_gmaj_85bpm", 85, 120.0, PROG_B, ROOTS_B, _C4)
