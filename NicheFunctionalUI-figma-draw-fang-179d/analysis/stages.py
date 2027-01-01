"""Stage implementations for analyze.py. Each stage runs in its own process
(via `python stages.py <stage> ...`) so model memory is released between
steps — important on an 8 GB machine.

Every stage reports progress as bare `progress <pct>%` lines, which analyze.py
turns into the `[<step>] <pct>%` lines server.py parses. Torch stages honour
the ANALYSIS_THREADS env var so concurrent stages share the cores instead of
each grabbing every one.

Stages:
    beats   Beat This! (final0 checkpoint) -> beats, downbeats, tempo changes,
            estimated time signature
    chords  lv-chordia -> cleaned Harte chord segments
    key     S-KEY ChromaNet global key + key-change segments (Krumhansl-
            Schmuckler fallback)
    notes   Basic Pitch if installed, otherwise the built-in CQT note
            transcriber

`reconcile_chords()` is imported by analyze.py after the stages run to
cross-check chord segments against the detected notes.
"""
import argparse
import importlib.resources
import importlib.util
import json
import math
import numbers
import os
import re
import statistics
import sys
import threading
from collections import Counter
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
    """torch device for the small models (beats, chords, key): the GPU when a
    CUDA build of torch is installed, otherwise CPU. ANALYSIS_DEVICE=cpu forces
    CPU; the pipeline is otherwise identical on either."""
    import torch  # noqa: E402

    if os.environ.get("ANALYSIS_DEVICE", "auto") == "cpu":
        return "cpu"
    return "cuda" if torch.cuda.is_available() else "cpu"


# ---------------------------------------------------------------------------
# Beat This!: beats, tempo changes, time signature
# ---------------------------------------------------------------------------


def _rolling_median(values: list[float], radius: int) -> list[float]:
    n = len(values)
    return [statistics.median(values[max(0, i - radius):min(n, i + radius + 1)]) for i in range(n)]


def _estimate_tempo_changes(beats: list[float], tempo: float | None) -> list[dict]:
    """Derive sustained tempo changes from the beat grid.

    Per-beat BPM comes from a rolling median of nearby inter-beat intervals
    (window 9, which smooths single noisy IOIs). A new tempo entry is emitted
    only when the median over the next >= 8 beats departs by more than 4% from
    the current tempo; steady music therefore yields a single entry at beat 0.
    """
    n = len(beats)
    if n == 0:
        return []
    if n == 1:
        return [{"time": round(beats[0], 3), "beat": 0, "bpm": round(float(tempo or 0), 2)}]

    ios = [beats[i + 1] - beats[i] for i in range(n - 1)]
    smooth_ios = _rolling_median(ios, 4)
    bpms = [60.0 / io if io > 1e-6 else float(tempo or 0.0) for io in smooth_ios]
    bpms.append(bpms[-1] if bpms else float(tempo or 0.0))  # one value per beat

    first_bpm = statistics.median(bpms[:min(8, n)])
    entries = [{"time": round(beats[0], 3), "beat": 0, "bpm": round(float(first_bpm), 2)}]
    cur_bpm = first_bpm
    i = 1
    while i < n:
        if n - i < 8:
            break
        # A change must start with a beat already outside the 4% band (this
        # avoids emitting the mixed median straddling a sharp change) and the
        # next 8 beats must sustain the new tempo.
        if cur_bpm > 0 and abs(bpms[i] - cur_bpm) / cur_bpm > 0.04:
            new_bpm = statistics.median(bpms[i:i + 8])
            if abs(new_bpm - cur_bpm) / cur_bpm > 0.04:
                entries.append({"time": round(beats[i], 3), "beat": i, "bpm": round(float(new_bpm), 2)})
                cur_bpm = new_bpm
                i = max(i + 1, i + 8)
                continue
        i += 1
    return entries


def _map_downbeats_to_beat_indices(beats: list[float], downbeats: list[float]) -> list[int]:
    if not beats or not downbeats:
        return []
    med = statistics.median([beats[i + 1] - beats[i] for i in range(len(beats) - 1)]) if len(beats) > 1 else 0.5
    tol = max(0.06, 0.35 * med)
    idxs: list[int] = []
    for d in downbeats:
        j = min(range(len(beats)), key=lambda k: abs(beats[k] - d))
        if abs(beats[j] - d) <= tol and (not idxs or j > idxs[-1]):
            idxs.append(j)
    return idxs


def _meter_label(beats_per_bar: int, bpm: float | None) -> tuple[int, int]:
    """Fast 6-beat bars are compound 6/8; everything else is x/4."""
    if beats_per_bar == 6 and (bpm or 0) >= 150:
        return 6, 8
    return beat_per_bar_safe(beats_per_bar), 4


def beat_per_bar_safe(bpb: int) -> int:
    return int(max(2, min(12, int(round(bpb)))))


def _estimate_time_signature(beats: list[float], downbeats: list[float], tempo: float | None) -> tuple[dict, list[dict]]:
    """Estimate beats per bar from Beat This downbeat spacing in beat indices."""
    bpb = 4
    idxs = _map_downbeats_to_beat_indices(beats, downbeats)
    diffs: list[int] = []
    if len(idxs) >= 2:
        diffs = [b - a for a, b in zip(idxs, idxs[1:]) if 2 <= (b - a) <= 12]
    if diffs:
        counts = Counter(diffs)
        top = max(counts.values())
        modes = [k for k, v in counts.items() if v == top]
        if len(modes) == 1:
            bpb = modes[0]
        else:
            med = statistics.median(diffs)
            bpb = min(modes, key=lambda k: abs(k - med))
    bpb = beat_per_bar_safe(bpb)
    num, den = _meter_label(bpb, tempo)
    ts = {"numerator": num, "denominator": den, "beats_per_bar": bpb}

    # Optional sustained meter shifts. Single-bar outliers are absorbed into
    # the preceding run; only runs of >= 2 consecutive bars with a different
    # spacing produce an entry.
    runs: list[dict] = []
    for a, b in zip(idxs, idxs[1:]):
        d = b - a
        if not (2 <= d <= 12):
            continue
        if runs and runs[-1]["bpb"] == d and runs[-1]["end_beat"] == a:
            runs[-1]["end_beat"] = b
            runs[-1]["bars"] += 1
        else:
            runs.append({"start_beat": a, "end_beat": b, "bpb": d, "bars": 1})
    # Fold one-bar runs into a neighbour.
    changed = True
    while changed and len(runs) > 1:
        changed = False
        for i, r in enumerate(runs):
            if r["bars"] >= 2:
                continue
            if i > 0:
                runs[i - 1]["end_beat"] = r["end_beat"]
                runs[i - 1]["bars"] += r["bars"]
            elif i + 1 < len(runs):
                runs[i + 1]["start_beat"] = r["start_beat"]
                runs[i + 1]["bars"] += r["bars"]
            runs.pop(i)
            changed = True
            break
    n0, d0 = _meter_label(bpb, tempo)
    ts_changes = [{"time": 0.0, "beat": 0, "numerator": n0, "denominator": d0, "beats_per_bar": bpb}]
    if len(runs) >= 2 and beats:
        prev_bpb = bpb
        for r in runs:
            rb = beat_per_bar_safe(r["bpb"])
            if rb == prev_bpb:
                continue
            bi = max(0, min(len(beats) - 1, r["start_beat"]))
            rn, rd = _meter_label(rb, tempo)
            ts_changes.append({"time": round(beats[bi], 3), "beat": bi, "numerator": rn, "denominator": rd, "beats_per_bar": rb})
            prev_bpb = rb
    return ts, ts_changes


def stage_beats(audio: str, out: str) -> None:
    """Beat This! beat/downbeat tracking -> JSON (incl. tempo/pulse changes)."""
    import torch  # noqa: E402  (heavy import, fresh process)

    limit_threads()
    device = pick_device()
    from beat_this.inference import File2Beats, aggregate_prediction, split_piece  # noqa: E402
    from beat_this.preprocessing import load_audio  # noqa: E402

    # Explicitly select the published Beat This! "final0" checkpoint; the
    # fallback public call below runs the same model object.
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
        # beat_this's internals moved: fall back to its public call on the same
        # final0 File2Beats object.
        beats, downbeats = f2b(audio)
    progress(95)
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

    tempo_changes = _estimate_tempo_changes(beats, tempo)
    time_signature, ts_changes = _estimate_time_signature(beats, downbeats, tempo)
    progress(98)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(
            {
                "beats": beats,
                "downbeats": downbeats,
                "tempo_bpm": tempo,
                "tempo_changes": tempo_changes,
                "time_signature": time_signature,
                "time_signature_changes": ts_changes,
            },
            f,
        )


# ---------------------------------------------------------------------------
# Notes: Basic Pitch when importable, built-in CQT transcriber otherwise
# ---------------------------------------------------------------------------


def _looks_like_bp_note(x) -> bool:
    if hasattr(x, "pitch_midi") or hasattr(x, "start_time") or (hasattr(x, "pitch") and hasattr(x, "start")):
        return True
    if isinstance(x, dict) and any(k in x for k in ("pitch_midi", "pitch", "start_time", "start")):
        return True
    if isinstance(x, (tuple, list)) and len(x) >= 3 and all(isinstance(v, numbers.Real) for v in x[:4]):
        return True
    return False


def _extract_bp_events(result) -> list:
    """Pull the note-event list out of whatever basic_pitch.inference.predict
    returns (older/newer versions differ in tuple order and namedtuple shape)."""
    if isinstance(result, dict):
        for key in ("note_events", "notes"):
            val = result.get(key)
            if isinstance(val, (list, tuple)) and (not val or _looks_like_bp_note(val[0])):
                return list(val)
        # Some dicts wrap the (note_events, midi, model_output) tuple.
        for val in result.values():
            if isinstance(val, (list, tuple)) and val and _looks_like_bp_note(val[0]):
                return list(val)
        return []
    if isinstance(result, (list, tuple)) and result:
        candidates = []
        for item in result:
            if isinstance(item, (list, tuple)) and item and _looks_like_bp_note(item[0]):
                candidates.append(item)
        if candidates:
            # note events are normally the longest/first such list
            return list(max(candidates, key=len))
        if _looks_like_bp_note(result[0]):
            return list(result)
    return []


def _bp_note_to_dict(ev) -> dict | None:
    pitch = start = end = amp = None
    if hasattr(ev, "pitch_midi") or hasattr(ev, "start_time"):
        pitch = getattr(ev, "pitch_midi", getattr(ev, "pitch", None))
        start = getattr(ev, "start_time", getattr(ev, "start", None))
        end = getattr(ev, "end_time", getattr(ev, "end", None))
        amp = getattr(ev, "amplitude", getattr(ev, "amp", 1.0))
    elif isinstance(ev, dict):
        pitch = ev.get("pitch_midi", ev.get("pitch"))
        start = ev.get("start_time", ev.get("start"))
        end = ev.get("end_time", ev.get("end"))
        amp = ev.get("amplitude", ev.get("amp", 1.0))
    elif isinstance(ev, (tuple, list)) and len(ev) >= 4:
        vals = list(ev[:4])
        # basic_pitch's note events are (start_time, end_time, pitch_midi,
        # amplitude[, pitch_bend]); also accept a (pitch_midi, start, end,
        # amplitude) tuple when the first ordering does not fit.
        try:
            a, b, c, d = (float(v) for v in vals)
        except (TypeError, ValueError):
            return None
        if b > a >= 0 and 0 <= c <= 127 and abs(c - round(c)) < 1e-3:
            start, end, pitch, amp = a, b, c, d
        elif c > b >= 0 and 0 <= a <= 127 and abs(a - round(a)) < 1e-3:
            pitch, start, end, amp = a, b, c, d
        else:
            return None
    if pitch is None or start is None or end is None:
        return None
    try:
        pitch = int(round(float(pitch)))
        start = float(start)
        end = float(end)
        amp = float(1.0 if amp is None else amp)
    except (TypeError, ValueError):
        return None
    if end <= start:
        return None
    return {"pitch": pitch, "start": round(start, 3), "end": round(end, 3), "amp": round(amp, 3)}


def _basic_pitch_notes(audio: str) -> list[dict]:
    from basic_pitch.inference import predict  # noqa: E402

    try:
        result = predict(audio)
    except TypeError:
        result = predict(audio_path=audio)
    notes = []
    for ev in _extract_bp_events(result):
        d = _bp_note_to_dict(ev)
        if d:
            notes.append(d)
    return notes


def _builtin_cqt_notes(audio: str) -> list[dict]:
    """Polyphonic fallback transcription: CQT (C2..C7, 12 bins/octave, hop
    512) -> log compression -> per-frame local-max peak picking with harmonic
    suppression -> frame linking into notes. Fast enough for full songs on CPU
    and precise enough for chord verification."""
    import librosa  # noqa: E402
    import numpy as np  # noqa: E402

    sr_target = 22050
    hop = 512
    progress(10)
    y, sr = librosa.load(audio, sr=sr_target, mono=True)
    if y.size == 0:
        return []
    # Light global level normalisation so thresholds survive quiet masters.
    peak = float(np.max(np.abs(y)))
    if peak > 1e-6:
        y = y / peak
    n_bins = 61  # C2 (MIDI 36) .. C7 inclusive
    progress(20)
    cqt = np.abs(
        librosa.cqt(
            y,
            sr=sr,
            hop_length=hop,
            fmin=librosa.note_to_hz("C2"),
            n_bins=n_bins,
            bins_per_octave=12,
        )
    )
    progress(62)
    if cqt.size == 0:
        return []
    ref = float(np.percentile(cqt, 99.5))
    if ref <= 1e-9:
        return []
    # Log compression to [0, 1-ish]; then local peak picking along frequency.
    S = np.log1p(9.0 * cqt / ref) / math.log(10.0)
    left = np.zeros_like(S)
    left[1:] = S[:-1]
    right = np.zeros_like(S)
    right[:-1] = S[1:]
    frame_max = S.max(axis=0, keepdims=True)
    thresh = np.maximum(0.18 * frame_max, 0.07)
    peaks = (S > left) & (S >= right) & (S >= thresh)

    # Harmonic suppression: drop a peak that is much weaker than a lower
    # harmonic source an octave / twelfth / two octaves below it.
    lower = np.zeros_like(S)
    for off in (12, 19, 24):
        if off < n_bins:
            lower[off:] = np.maximum(lower[off:], S[:-off])
    peaks &= ~(S < 0.55 * lower)

    # Link per-pitch peaks across frames (allow a tiny gap so flicker merges).
    frame_dur = hop / float(sr)
    gap_frames = max(1, int(round(0.06 / frame_dur)))
    min_frames = max(2, int(round(0.07 / frame_dur)))
    active: dict[int, list] = {}  # pitch bin -> [start_frame, last_frame, amp_sum, count]
    raw: list[tuple[int, int, int, float]] = []
    n_frames = S.shape[1]
    for t in range(n_frames):
        idxs = np.flatnonzero(peaks[:, t])
        if idxs.size > 8:
            idxs = idxs[np.argsort(S[idxs, t])[-8:]]
        current = {int(b): float(S[b, t]) for b in idxs}
        for pitch in list(active.keys()):
            a = active[pitch]
            if pitch in current:
                a[1] = t
                a[2] += current[pitch]
                a[3] += 1
            elif t - a[1] > gap_frames:
                active.pop(pitch)
                if a[1] - a[0] + 1 >= min_frames:
                    raw.append((pitch, a[0], a[1], a[2] / max(1, a[3])))
        for pitch, amp in current.items():
            if pitch not in active:
                active[pitch] = [t, t, amp, 1]
    for pitch, a in active.items():
        if a[1] - a[0] + 1 >= min_frames:
            raw.append((pitch, a[0], a[1], a[2] / max(1, a[3])))
    progress(85)
    if not raw:
        return []
    amps = np.array([r[3] for r in raw], dtype=float)
    amax = float(np.percentile(amps, 98)) or float(amps.max()) or 1.0
    notes = []
    for pitch, f0, f1, amp in raw:
        start = f0 * frame_dur
        end = (f1 + 1) * frame_dur
        if end - start < 0.07:
            continue
        notes.append(
            {
                "pitch": 36 + int(pitch),
                "start": round(float(start), 3),
                "end": round(float(end), 3),
                "amp": round(float(min(1.0, max(0.0, amp / amax))), 3),
            }
        )
    notes.sort(key=lambda n: (n["start"], n["pitch"]))
    return notes


def stage_notes(audio: str, out: str) -> None:
    """Note transcription -> JSON list of {pitch, start, end, amp}.

    Tries Basic Pitch when it is installed; otherwise (or on any failure) uses
    the built-in CQT transcriber so the step always produces a result. The
    engine actually used is mirrored to notes_meta.json for analyze.py."""
    audio_path = str(Path(audio).resolve())
    engine = "builtin-cqt"
    notes: list[dict] = []
    progress(5)
    have_bp = importlib.util.find_spec("basic_pitch") is not None
    if have_bp:
        try:
            progress(10)
            notes = _basic_pitch_notes(audio_path)
            engine = "basic-pitch"
            progress(92)
        except Exception as exc:  # noqa: BLE001 - fall back to the built-in engine
            print(f"warning: basic-pitch failed ({type(exc).__name__}: {exc}); using built-in CQT fallback", flush=True)
    else:
        print("basic_pitch not installed; using built-in CQT note transcriber", flush=True)
    if engine != "basic-pitch":
        try:
            notes = _builtin_cqt_notes(audio_path)
            engine = "builtin-cqt"
            progress(95)
        except Exception as exc:  # noqa: BLE001 - never fail the notes step outright
            print(f"warning: built-in CQT transcriber failed ({type(exc).__name__}: {exc}); writing empty notes", flush=True)
            notes = []
            engine = "builtin-cqt"
    notes.sort(key=lambda n: (n["start"], n["pitch"]))
    print(f"notes engine: {engine}, notes: {len(notes)}", flush=True)
    progress(98)
    out_path = Path(out)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(notes, f)
    with open(out_path.with_name("notes_meta.json"), "w", encoding="utf-8") as f:
        json.dump({"engine": engine}, f)


# ---------------------------------------------------------------------------
# Key: S-KEY ChromaNet (vendored inference package) + KS fallback
# ---------------------------------------------------------------------------

_SKEY_ENGINE = "S-KEY ChromaNet"


def _skey_class_table() -> dict[int, tuple[str, str]]:
    """S-KEY's 24 class names ("Bb Major", "F# minor", ...) -> (key, mode)."""
    from skey_infer.key_detection import key_map  # noqa: E402

    table: dict[int, tuple[str, str]] = {}
    for idx, name in key_map.items():
        parts = str(name).strip().split()
        if len(parts) >= 2:
            root, mode_word = parts[0], parts[1].lower()
            mode = "minor" if mode_word.startswith("min") else "major"
            table[int(idx)] = (root, mode)
        else:
            table[int(idx)] = ("C", "major")
    return table


def _load_skey_waveform(audio_path: str, sr: int, device):
    """Mono float waveform (1, T) on device, matching skey_infer.load_audio."""
    import torch  # noqa: E402

    try:
        from skey_infer.key_detection import load_audio  # noqa: E402

        return load_audio(audio_path, sr).to(device)
    except Exception:  # noqa: BLE001 - soundfile may lack a codec; librosa has fallbacks
        import librosa  # noqa: E402

        y, _ = librosa.load(audio_path, sr=sr, mono=True)
        return torch.from_numpy(y.astype("float32"))[None, :].to(device)


def _skey_detect(audio_path: str) -> dict:
    """Run S-KEY ChromaNet once for the global key and over sliding windows
    for key changes. The VQT front-end is computed once for the whole track
    and windows slice its frame axis, which keeps a 4-minute song fast."""
    import logging  # noqa: E402

    import numpy as np  # noqa: E402
    import torch  # noqa: E402

    limit_threads()
    device = pick_device()
    from skey_infer.key_detection import KeySession  # noqa: E402

    logging.getLogger().setLevel(logging.WARNING)  # skey_infer calls basicConfig(INFO)
    session = KeySession(device=device).load()
    sr = int(session.sr)
    hop = int(session._hcqt.hop_length)
    classes = _skey_class_table()

    wav = _load_skey_waveform(audio_path, sr, session.device)
    n_samples = int(wav.shape[-1])
    duration = n_samples / float(sr)
    # Pad very short clips past the model's temporal downsampling minimum.
    min_samples = int(math.ceil(3.5 * sr))
    wav_in = wav
    if n_samples < min_samples:
        wav_in = torch.nn.functional.pad(wav, (0, min_samples - n_samples))

    progress(15)
    with torch.no_grad():
        vqt = session._hcqt(wav_in.unsqueeze(0))  # (1, 1, 99, frames)
    progress(45)
    total_frames = int(vqt.shape[-1])

    def probs_from_frames(a: int, b: int) -> np.ndarray:
        min_frames = 140  # ChromaNet's ConvNeXt/TimeDownsampling stack needs ~130
        a = max(0, min(total_frames - 1, int(a)))
        b = max(a + 1, min(total_frames, int(b)))
        if b - a < min_frames:
            a = max(0, a - (min_frames - (b - a)) // 2)
            b = min(total_frames, a + min_frames)
            a = max(0, b - min_frames)
        sl = vqt[:, :, :, a:b]
        if sl.shape[-1] < min_frames:
            pad = min_frames - sl.shape[-1]
            sl = torch.nn.functional.pad(sl, (0, pad))
        with torch.no_grad():
            crop = session._crop_fn(sl, torch.zeros(1, device=session.device))
            p = session._chromanet(crop)
        return p[0].detach().cpu().numpy().astype(float)

    def sec_to_frame(sec: float) -> int:
        return int(round(sec * sr / hop))

    # Sliding windows (16 s window, 4 s hop); tail uses a full window ending at
    # the end of the track.
    win = 16.0
    hop_s = 4.0
    if duration <= win:
        starts = [0.0]
    else:
        starts = []
        t = 0.0
        while t + win <= duration + 1e-6:
            starts.append(t)
            t += hop_s
        last = max(0.0, duration - win)
        if not starts or last > starts[-1] + 0.5:
            starts.append(last)

    win_probs: list[dict] = []
    for i, st in enumerate(starts):
        en = min(duration, st + win) if duration > win else duration
        a = sec_to_frame(st)
        b = total_frames if duration <= win else sec_to_frame(min(duration, st + win)) + 1
        try:
            p = probs_from_frames(a, b)
        except Exception as exc:  # noqa: BLE001 - one bad window shouldn't kill detection
            print(f"warning: S-KEY window at {st:.1f}s failed ({exc})", flush=True)
            continue
        win_probs.append({"start": st, "end": en, "probs": p})
        progress(45 + 35 * (i + 1) / max(1, len(starts)))
    if not win_probs:
        raise RuntimeError("S-KEY produced no window predictions")

    # Global key: whole-track ChromaNet for short tracks, else robust mean of
    # the window probability distributions.
    if duration <= 45.0:
        try:
            gp = probs_from_frames(0, total_frames)
        except Exception:  # noqa: BLE001
            gp = np.mean([w["probs"] for w in win_probs], axis=0)
    else:
        gp = np.mean([w["probs"] for w in win_probs], axis=0)
    gp = np.asarray(gp, dtype=float)
    gp = gp / (gp.sum() or 1.0)
    g_idx = int(np.argmax(gp))
    g_key, g_mode = classes.get(g_idx, ("C", "major"))
    g_conf = float(gp[g_idx])

    # Smooth window predictions with a small weighted probability average over
    # neighbouring windows to suppress single-window flicker.
    smooth: list[dict] = []
    for i, w in enumerate(win_probs):
        acc = np.zeros(24)
        wsum = 0.0
        for j, wt in ((i - 1, 0.25), (i, 0.5), (i + 1, 0.25)):
            if 0 <= j < len(win_probs):
                acc += win_probs[j]["probs"] * wt
                wsum += wt
        sp = acc / (wsum or 1.0)
        sp = sp / (sp.sum() or 1.0)
        idx = int(np.argmax(sp))
        key, mode = classes.get(idx, ("C", "major"))
        conf = float(sp[idx])
        order = np.sort(sp)
        margin = conf - float(order[-2]) if len(order) > 1 else conf
        smooth.append({"key": key, "mode": mode, "conf": conf, "margin": margin})

    # Window centres define contiguous regions covering [0, duration].
    centers = [(w["start"] + w["end"]) / 2.0 for w in win_probs]
    bounds = [0.0]
    for i in range(len(centers) - 1):
        bounds.append((centers[i] + centers[i + 1]) / 2.0)
    bounds.append(duration)

    runs: list[dict] = []
    for i, s in enumerate(smooth):
        st, en = bounds[i], bounds[i + 1]
        if en <= st + 1e-6:
            continue
        if runs and runs[-1]["key"] == s["key"] and runs[-1]["mode"] == s["mode"]:
            runs[-1]["end"] = en
            runs[-1]["confs"].append(s["conf"])
            runs[-1]["margins"].append(s["margin"])
        else:
            runs.append(
                {
                    "start": st,
                    "end": en,
                    "key": s["key"],
                    "mode": s["mode"],
                    "confs": [s["conf"]],
                    "margins": [s["margin"]],
                }
            )

    def merge_run(idx: int) -> None:
        r = runs[idx]
        cands = []
        if idx > 0:
            cands.append((idx - 1, runs[idx - 1]))
        if idx + 1 < len(runs):
            cands.append((idx + 1, runs[idx + 1]))
        if not cands:
            return
        # Prefer the longer neighbour, then the one matching the global key.
        _, nb = max(
            cands,
            key=lambda c: (c[1]["end"] - c[1]["start"], c[1]["key"] == g_key and c[1]["mode"] == g_mode),
        )
        nb["start"] = min(nb["start"], r["start"])
        nb["end"] = max(nb["end"], r["end"])
        nb["confs"].extend(r["confs"])
        nb["margins"].extend(r["margins"])
        runs.pop(idx)
        # Collapse newly adjacent identical keys.
        merged: list[dict] = []
        for x in runs:
            if merged and merged[-1]["key"] == x["key"] and merged[-1]["mode"] == x["mode"]:
                merged[-1]["end"] = x["end"]
                merged[-1]["confs"].extend(x["confs"])
                merged[-1]["margins"].extend(x["margins"])
            else:
                merged.append(x)
        runs[:] = merged

    # Merge runs shorter than ~12 s into a neighbour.
    changed = True
    while changed and len(runs) > 1:
        changed = False
        for idx, r in enumerate(runs):
            if r["end"] - r["start"] < 12.0:
                merge_run(idx)
                changed = True
                break
    # Only accept a different (from global) key when the run is confident and
    # repeated across windows (duration >= 12 s already implies ~3 windows).
    changed = True
    while changed and len(runs) > 1:
        changed = False
        for idx, r in enumerate(runs):
            avg_conf = sum(r["confs"]) / max(1, len(r["confs"]))
            avg_margin = sum(r["margins"]) / max(1, len(r["margins"]))
            if (r["key"], r["mode"]) != (g_key, g_mode) and (avg_conf < 0.35 or avg_margin < 0.03):
                merge_run(idx)
                changed = True
                break

    if len(runs) <= 1:
        changes = [
            {
                "start": 0.0,
                "end": round(float(duration), 3),
                "key": g_key,
                "mode": g_mode,
                "confidence": round(float(max(0.0, min(1.0, g_conf))), 4),
            }
        ]
    else:
        changes = []
        for r in runs:
            conf = sum(r["confs"]) / max(1, len(r["confs"]))
            changes.append(
                {
                    "start": round(float(r["start"]), 3),
                    "end": round(float(r["end"]), 3),
                    "key": r["key"],
                    "mode": r["mode"],
                    "confidence": round(float(max(0.0, min(1.0, conf))), 4),
                }
            )
        changes[0]["start"] = 0.0
        changes[-1]["end"] = round(float(duration), 3)
        for i in range(1, len(changes)):
            changes[i]["start"] = changes[i - 1]["end"]

    progress(95)
    return {
        "key": g_key,
        "mode": g_mode,
        "confidence": round(float(max(0.0, min(1.0, g_conf))), 4),
        "engine": _SKEY_ENGINE,
        "changes": changes,
    }


# Krumhansl-Schmuckler key profiles (A=0 .. G#=11) used as a fallback.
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


def _ks_key_fallback(audio: str) -> dict:
    import librosa  # noqa: E402

    y, sr = librosa.load(audio, sr=22050, mono=True)
    duration = len(y) / float(sr) if sr else 0.0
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
    conf = round(float(max(0.0, min(1.0, best[0]))), 4)
    seg = {"start": 0.0, "end": round(float(duration), 3), "key": best[1], "mode": best[2], "confidence": conf}
    return {
        "key": best[1],
        "mode": best[2],
        "confidence": conf,
        "engine": "Krumhansl-Schmuckler",
        "changes": [seg],
    }


def stage_key(audio: str, out: str) -> None:
    """Key + mode + key changes: S-KEY ChromaNet, fallback KS profiles."""
    result: dict | None = None
    try:
        result = _skey_detect(str(Path(audio).resolve()))
    except Exception as exc:  # noqa: BLE001 - required step must still produce a key
        print(f"warning: S-KEY key detection failed ({type(exc).__name__}: {exc}); falling back to Krumhansl-Schmuckler", flush=True)
    if result is None:
        result = _ks_key_fallback(str(Path(audio).resolve()))
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f)


# ---------------------------------------------------------------------------
# Chords: lv-chordia + cleanup (Harte labels)
# ---------------------------------------------------------------------------

# lv-chordia JAMS quality -> the Harte quality the app understands
# (harteToApp in src/analysis.ts). Common aliases are normalised too so the
# converter tolerates model/version differences.
_JAMS_TO_HARTE = {
    "maj": "",
    "major": "",
    "M": "",
    "1": "",
    "min": "min",
    "m": "min",
    "minor": "min",
    "-": "min",
    "min7": "min7",
    "m7": "min7",
    "-7": "min7",
    "maj7": "maj7",
    "M7": "maj7",
    "maj9": "maj9",
    "M9": "maj9",
    "min9": "min9",
    "m9": "min9",
    "min6": "min6",
    "m6": "min6",
    "maj6": "6",
    "M6": "6",
    "6": "6",
    "dom7": "7",
    "7": "7",
    "hdim7": "m7b5",
    "min7b5": "m7b5",
    "m7b5": "m7b5",
    "ø": "m7b5",
    "ø7": "m7b5",
    "°": "dim",
    "dim": "dim",
    "dim7": "dim7",
    "°7": "dim7",
    "sus": "sus4",
    "sus4": "sus4",
    "sus2": "sus2",
    "sus4(b7)": "7sus4",
    "7sus4": "7sus4",
    "aug": "aug",
    "+": "aug",
    "5": "5",
    "9": "9",
    "add9": "add9",
}

_ROOT_RE = re.compile(r"^[A-G][#b]?$")


def _jams_to_harte(label: str) -> str:
    """lv-chordia JAMS label ("C:maj", "A:min7", "C:hdim7", "C:maj/3", "N")
    -> the root[:quality][/bass] Harte style the pipeline emits. Unknown /
    malformed labels degrade to "N" rather than leaving invalid chords."""
    if label is None:
        return "N"
    s = str(label).strip()
    if not s or s.lower() in ("n", "nc", "n.c.", "no chord", "no-chord", "nochord", "x", "-", "none", "silence"):
        return "N"
    s = s.replace(" ", "")
    main, slash, bass = s.partition("/")
    root, sep, quality = main.partition(":")
    root = root.strip()
    quality = quality.strip()
    bass = bass.strip()
    if not _ROOT_RE.match(root):
        return "N"
    # Normalise quality aliases, keeping unknown ones as-is when sane.
    quality = _JAMS_TO_HARTE.get(quality, _JAMS_TO_HARTE.get(quality.lower(), quality))
    out = root + (":" + quality if quality else "")
    if slash and bass:
        out += "/" + bass
    return out


def _merge_identical(segs: list[dict], tol: float = 0.05) -> list[dict]:
    out: list[dict] = []
    for s in segs:
        if out and out[-1]["chord"] == s["chord"] and abs(out[-1]["end"] - s["start"]) <= tol:
            out[-1]["end"] = max(out[-1]["end"], s["end"])
            if s.get("amended"):
                out[-1]["amended"] = True
                if not out[-1].get("original") and s.get("original"):
                    out[-1]["original"] = s["original"]
            if out[-1].get("confidence") is None and s.get("confidence") is not None:
                out[-1]["confidence"] = s["confidence"]
        else:
            out.append(s)
    return out


def _absorb_segment(segs: list[dict], idx: int, prefer_duration: bool = True) -> None:
    """Remove segs[idx], extending its better neighbour over the gap."""
    seg = segs[idx]
    cands = []
    if idx > 0:
        cands.append((idx - 1, segs[idx - 1]))
    if idx + 1 < len(segs):
        cands.append((idx + 1, segs[idx + 1]))
    if not cands:
        return
    if prefer_duration:
        # Prefer a non-N neighbour, then the longer one.
        nb_idx, nb = max(cands, key=lambda c: (c[1]["chord"] != "N", c[1]["end"] - c[1]["start"]))
    else:
        nb_idx, nb = max(cands, key=lambda c: (c[1]["end"] - c[1]["start"], c[1]["chord"] != "N"))
    if nb_idx < idx:
        nb["end"] = max(nb["end"], seg["end"])
    else:
        nb["start"] = min(nb["start"], seg["start"])
    segs.pop(idx)


def _clean_chords(
    segments: list[dict],
    min_dur: float = 0.3,
    nc_absorb: float = 0.6,
) -> list[dict]:
    """Convert labels, sort, make contiguous, merge equal neighbours and
    absorb micro-segments (< min_dur) and short N stretches (< nc_absorb)
    into a better neighbour."""
    if not segments:
        return []
    segs: list[dict] = []
    for raw in segments:
        try:
            st = float(raw.get("start", 0.0))
            en = float(raw.get("end", 0.0))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(st) or not math.isfinite(en) or en <= st + 1e-6:
            continue
        item = dict(raw)
        item["start"] = max(0.0, st)
        item["end"] = en
        item["chord"] = _jams_to_harte(raw.get("chord", "N"))
        segs.append(item)
    if not segs:
        return []
    segs.sort(key=lambda s: (s["start"], s["end"]))
    # Resolve overlaps by trimming later segments; close gaps by extending the
    # previous segment so the timeline stays contiguous.
    fixed: list[dict] = []
    for s in segs:
        if fixed and s["start"] < fixed[-1]["end"] - 1e-6:
            s["start"] = fixed[-1]["end"]
            if s["end"] <= s["start"] + 1e-6:
                continue
        fixed.append(s)
    segs = fixed
    if not segs:
        return []
    segs[0]["start"] = 0.0
    for i in range(1, len(segs)):
        if segs[i]["start"] > segs[i - 1]["end"]:
            segs[i - 1]["end"] = segs[i]["start"]
        else:
            segs[i]["start"] = segs[i - 1]["end"]

    changed = True
    while changed and len(segs) > 1:
        changed = False
        segs = _merge_identical(segs)
        for i, s in enumerate(segs):
            dur = s["end"] - s["start"]
            is_nc = s["chord"] == "N"
            if dur < min_dur or (is_nc and dur < nc_absorb and len(segs) > 1):
                _absorb_segment(segs, i, prefer_duration=True)
                segs = _merge_identical(segs)
                changed = True
                break
    segs = _merge_identical(segs)
    return segs


def _finalize_chords(segs: list[dict], duration: float | None = None) -> list[dict]:
    """Clamp to [0, duration], enforce contiguity and round coordinates."""
    if not segs:
        return []
    segs = sorted(segs, key=lambda s: s["start"])
    if duration is not None and duration > segs[-1]["end"]:
        segs[-1]["end"] = duration
    final: list[dict] = []
    for i, s in enumerate(segs):
        st = 0.0 if i == 0 else final[-1]["end"]
        en = round(float(s["end"]), 3)
        if i == len(segs) - 1 and duration is not None:
            en = round(float(max(duration, s["end"])), 3)
        if en <= st:
            continue
        item = {"start": round(st, 3), "end": en, "chord": s["chord"]}
        if s.get("confidence") is not None:
            item["confidence"] = round(float(s["confidence"]), 3)
        if s.get("amended"):
            item["amended"] = True
        if s.get("original"):
            item["original"] = s["original"]
        final.append(item)
    if final:
        final[-1]["end"] = round(float(final[-1]["end"]), 3)
    return final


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
    progress(96)
    raw = []
    for r in chordlab:
        try:
            raw.append({"start": float(r[0]), "end": float(r[1]), "chord": _jams_to_harte(r[2])})
        except (TypeError, ValueError, IndexError):
            continue
    duration = max((s["end"] for s in raw), default=0.0)
    cleaned = _finalize_chords(_clean_chords(raw, min_dur=0.3, nc_absorb=0.6), duration=duration)
    progress(98)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(cleaned, f)


# ---------------------------------------------------------------------------
# Chord/note reconciliation (cross-check chords against transcribed notes)
# ---------------------------------------------------------------------------

_PC = {
    "C": 0, "B#": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "Fb": 4,
    "E#": 5, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9,
    "A#": 10, "Bb": 10, "B": 11, "Cb": 11,
}
# Canonical quality -> semitone intervals from the root.
_CHORD_TEMPLATES = {
    "maj": (0, 4, 7),
    "min": (0, 3, 7),
    "7": (0, 4, 7, 10),
    "maj7": (0, 4, 7, 11),
    "min7": (0, 3, 7, 10),
    "dim": (0, 3, 6),
    "m7b5": (0, 3, 6, 10),
    "dim7": (0, 3, 6, 9),
    "sus2": (0, 2, 7),
    "sus4": (0, 5, 7),
    "6": (0, 4, 7, 9),
    "min6": (0, 3, 7, 9),
    "aug": (0, 4, 8),
    "5": (0, 7),
    "9": (0, 4, 7, 10, 2),
    "min9": (0, 3, 7, 10, 2),
    "maj9": (0, 4, 7, 11,2),
    "add9": (0, 4, 7, 2),
    "7sus4": (0, 5, 7, 10),
}
_QUALITY_CANON = {
    "": "maj", "maj": "maj", "major": "maj", "M": "maj",
    "min": "min", "m": "min", "minor": "min", "-": "min",
    "7": "7", "dom7": "7",
    "maj7": "maj7", "M7": "maj7",
    "min7": "min7", "m7": "min7", "-7": "min7",
    "dim": "dim", "°": "dim",
    "m7b5": "m7b5", "min7b5": "m7b5", "hdim7": "m7b5", "ø": "m7b5", "ø7": "m7b5",
    "dim7": "dim7", "°7": "dim7",
    "sus2": "sus2", "sus4": "sus4", "sus": "sus4",
    "6": "6", "maj6": "6", "M6": "6",
    "min6": "min6", "m6": "min6",
    "aug": "aug", "+": "aug",
    "5": "5",
    "9": "9", "dom9": "9",
    "min9": "min9", "m9": "min9",
    "maj9": "maj9", "M9": "maj9",
    "add9": "add9",
    "7sus4": "7sus4", "sus4(b7)": "7sus4",
}
# (canonical template key, Harte quality label) for every candidate chord.
_CANDIDATE_QUALITIES = [
    ("maj", ""), ("min", "min"), ("7", "7"), ("maj7", "maj7"), ("min7", "min7"),
    ("dim", "dim"), ("m7b5", "m7b5"), ("dim7", "dim7"), ("sus2", "sus2"), ("sus4", "sus4"),
    ("6", "6"), ("min6", "min6"), ("aug", "aug"), ("5", "5"), ("9", "9"),
    ("min9", "min9"), ("maj9", "maj9"), ("add9", "add9"), ("7sus4", "7sus4"),
]

# Reconcile thresholds (tuned to be conservative: only clear improvements win).
_REC_MIN_EVIDENCE = 0.35   # mean overlapping notes per second
_REC_MIN_DENSITY = 0.04    # amp-weighted note mass per second
_REC_MIN_CAND = 0.50       # best candidate cosine score
_REC_AMEND_MARGIN = 0.14   # required gain over the detected chord score
_REC_NC_CAND = 0.55        # best candidate score to replace N
_REC_SPURIOUS_DUR = 0.6    # segments shorter than this with no notes are removed


def _parse_chord(label: str) -> dict | None:
    """Parse root[:quality][/bass] (plus simple root+suffix forms)."""
    s = str(label or "").strip()
    if not s or s == "N" or s.lower() in ("n", "nc", "n.c.", "no chord", "x"):
        return None
    main, slash, bass = s.partition("/")
    if ":" in main:
        root, quality = main.split(":", 1)
    else:
        m = re.match(r"^([A-G][#b]?)(.*)$", main)
        if not m:
            return None
        root, quality = m.group(1), m.group(2)
    root = root.strip()
    quality = quality.strip()
    if root not in _PC:
        return None
    canon = _QUALITY_CANON.get(quality, _QUALITY_CANON.get(quality.lower()))
    if canon is None:
        ql = quality.lower()
        canon = "min" if (ql.startswith("min") or (ql.startswith("m") and not ql.startswith("maj"))) else "maj"
    bass = bass.strip()
    bass_pc = _PC.get(bass) if bass else None
    return {
        "root": root,
        "root_pc": _PC[root],
        "quality": canon,
        "bass": bass or None,
        "bass_pc": bass_pc,
    }


def _chord_pcs(root_pc: int, quality: str) -> list[int]:
    intervals = _CHORD_TEMPLATES.get(quality, _CHORD_TEMPLATES["maj"])
    return [(root_pc + iv) % 12 for iv in intervals]


def _template_score(chroma_norm, template_pcs: list[int]) -> float:
    """Cosine similarity between unit-norm chroma and the binary chord template."""
    import numpy as np  # noqa: E402

    t = np.zeros(12)
    for pc in template_pcs:
        t[pc] = 1.0
    tn = float(np.linalg.norm(t))
    if tn <= 1e-9:
        return 0.0
    return float(np.dot(chroma_norm, t) / tn)


def _segment_note_chroma(notes: list[dict], start: float, end: float):
    """Overlap-duration x amplitude pitch-class histogram for one segment."""
    import numpy as np  # noqa: E402

    weights = np.zeros(12)
    n_overlap = 0
    total_overlap = 0.0
    for n in notes or []:
        try:
            ns = float(n.get("start", 0.0))
            ne = float(n.get("end", 0.0))
            pitch = int(n.get("pitch", 0))
        except (TypeError, ValueError):
            continue
        ov = min(end, ne) - max(start, ns)
        if ov <= 0:
            continue
        try:
            amp = float(n.get("amp", 1.0))
        except (TypeError, ValueError):
            amp = 1.0
        amp = max(0.0, amp)
        weights[pitch % 12] += ov * amp
        total_overlap += ov
        n_overlap += 1
    dur = max(1e-6, end - start)
    total_weight = float(weights.sum())
    density = total_weight / dur
    evidence = total_overlap / dur
    if total_weight > 1e-9:
        strong = [i for i in range(12) if weights[i] >= 0.12 * float(weights.max())]
    else:
        strong = []
    return weights, evidence, density, n_overlap, strong


def _candidate_label(root_pc: int, qlabel: str, original_parsed: dict | None, chroma_frac) -> str:
    root_name = _NAMES[root_pc]
    if original_parsed and original_parsed.get("root_pc") == root_pc:
        root_name = original_parsed["root"]
    label = root_name + (":" + qlabel if qlabel else "")
    # Preserve a slash bass only when it is a real note name with chroma
    # support in the notes and differs from the new root.
    if original_parsed and original_parsed.get("bass_pc") is not None:
        bpc = original_parsed["bass_pc"]
        if bpc != root_pc and float(chroma_frac[bpc]) >= 0.06:
            label += "/" + original_parsed["bass"]
    return label


def reconcile_chords(chords: list[dict], notes: list[dict], notes_engine: str = "unknown", duration: float | None = None):
    """Cross-reference transcribed notes against detected chord segments.

    - Amends a segment's label when a candidate chord clearly beats the
      detected label's fit to the note chroma.
    - Replaces "N" segments that actually have sustained harmonic notes.
    - Absorbs short segments with no note support.
    - Merges equal neighbours and returns contiguous, rounded segments plus a
      verification summary for analysis.json.
    """
    import numpy as np  # noqa: E402

    if not chords:
        return [], {
            "notes_engine": notes_engine or "unknown",
            "segments": 0,
            "amended": 0,
            "nc_filled": 0,
            "removed": 0,
        }

    # Keep short N segments intact here: a short no-chord stretch may actually
    # be supported by the notes and should be filled rather than swallowed.
    segs = _clean_chords(chords, min_dur=0.3, nc_absorb=0.0)
    if not segs:
        return [], {
            "notes_engine": notes_engine or "unknown",
            "segments": 0,
            "amended": 0,
            "nc_filled": 0,
            "removed": 0,
        }

    max_end = max(
        [float(s.get("end", 0.0)) for s in chords]
        + [float(n.get("end", 0.0)) for n in (notes or [])]
        + [0.0]
    )
    total_duration = float(duration) if duration is not None else max_end

    amended = 0
    nc_filled = 0

    for seg in segs:
        st = float(seg["start"])
        en = float(seg["end"])
        seg_dur = en - st
        if seg_dur <= 0:
            continue
        label = seg["chord"]
        weights, evidence, density, n_overlap, strong = _segment_note_chroma(notes or [], st, en)
        wsum = float(weights.sum())
        if wsum <= 1e-9:
            continue
        chroma_norm = weights / float(np.linalg.norm(weights))
        chroma_frac = weights / wsum

        # Find the best candidate chord across 12 roots x qualities.
        best: tuple[float, int, str, str] | None = None
        for root_pc in range(12):
            for qcanon, qlabel in _CANDIDATE_QUALITIES:
                sc = _template_score(chroma_norm, _chord_pcs(root_pc, qcanon))
                if best is None or sc > best[0] + 1e-9:
                    best = (sc, root_pc, qcanon, qlabel)
        if best is None:
            continue
        best_score, best_root, best_qcanon, best_qlabel = best

        if label == "N":
            # Fill N only where the notes show sustained harmonic content.
            if (
                len(strong) >= 2
                and n_overlap >= 2
                and evidence >= 0.5
                and density >= 0.05
                and best_score >= _REC_NC_CAND
            ):
                new_label = _candidate_label(best_root, best_qlabel, None, chroma_frac)
                seg["original"] = "N"
                seg["chord"] = new_label
                seg["amended"] = True
                seg["confidence"] = round(float(best_score), 3)
                nc_filled += 1
                amended += 1
            continue

        parsed = _parse_chord(label)
        if len(strong) < 2 or n_overlap < 2 or evidence < _REC_MIN_EVIDENCE or density < _REC_MIN_DENSITY:
            continue
        if parsed is not None:
            cur_pcs = _chord_pcs(parsed["root_pc"], parsed["quality"])
            cur_score = _template_score(chroma_norm, cur_pcs)
        else:
            cur_score = 0.0
        if best_score >= _REC_MIN_CAND and best_score - cur_score >= _REC_AMEND_MARGIN:
            new_label = _candidate_label(best_root, best_qlabel, parsed, chroma_frac)
            if new_label != label:
                if not seg.get("amended"):
                    seg["original"] = label
                seg["chord"] = new_label
                seg["amended"] = True
                seg["confidence"] = round(float(best_score), 3)
                amended += 1

    # Remove/absorb short segments that have no note support (transient
    # chord-detector blips), preferring to merge into a longer neighbour.
    removed = 0
    changed = True
    while changed and len(segs) > 1:
        changed = False
        segs = _merge_identical(segs)
        for i, seg in enumerate(segs):
            if seg["end"] - seg["start"] >= _REC_SPURIOUS_DUR:
                continue
            weights, evidence, density, _n, _strong = _segment_note_chroma(notes or [], seg["start"], seg["end"])
            if float(weights.sum()) <= 1e-9 or density < 0.02 or evidence < 0.15:
                _absorb_segment(segs, i, prefer_duration=False)
                removed += 1
                changed = True
                break
    segs = _merge_identical(segs)

    final = _finalize_chords(segs, duration=total_duration)
    verification = {
        "notes_engine": notes_engine or "unknown",
        "segments": len(final),
        "amended": amended,
        "nc_filled": nc_filled,
        "removed": removed,
    }
    return final, verification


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
