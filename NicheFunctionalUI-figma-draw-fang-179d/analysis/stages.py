"""Stage implementations for analyze.py. Each stage runs in its own process
(via `python stages.py <stage> ...`) so model memory is released between
steps — important on an 8 GB machine."""
import argparse
import json
import sys


def stage_beats(audio: str, out: str) -> None:
    """Beat This! beat/downbeat tracking -> JSON."""
    from beat_this.inference import File2Beats  # noqa: E402  (heavy import, fresh process)

    f2b = File2Beats(checkpoint_path="final0", device="cpu")
    beats, downbeats = f2b(audio)
    beats = [float(b) for b in beats]
    downbeats = [float(d) for d in downbeats]
    ios = [b - a for a, b in zip(beats, beats[1:]) if b > a]
    ios.sort()
    tempo = round(60.0 / ios[len(ios) // 2], 2) if ios else None
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"beats": beats, "downbeats": downbeats, "tempo_bpm": tempo}, f)


def stage_chords(audio: str, out: str) -> None:
    """BTC chord recognition (Hugging Face packaging of the ISMIR'19 model)."""
    import torch  # noqa: F401  (fail early with a clear message if missing)
    from transformers import AutoModel  # noqa: E402

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = AutoModel.from_pretrained("puar-playground/btc-chord", trust_remote_code=True, device=device)
    segments = model.predict(audio)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(
            [{"start": round(float(s["start"]), 3), "end": round(float(s["end"]), 3), "chord": s["chord"]}
             for s in segments],
            f,
        )


# Krumhansl-Schmuckler key profiles (A=0 .. G#=11).
_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def _corr(a: list[float], b: list[float]) -> float:
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    da = sum((x - ma) ** 2 for x in a) ** 0.5
    db = sum((y - mb) ** 2 for y in b) ** 0.5
    return num / (da * db) if da and db else 0.0


def stage_key(audio: str, out: str) -> None:
    """Key estimate from mean chroma vs Krumhansl-Schmuckler profiles."""
    import librosa  # noqa: E402
    import numpy as np  # noqa: E402

    y, sr = librosa.load(audio, sr=22050, mono=True)
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr).mean(axis=1)
    chroma = chroma / chroma.sum() if chroma.sum() else chroma
    best = (-2.0, "C", "major")
    for root in range(12):
        for mode, prof in (("major", _MAJOR), ("minor", _MINOR)):
            rotated = prof[-root:] + prof[:-root] if root else prof[:]
            c = _corr(list(chroma), rotated)
            if c > best[0]:
                best = (c, _NAMES[root], mode)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"key": best[1], "mode": best[2], "confidence": round(float(best[0]), 4)}, f)


STAGES = {"beats": stage_beats, "chords": stage_chords, "key": stage_key}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=sorted(STAGES))
    ap.add_argument("audio")
    ap.add_argument("out")
    args = ap.parse_args()
    STAGES[args.stage](args.audio, args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
