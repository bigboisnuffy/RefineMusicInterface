"""Stage implementations for analyze.py. Each stage runs in its own process
(via `python stages.py <stage> ...`) so model memory is released between
steps — important on an 8 GB machine.

Every stage reports progress as bare `progress <pct>%` lines, which analyze.py
turns into the `[<step>] <pct>%` lines server.py parses. Torch stages honour
the ANALYSIS_THREADS env var so concurrent stages share the cores instead of
each grabbing every one.
"""
import argparse
import importlib.resources
import json
import os
import sys
import threading
from pathlib import Path


def progress(pct: float) -> None:
    print(f"progress {max(0, min(100, round(pct)))}%", flush=True)


def limit_threads() -> int:
    """Cap torch's intra-op threads for this stage (returns the cap, or 0 for
    torch's default). Must be called before any parallel torch work."""
    import torch  # noqa: E402

    n = int(os.environ.get("ANALYSIS_THREADS", "0") or 0)
    if n > 0:
        torch.set_num_threads(n)
    print(f"torch threads: {torch.get_num_threads()} (physical cores: {os.cpu_count()})", flush=True)
    return n or torch.get_num_threads()


def pick_device() -> str:
    """torch device for the small models (beats, chords): the GPU when a CUDA
    build of torch is installed, otherwise CPU. ANALYSIS_DEVICE=cpu forces
    CPU; the pipeline is otherwise identical on either."""
    import torch  # noqa: E402

    if os.environ.get("ANALYSIS_DEVICE", "auto") == "cpu":
        return "cpu"
    return "cuda" if torch.cuda.is_available() else "cpu"


def stage_beats(audio: str, out: str) -> None:
    """Beat This! beat/downbeat tracking -> JSON."""
    import torch  # noqa: E402  (heavy import, fresh process)

    limit_threads()
    device = pick_device()
    from beat_this.inference import File2Beats, aggregate_prediction, split_piece  # noqa: E402
    from beat_this.preprocessing import load_audio  # noqa: E402

    f2b = File2Beats(checkpoint_path="final0", device=device)
    audio = str(Path(audio).resolve())
    try:
        # Same pipeline as File2Beats.__call__ / Spect2Frames.spect2frames
        # (chunk 1500 frames, 6-frame borders, keep_first), opened up so the
        # per-chunk model passes can report progress.
        signal, sr = load_audio(audio)
        progress(10)
        spect = f2b.signal2spect(signal, sr)
        progress(15)
        chunks, starts = split_piece(spect, 1500, border_size=6, avoid_short_end=True)
        preds = []
        with torch.inference_mode():
            for i, chunk in enumerate(chunks):
                p = f2b.model(chunk.unsqueeze(0))
                preds.append({"beat": p["beat"][0], "downbeat": p["downbeat"][0]})
                progress(15 + 80 * (i + 1) / len(chunks))
        beat_logits, downbeat_logits = aggregate_prediction(preds, starts, spect.shape[0], 1500, 6, "keep_first", spect.device)
        beats, downbeats = f2b.frames2beats(beat_logits.float(), downbeat_logits.float())
    except (AttributeError, TypeError, ImportError):
        # beat_this's internals moved: fall back to its public call.
        beats, downbeats = f2b(audio)
    progress(98)
    beats = sorted(float(b) for b in beats)
    downbeats = sorted(float(d) for d in downbeats)
    # Drop duplicate/near-simultaneous detections — a double trigger reads as a
    # tiny IOI and drags the tempo estimate (and the client's grid repair) off.
    beats = [b for i, b in enumerate(beats) if i == 0 or b - beats[i - 1] > 0.03]
    ios = [b - a for a, b in zip(beats, beats[1:]) if b > a]
    ios.sort()
    tempo = None
    if ios:
        med = ios[len(ios) // 2]
        # Trim octave errors: keep IOIs within a plausible window of the median,
        # then re-take the median so a few half/double beats don't skew the BPM.
        core = sorted(g for g in ios if 0.6 * med <= g <= 1.6 * med) or ios
        tempo = round(60.0 / core[len(core) // 2], 2)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"beats": beats, "downbeats": downbeats, "tempo_bpm": tempo}, f)


def stage_notes(audio: str, out: str) -> None:
    """Basic Pitch note transcription -> JSON (chord verification + piano roll)."""
    from basic_pitch.inference import predict  # noqa: E402  (heavy import, fresh process)

    progress(10)
    note_events, _midi, _wav = predict(str(Path(audio).resolve()))
    notes = [
        {
            "pitch": int(round(n.pitch_midi)),
            "start": round(float(n.start_time), 3),
            "end": round(float(n.end_time), 3),
            "amp": round(float(n.amplitude), 3),
        }
        for n in note_events
    ]
    notes.sort(key=lambda n: (n["start"], n["pitch"]))
    with open(out, "w", encoding="utf-8") as f:
        json.dump(notes, f)


# JAMS quality -> the Harte-style quality the app's chart understands
# (harteToApp in src/analysis.ts). Everything the "submission" dictionary can
# emit is already known to the app except these; anything unknown still
# degrades to the plain root there rather than an invalid chord.
_JAMS_TO_HARTE = {
    "maj": "",        # major -> bare root, the style BTC emitted before
    "hdim7": "m7b5",  # half-diminished
    "sus4(b7)": "7sus4",
}


def _jams_to_harte(label: str) -> str:
    """lv-chordia JAMS label ("C:maj", "A:min7", "C:hdim7", "N") -> the
    root[:quality][/bass] style the previous BTC stage emitted."""
    if label in ("", "N", "n", "X", "no chord"):
        return "N"
    main, slash, bass = label.partition("/")
    root, sep, quality = main.partition(":")
    quality = _JAMS_TO_HARTE.get(quality, quality)
    out = root + (sep + quality if quality else "")
    return out + slash + bass if slash else out


def stage_chords(audio: str, out: str) -> None:
    """lv-chordia chord recognition (ISMIR'19 large-vocabulary model, MIT licence)."""
    import numpy as np  # noqa: E402

    audio = str(Path(audio).resolve())
    # Decode the audio in the background while torch imports: the import is
    # seconds of single-core disk/CPU work that never touches the decoder, so
    # the ~2-4 s of decoding rides along for free instead of running after it.
    decoded: dict = {}

    def decode() -> None:
        try:
            import librosa

            decoded["y"] = librosa.load(audio, sr=22050, mono=True)[0]
        except Exception as exc:  # noqa: BLE001 - re-raised on the main thread
            decoded["error"] = exc

    loader = threading.Thread(target=decode, daemon=True)
    loader.start()

    import torch  # noqa: E402  (heavy import, fresh process)

    limit_threads()

    # lv-chordia's bundled checkpoints use the pre-1.6 torch serialization
    # format, which torch>=2.6 refuses under the now-default weights_only=True.
    # The files ship inside the pinned package, so loading them is no less
    # trusted than importing the package itself.
    _orig_load = torch.load
    torch.load = lambda *args, **kwargs: _orig_load(*args, **{**kwargs, "weights_only": False})

    from lv_chordia.chord_recognition import load_ensemble  # noqa: E402
    from lv_chordia.extractors.cqt import CQTV2  # noqa: E402
    from lv_chordia.extractors.xhmm_ismir import XHMMDecoder  # noqa: E402
    from lv_chordia.mir import io, DataEntry  # noqa: E402
    from lv_chordia.settings import DEFAULT_HOP_LENGTH, DEFAULT_SR  # noqa: E402

    # Same pipeline as lv_chordia.chord_recognition(), opened up for progress.
    device = torch.device(pick_device())
    ensemble = load_ensemble(device.type == "cuda", device=device)
    progress(5)
    loader.join()
    if "error" in decoded:
        raise decoded["error"]
    entry = DataEntry()
    entry.prop.set("sr", DEFAULT_SR)
    entry.prop.set("hop_length", DEFAULT_HOP_LENGTH)
    entry.append_data(decoded.pop("y"), io.MusicIO, "music")
    progress(12)
    entry.append_extractor(CQTV2, "cqt")
    cqt = entry.cqt
    progress(45)
    probs = []
    for i, net in enumerate(ensemble):
        probs.append(net.inference(cqt))
        progress(45 + 50 * (i + 1) / len(ensemble))
    probs = [np.mean([p[i] for p in probs], axis=0) for i in range(len(probs[0]))]
    with importlib.resources.path("lv_chordia.data", "submission_chord_list.txt") as data_file:
        hmm = XHMMDecoder(template_file=str(data_file))
    chordlab = hmm.decode_to_chordlab(entry, probs, False)
    progress(98)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(
            [{"start": round(float(r[0]), 3), "end": round(float(r[1]), 3), "chord": _jams_to_harte(r[2])}
             for r in chordlab],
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
    progress(30)
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr).mean(axis=1)
    progress(85)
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


STAGES = {"beats": stage_beats, "chords": stage_chords, "key": stage_key, "notes": stage_notes}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=sorted(STAGES))
    ap.add_argument("audio")
    ap.add_argument("out")
    args = ap.parse_args()
    STAGES[args.stage](args.audio, args.out)
    progress(100)
    return 0


if __name__ == "__main__":
    sys.exit(main())
