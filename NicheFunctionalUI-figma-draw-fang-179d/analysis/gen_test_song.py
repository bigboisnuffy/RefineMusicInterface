"""Generate a 4-minute test song (stdlib only) for analysis pipeline testing.
100 BPM, C major, I-V-vi-IV progression, kick/snare/hat + bass + pad."""
import math
import random
import struct
import wave
from pathlib import Path

SR = 22050
BPM = 100
BEAT = 60.0 / BPM
BAR = BEAT * 4
DUR = 240.0  # 4 minutes
OUT = Path(__file__).resolve().parent / "test_song_4min.wav"

random.seed(7)
N = int(SR * DUR)
buf = [0.0] * N

def add_tone(freq, start, dur, vol, kind="sine"):
    i0, i1 = int(start * SR), min(N, int((start + dur) * SR))
    for i in range(i0, i1):
        t = (i - i0) / SR
        env = min(1.0, t / 0.01) * math.exp(-t / max(dur * 0.9, 0.05))
        if kind == "sine":
            v = math.sin(2 * math.pi * freq * t)
        else:  # triangle-ish
            v = 2 * abs(2 * ((freq * t) % 1) - 1) - 1
        buf[i] += v * vol * env

def add_noise(start, dur, vol, hp=False):
    i0, i1 = int(start * SR), min(N, int((start + dur) * SR))
    prev = 0.0
    for i in range(i0, i1):
        t = (i - i0) / SR
        env = math.exp(-t / max(dur, 0.02))
        x = random.uniform(-1, 1)
        if hp:
            prev = 0.7 * (prev + x - getattr(add_noise, "_l", 0.0))
            add_noise._l = x
            x = prev
        buf[i] += x * vol * env

# chord progression per 2 bars: C, G, Am, F  (semitones from C4=261.63)
PROG = [[0, 4, 7, 11], [7, 11, 14, 17], [9, 12, 16, 19], [5, 9, 12, 17]]
ROOTS = [130.81, 98.0, 110.0, 87.31]  # C3 G2 A2 F2

n_bars = int(DUR / BAR)
for bar in range(n_bars):
    t0 = bar * BAR
    chord = PROG[(bar // 2) % 4]
    # pad chord (whole bar)
    for semi in chord:
        f = 261.63 * (2 ** (semi / 12))
        add_tone(f, t0, BAR * 0.98, 0.05, "tri")
        add_tone(f * 2, t0, BAR * 0.98, 0.02, "sine")
    # bass on beats 1 & 3
    root = ROOTS[(bar // 2) % 4]
    for b in (0, 2):
        add_tone(root, t0 + b * BEAT, BEAT * 0.9, 0.22, "sine")
    # drums: kick 1&3, snare 2&4, hats 8ths
    for b in (0, 2):
        add_tone(120, t0 + b * BEAT, 0.18, 0.5, "sine")
        # pitch drop
    for b in (1, 3):
        add_noise(t0 + b * BEAT, 0.12, 0.3, hp=True)
    for e in range(8):
        add_noise(t0 + e * BEAT / 2, 0.03, 0.08, hp=True)

# soft clip + write 16-bit mono wav
peak = max(1e-6, max(abs(x) for x in buf))
gain = 0.89 / peak
with wave.open(str(OUT), "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    frames = bytearray()
    for x in buf:
        v = max(-1.0, min(1.0, x * gain))
        frames += struct.pack("<h", int(v * 32767))
    w.writeframes(bytes(frames))
print(f"wrote {OUT} ({OUT.stat().st_size/1e6:.1f} MB, {DUR/60:.0f} min, {BPM} bpm)")
