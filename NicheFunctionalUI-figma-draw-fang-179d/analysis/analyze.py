"""Practice Room audio analysis pipeline.

Usage:
    python analysis/analyze.py <audio file> [-o output_dir] [--only steps] [--cancel-file path]

Steps (each in its own process, so model memory is released afterwards):
    beats   Beat This!   beat grid + tempo   -> beats.json   ┐
    chords  lv-chordia   chord segments      -> chords.json  │ these four run
    key     chroma       key + mode          -> key.json     │ concurrently
    notes   Basic Pitch  note transcription  -> notes.json   ┘ (optional)
    demucs  htdemucs     4 stems as WAV      -> stems/*.wav  (optional, runs alone)
merged into analysis.json.

Why concurrent: on CPU every stage spends several seconds on imports and
audio decoding that use a single core, and the two heavy models only
saturate the CPU during their forward pass. Running the stages as a queue
adds those serial phases up; overlapping them hides each one behind the
others' compute, which roughly halves the time to a chart on an 8-core
machine. Each stage gets a share of the cores so they don't oversubscribe.

Output protocol (parsed by server.py):
    === <label> ===                              step started
    [<step>] <pct>%                              step progress, 0-100
    --- <label>: <sec>s, peak RAM <gb> GB ---    step finished

Required-step failures abort with a clear error; optional steps (demucs,
notes) degrade gracefully — a missing model must not sink the chart.
Results from earlier partial runs are folded in, so `--only` can add steps
to an existing output folder. If the cancel file appears, every child is
terminated and the run exits with code 3; the stage files that already
finished stay on disk for a later run to fold in.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
STEMS_MODEL = "htdemucs"  # 4 stems: drums, bass, other, vocals
STEM_NAMES = ["drums", "bass", "other", "vocals"]
STAGE_IDS = ["demucs", "beats", "chords", "key", "notes"]
HEAVY_STAGES = {"beats", "chords"}  # the two that saturate their core share
CANCELLED_EXIT = 3

# A stage's own progress line (stages.py prints "progress 42%"), and the tqdm
# bar Demucs writes (" 42%|..."), both converted into the tagged form above.
STAGE_PCT_RE = re.compile(r"^progress (\d+)%?\s*$")
BAR_PCT_RE = re.compile(r"(\d+)%\|")

# (id, output file, label, optional)
STAGES = [
    ("beats", "beats.json", "beat-this (Beat This!)", False),
    ("chords", "chords.json", "lv-chordia chord recognition", False),
    ("key", "key.json", "key estimate (Krumhansl-Schmuckler)", False),
    ("notes", "notes.json", "basic-pitch note transcription", True),
]


class Step:
    """One stage subprocess: pumps its output, tracks progress and peak RSS."""

    def __init__(self, stage: str, label: str, cmd: list[str], cwd: Path, optional: bool = False, threads: int | None = None):
        self.stage, self.label, self.cmd, self.cwd, self.optional, self.threads = stage, label, cmd, cwd, optional, threads
        self.proc: subprocess.Popen | None = None
        self.reader: threading.Thread | None = None
        self.psproc = None
        self.peak = 0.0  # MB
        self.pct = 0
        self.started = 0.0
        self.elapsed = 0.0
        self.returncode: int | None = None

    def start(self) -> None:
        print(f"\n=== {self.label} ===\n$ {' '.join(self.cmd)}", flush=True)
        env = os.environ.copy()
        if self.threads:
            env["ANALYSIS_THREADS"] = str(self.threads)
        self.started = time.time()
        self.proc = subprocess.Popen(self.cmd, cwd=self.cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, env=env)
        self.reader = threading.Thread(target=self._pump, daemon=True)
        self.reader.start()

    def _pump(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        for line in self.proc.stdout:
            line = line.rstrip("\r\n")
            m = STAGE_PCT_RE.match(line)
            if m:
                self._progress(int(m.group(1)))
                continue
            print(f"  {line}", flush=True)
            m = BAR_PCT_RE.search(line)
            if m:
                self._progress(int(m.group(1)))

    def _progress(self, pct: int) -> None:
        if pct > self.pct:  # monotonic: a stage's own reports win over any bar it also prints
            self.pct = pct
            print(f"[{self.stage}] {pct}%", flush=True)

    def sample_rss(self) -> None:
        """Peak RSS of the process tree, in MB."""
        import psutil

        if self.psproc is None:
            self.psproc = psutil.Process(self.proc.pid)
        try:
            self.peak = max(self.peak, self.psproc.memory_info().rss / 1e6)
            for child in self.psproc.children(recursive=True):
                try:
                    self.peak = max(self.peak, child.memory_info().rss / 1e6)
                except psutil.Error:
                    pass
        except psutil.Error:
            pass

    def poll_exited(self) -> bool:
        """True once the process has ended; prints the summary line exactly then."""
        if self.proc is None or self.proc.poll() is None:
            return False
        self.returncode = self.proc.returncode
        self.elapsed = time.time() - self.started
        if self.reader is not None:
            self.reader.join(timeout=5)
        if self.returncode == 0:
            self.pct = 100
        print(f"--- {self.label}: {self.elapsed:.1f}s, peak RAM {self.peak / 1024:.2f} GB ---", flush=True)
        if self.returncode != 0 and self.optional:
            print(f"warning: optional step '{self.label}' failed with exit code {self.returncode} — continuing without it", flush=True)
        return True

    @property
    def failed_required(self) -> bool:
        return self.returncode not in (None, 0) and not self.optional

    def kill(self) -> None:
        if self.proc is None or self.proc.poll() is not None:
            return
        import psutil

        try:
            psproc = self.psproc or psutil.Process(self.proc.pid)
            for child in psproc.children(recursive=True):
                try:
                    child.kill()
                except psutil.Error:
                    pass
            psproc.kill()
        except psutil.Error:
            pass
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            pass


def run_steps(steps: list[Step], cancel_file: Path | None) -> None:
    """Start every step at once and wait for all of them. Raises SystemExit
    if a required step failed (killing the rest first) or on cancel."""
    for s in steps:
        s.start()
    pending = set(steps)
    while pending:
        for s in list(pending):
            s.sample_rss()
            if s.poll_exited():
                pending.discard(s)
                if s.failed_required:
                    for other in pending:
                        other.kill()
        if cancel_file and cancel_file.exists():
            print("\ncancel requested — stopping all steps", flush=True)
            for s in pending:
                s.kill()
            raise SystemExit(CANCELLED_EXIT)
        time.sleep(0.25)
    for s in steps:
        if s.failed_required:
            raise SystemExit(f"error: step '{s.label}' failed with exit code {s.returncode} (see output above)")


def assign_threads(steps: list[Step], cores: int | None = None, heavy_threads: int | None = None) -> None:
    """Split the physical cores between the concurrent stages so they don't
    oversubscribe: the heavy models each get 1.5 cores' worth of threads (a
    little oversubscription recovers time the models lose to memory stalls
    when two of them share the machine) and the light ones (key estimate, note
    transcription) get one apiece. Measured on an 8-core machine: 6+6 threads
    39.6 s, 8+8 41.5 s, 4+4 43.5 s, 3+3 49.5 s, sequential 59 s."""
    heavy = [s for s in steps if s.stage in HEAVY_STAGES]
    if heavy_threads is None:
        cores = cores or max(1, (os.cpu_count() or 2) // 2)
        heavy_threads = max(1, (cores * 3) // (2 * len(heavy)))
    for s in steps:
        s.threads = heavy_threads if s.stage in HEAVY_STAGES else 1


def main() -> int:
    ap = argparse.ArgumentParser(description="Practice Room audio analysis (CPU, concurrent stages).")
    ap.add_argument("audio", help="input audio file (wav/mp3/flac/...)")
    ap.add_argument("-o", "--output", default=None, help="output directory (default: <audio>_analysis/)")
    ap.add_argument("--only", default=None, help="comma-separated steps to run (demucs,beats,chords,key,notes); default: all")
    ap.add_argument("--cancel-file", default=None, help="exit with code 3 once this file exists")
    ap.add_argument("--sequential", action="store_true", help="run the stages one at a time (lowest peak RAM)")
    ap.add_argument("--threads", type=int, default=None, help="torch threads per heavy stage when concurrent (default: split the physical cores)")
    args = ap.parse_args()

    audio = Path(args.audio)
    if not audio.is_file():
        raise SystemExit(f"error: audio file not found: {audio}")
    out = Path(args.output) if args.output else audio.with_suffix("").parent / f"{audio.stem}_analysis"
    out = out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    only = set(args.only.split(",")) if args.only else set(STAGE_IDS)
    unknown = only - set(STAGE_IDS)
    if unknown:
        raise SystemExit(f"error: unknown step(s): {', '.join(sorted(unknown))}")
    cancel_file = Path(args.cancel_file) if args.cancel_file else None
    stems_dir = out / "stems"
    stems_dir.mkdir(exist_ok=True)

    try:
        import psutil  # noqa: F401  (every step's RSS monitor needs it)
    except ImportError:
        raise SystemExit("error: psutil is required — run `pip install -r analysis/requirements.txt` first")

    results: dict = {}
    report: list[dict] = []

    def fold(stage: str, fname: str) -> None:
        """Pick up a stage's JSON — from this run or an earlier partial one."""
        if (out / fname).is_file():
            with open(out / fname, encoding="utf-8") as f:
                results[stage] = json.load(f)

    def record(s: Step) -> None:
        entry = {"step": s.stage, "model": s.label, "seconds": round(s.elapsed, 1), "peak_ram_gb": round(s.peak / 1024, 2)}
        if s.returncode != 0:
            entry["error"] = "optional step failed"
        report.append(entry)

    def write_summary() -> None:
        if all((stems_dir / f"{s}.wav").is_file() for s in STEM_NAMES):
            results["stems"] = {s: f"stems/{s}.wav" for s in STEM_NAMES}
        with open(out / "analysis.json", "w", encoding="utf-8") as f:
            json.dump({"source": str(audio.resolve()), "steps": report, **results}, f, indent=2)
        print(f"\nDone -> {out}")
        print(f"  stems:    {stems_dir}")
        print(f"  analysis: {out / 'analysis.json'}")

    def stage_step(stage: str, fname: str, label: str, optional: bool) -> Step:
        return Step(stage, label, [sys.executable, str(HERE / "stages.py"), stage, str(audio.resolve()), str(out / fname)], cwd=HERE, optional=optional)

    # Resume-friendly: results of steps not requested now are folded in from disk.
    for stage, fname, _label, _optional in STAGES:
        if stage not in only:
            fold(stage, fname)

    # The light stages first: they produce what the chart needs, and they are
    # complete even if stem separation is later cancelled or fails.
    light = [stage_step(*spec) for spec in STAGES if spec[0] in only]
    if light:
        if args.sequential:
            for s in light:
                run_steps([s], cancel_file)
                record(s)
        else:
            assign_threads(light, heavy_threads=args.threads)
            run_steps(light, cancel_file)
            for s in light:
                record(s)
        for s in light:
            fold(s.stage, f"{s.stage}.json")

    if "demucs" in only:
        raw_dir = out / "_demucs_raw"
        demucs = Step(
            "demucs",
            "demucs",
            [sys.executable, "-m", "demucs", "--device", "cpu", "-n", STEMS_MODEL, "-o", str(raw_dir), str(audio.resolve())],
            cwd=HERE.parent,
        )
        run_steps([demucs], cancel_file)
        record(demucs)
        stem_src = raw_dir / STEMS_MODEL / audio.stem
        missing = [s for s in STEM_NAMES if not (stem_src / f"{s}.wav").is_file()]
        if missing:
            raise SystemExit(f"error: demucs finished but stems missing: {missing} (looked in {stem_src})")
        for s in STEM_NAMES:
            shutil.move(str(stem_src / f"{s}.wav"), stems_dir / f"{s}.wav")
        shutil.rmtree(raw_dir, ignore_errors=True)

    write_summary()
    return 0


if __name__ == "__main__":
    sys.exit(main())
