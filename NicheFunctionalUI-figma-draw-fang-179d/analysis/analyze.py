"""Practice Room audio analysis pipeline.

Usage:
    python analysis/analyze.py <audio file> [-o output_dir]

Runs, strictly one model at a time on CPU:
    1. Demucs (htdemucs)  -> 4 stems as WAV          -> stems/*.wav
    2. Beat This!         -> beats/downbeats/tempo   -> beats.json
    3. BTC                -> chord segments           -> chords.json
    4. Key estimate       -> key/mode/confidence      -> key.json
    merged into analysis.json

Each step prints its wall time and peak RSS. Any failure aborts with a
clear error — no fallback or fabricated results.
"""
import argparse
import json
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
STEMS_MODEL = "htdemucs"  # 4 stems: drums, bass, other, vocals
STEM_NAMES = ["drums", "bass", "other", "vocals"]


def run_step(name: str, cmd: list[str], cwd: Path) -> tuple[float, float]:
    """Run one step in a fresh process; return (seconds, peak RSS MB)."""
    print(f"\n=== {name} ===\n$ {' '.join(cmd)}", flush=True)
    started = time.time()
    proc = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def pump() -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            print(f"  {line}", end="", flush=True)

    t = threading.Thread(target=pump, daemon=True)
    t.start()
    try:
        import psutil
    except ImportError:
        raise SystemExit("error: psutil is required — run `pip install -r analysis/requirements.txt` first")
    psproc = psutil.Process(proc.pid)
    peak = 0.0
    while proc.poll() is None:
        try:
            peak = max(peak, psproc.memory_info().rss / 1e6)
            for child in psproc.children(recursive=True):
                try:
                    peak = max(peak, child.memory_info().rss / 1e6)
                except psutil.Error:
                    pass
        except psutil.Error:
            break
        time.sleep(0.5)
    t.join(timeout=5)
    elapsed = time.time() - started
    print(f"--- {name}: {elapsed:.1f}s, peak RAM {peak / 1024:.2f} GB ---", flush=True)
    if proc.returncode != 0:
        raise SystemExit(f"error: step '{name}' failed with exit code {proc.returncode} (see output above)")
    return elapsed, peak


def main() -> int:
    ap = argparse.ArgumentParser(description="Practice Room audio analysis (CPU, one model at a time).")
    ap.add_argument("audio", help="input audio file (wav/mp3/flac/...)")
    ap.add_argument("-o", "--output", default=None, help="output directory (default: <audio>_analysis/)")
    ap.add_argument("--only", default=None, help="comma-separated steps to run (demucs,beats,chords,key); default: all")
    args = ap.parse_args()

    audio = Path(args.audio)
    if not audio.is_file():
        raise SystemExit(f"error: audio file not found: {audio}")
    out = Path(args.output) if args.output else audio.with_suffix("").parent / f"{audio.stem}_analysis"
    out = out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    only = set(args.only.split(",")) if args.only else {"demucs", "beats", "chords", "key"}
    unknown = only - {"demucs", "beats", "chords", "key"}
    if unknown:
        raise SystemExit(f"error: unknown step(s): {', '.join(sorted(unknown))}")
    stems_dir = out / "stems"
    stems_dir.mkdir(exist_ok=True)

    results: dict = {}
    report: list[dict] = []

    # 1. Demucs: 4-stem separation (own subprocess -> torch memory freed after).
    #    Skipped when the stems already exist and demucs wasn't requested.
    stems_done = all((stems_dir / f"{s}.wav").is_file() for s in STEM_NAMES)
    if "demucs" in only or not stems_done:
        raw_dir = out / "_demucs_raw"
        elapsed, peak = run_step(
            "demucs",
            [sys.executable, "-m", "demucs", "--device", "cpu", "-n", STEMS_MODEL, "-o", str(raw_dir), str(audio.resolve())],
            cwd=HERE.parent,
        )
        report.append({"step": "demucs", "model": STEMS_MODEL, "seconds": round(elapsed, 1), "peak_ram_gb": round(peak / 1024, 2)})
        stem_src = raw_dir / STEMS_MODEL / audio.stem
        missing = [s for s in STEM_NAMES if not (stem_src / f"{s}.wav").is_file()]
        if missing:
            raise SystemExit(f"error: demucs finished but stems missing: {missing} (looked in {stem_src})")
        for s in STEM_NAMES:
            shutil.move(str(stem_src / f"{s}.wav"), stems_dir / f"{s}.wav")
        shutil.rmtree(raw_dir, ignore_errors=True)
        results["stems"] = {s: f"stems/{s}.wav" for s in STEM_NAMES}
    elif stems_done:
        results["stems"] = {s: f"stems/{s}.wav" for s in STEM_NAMES}

    # 2-4. Beat This!, BTC chords, key estimate — each in a fresh process.
    stage_jobs = [
        ("beats", "beats.json", "beat-this (Beat This!)"),
        ("chords", "chords.json", "BTC chord recognition"),
        ("key", "key.json", "key estimate (Krumhansl-Schmuckler)"),
    ]
    for stage, fname, label in stage_jobs:
        if stage not in only:
            # Resume-friendly: fold in results from an earlier run if present.
            if (out / fname).is_file():
                with open(out / fname, encoding="utf-8") as f:
                    results[stage] = json.load(f)
            continue
        elapsed, peak = run_step(
            label,
            [sys.executable, str(HERE / "stages.py"), stage, str(audio.resolve()), str(out / fname)],
            cwd=HERE,
        )
        report.append({"step": stage, "model": label, "seconds": round(elapsed, 1), "peak_ram_gb": round(peak / 1024, 2)})
        with open(out / fname, encoding="utf-8") as f:
            results[stage] = json.load(f)

    summary = {"source": str(audio.resolve()), "steps": report, **results}
    with open(out / "analysis.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    print(f"\nDone -> {out}")
    print(f"  stems:    {stems_dir}")
    print(f"  analysis: {out / 'analysis.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
