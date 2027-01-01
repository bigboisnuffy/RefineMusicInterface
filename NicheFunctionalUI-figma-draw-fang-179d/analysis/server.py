"""Practice Room analysis server — runs the real pipeline for the web app.

    python analysis/server.py            # serves on http://127.0.0.1:8765

Endpoints:
    GET  /api/health                     -> {"ok": true, "jobs": n, "capabilities": {...}}
    POST /api/jobs                       multipart: file=<audio>  steps=beats,chords,key
    POST /api/jobs/batch                 form: path=<folder> steps=beats,chords,key
    POST /api/jobs/{id}/steps            form: steps=demucs      (extra passes on a finished job)
    POST /api/jobs/{id}/cancel           -> stops a running or queued job
    GET  /api/jobs/{id}                  -> job state, per-step progress, log tail
    GET  /api/jobs/{id}/files/{path}     -> result files (analysis.json, stems/*.wav, source audio)

Each job runs analysis/analyze.py as a subprocess, which runs the beat,
chord and key stages concurrently (one process each) and Demucs alone, so
memory is released between steps. Progress is parsed from the child's
stdout: `[<step>] <pct>%` lines are per-step progress, `--- <label>: ... ---`
lines mark a step finished. Cancelling drops a file the child polls for.
"""
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

HERE = Path(__file__).resolve().parent
JOBS_DIR = HERE / "jobs"
AUDIO_EXT = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".opus", ".aif", ".aiff"}

STEP_IDS = ["demucs", "beats", "chords", "key", "notes"]
# The human-readable step names analyze.py prints after "=== ... ===".
LABEL_TO_STEP = {
    "demucs": "demucs",
    "beat-this (beat this!)": "beats",
    "lv-chordia chord recognition": "chords",
    "key estimate (s-key chromanet)": "key",
    "key estimate (krumhansl-schmuckler)": "key",  # legacy label
    "note transcription (basic-pitch / built-in cqt)": "notes",
    "basic-pitch note transcription": "notes",  # legacy label
}
# External packages needed by optional steps. `notes` is NOT here: its
# built-in CQT fallback always ships with the pipeline, so it is always
# runnable (Basic Pitch is used opportunistically when installed).
STEP_PACKAGES = {"demucs": "demucs"}
PCT_RE = re.compile(r"^\[(\w+)\] (\d+)%")
DONE_RE = re.compile(r"---\s*(.+?):\s*([\d.]+)s,\s*peak RAM\s*([\d.]+)\s*GB\s*---")
HEAD_RE = re.compile(r"===\s*(.+?)\s*===")

app = FastAPI(title="Practice Room analysis")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)

JOBS: dict[str, dict] = {}
JOBS_DIR.mkdir(exist_ok=True)
# Jobs (including every job from a batch) are executed one at a time.
RUN_LOCK = threading.Lock()


def capabilities() -> dict[str, bool]:
    """Which optional steps can actually run in this environment. Notes is
    always available through the built-in CQT transcriber."""
    caps = {"notes": True}
    caps.update({step: importlib.util.find_spec(pkg) is not None for step, pkg in STEP_PACKAGES.items()})
    return caps


def _job_path(job_id: str) -> Path:
    if not re.fullmatch(r"[0-9a-f-]{36}", job_id):
        raise HTTPException(404, "unknown job")
    return JOBS_DIR / job_id


def _public(job: dict) -> dict:
    return {
        "id": job["id"],
        "state": job["state"],
        "steps": job["steps"],
        "error": job.get("error"),
        "log": job["log"][-80:],
        "audioName": job.get("audioName"),
    }


def _split_steps(raw: str) -> tuple[list[str], list[str]]:
    """Validate a steps list and separate the ones whose optional backend
    (basic_pitch, demucs) is not installed. Those are skipped rather than
    rejecting the whole job, so a client that always asks for notes still
    gets its chart; the job reports them as `unavailable`."""
    wanted = [s.strip() for s in raw.split(",") if s.strip()]
    bad = [s for s in wanted if s not in STEP_IDS]
    if bad or not wanted:
        raise HTTPException(400, f"steps must be a subset of {STEP_IDS}; got {wanted}")
    caps = capabilities()
    runnable = [s for s in wanted if s not in caps or caps[s]]
    skipped = [s for s in wanted if s in caps and not caps[s]]
    if not runnable and skipped:
        raise HTTPException(400, "; ".join(f"{s} needs the {STEP_PACKAGES[s]} package, which is not installed" for s in skipped))
    return runnable, skipped


def _mark_cancelled(job: dict) -> None:
    job["state"] = "cancelled"
    for s, info in job.get("steps", {}).items():
        if info.get("state") in ("queued", "running"):
            job["steps"][s] = {"state": "cancelled"}
    _persist(job)


def _run_job(job_id: str, audio: Path, steps: list[str], skipped: list[str] = ()) -> None:
    job = JOBS.get(job_id)
    if job is None:
        return
    jdir = _job_path(job_id)
    out_dir = jdir / "out"
    cancel_file = jdir / "cancel"
    job["cancelFile"] = str(cancel_file)
    # Merge rather than replace: extra steps run on a finished job keep the
    # record of the ones already done. Steps stay queued until the job
    # actually gets the execution slot.
    job["steps"] = {
        **job.get("steps", {}),
        **{s: {"state": "queued"} for s in steps},
        **{s: {"state": "unavailable", "error": f"{STEP_PACKAGES[s]} is not installed"} for s in skipped},
    }
    if skipped:
        job["log"].append(f"skipped {', '.join(skipped)}: not installed in this environment")

    def cancel_requested() -> bool:
        return job.get("state") == "cancelled" or cancel_file.exists()

    if cancel_requested():
        _mark_cancelled(job)
        return

    # One job runs at a time across the whole server; queue here while waiting,
    # polling for cancellation of a queued job.
    while not RUN_LOCK.acquire(timeout=0.25):
        if cancel_requested():
            _mark_cancelled(job)
            return
    try:
        if cancel_requested():
            _mark_cancelled(job)
            return
        cancel_file.unlink(missing_ok=True)  # drop any stale file from an earlier pass
        job["state"] = "running"
        cmd = [sys.executable, str(HERE / "analyze.py"), str(audio), "-o", str(out_dir), "--cancel-file", str(cancel_file)]
        if set(steps) != set(STEP_IDS):
            cmd += ["--only", ",".join(steps)]
        proc = subprocess.Popen(cmd, cwd=str(HERE.parent), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        try:
            assert proc.stdout is not None
            for line in proc.stdout:
                job["log"].append(line.rstrip())
                if len(job["log"]) > 400:
                    del job["log"][:200]
                head = HEAD_RE.search(line)
                if head:
                    step = LABEL_TO_STEP.get(head.group(1).strip().lower())
                    if step in job["steps"]:
                        job["steps"][step] = {"state": "running", "pct": 0}
                    continue
                done = DONE_RE.search(line)
                if done:
                    step = LABEL_TO_STEP.get(done.group(1).strip().lower())
                    if step in job["steps"]:
                        job["steps"][step] = {
                            "state": "done",
                            "seconds": float(done.group(2)),
                            "peakRamGb": float(done.group(3)),
                        }
                        # An optional step that failed prints its summary line and
                        # then a warning; the warning below corrects the state.
                    continue
                pct = PCT_RE.match(line.strip())
                if pct:
                    step = pct.group(1)
                    if step in job["steps"] and job["steps"][step]["state"] == "running":
                        job["steps"][step]["pct"] = int(pct.group(2))
                    continue
                # analyze.py prints a failed step's summary line first and the
                # verdict after it, so an optional failure is briefly "done".
                label = re.search(r"step '(.+?)' failed", line)
                if label:
                    step = LABEL_TO_STEP.get(label.group(1).strip().lower())
                    if step in job["steps"]:
                        info = job["steps"][step]
                        job["steps"][step] = {"state": "failed", "seconds": info.get("seconds", 0.0), "error": "step did not complete"}
            code = proc.wait()
        except Exception as exc:  # noqa: BLE001 - surfaced to the client verbatim
            job["state"] = "error"
            job["error"] = f"analysis process error: {exc}"
            _persist(job)
            return
        if code == 3:
            _mark_cancelled(job)
            return
        if code != 0:
            job["state"] = "error"
            job["error"] = f"analysis exited with code {code} — see log"
            for s in job["steps"].values():
                if s["state"] in ("queued", "running"):
                    s["state"] = "failed"
                    s["error"] = "step did not complete"
            _persist(job)
            return
        # Merge results produced by earlier partial runs too.
        for s in job["steps"].values():
            if s["state"] == "queued":
                s["state"] = "done"
        job["state"] = "done"
        job["resultDir"] = "out"
        _persist(job)
    finally:
        RUN_LOCK.release()


def _persist(job: dict) -> None:
    """Write a durable copy so jobs survive a server restart."""
    try:
        jdir = _job_path(job["id"])
        jdir.mkdir(parents=True, exist_ok=True)
        pub = _public(job)
        pub["resultDir"] = job.get("resultDir")
        pub["created"] = job.get("created")
        (jdir / "job.json").write_text(json.dumps(pub), encoding="utf-8")
    except Exception:  # noqa: BLE001 - persistence is best-effort
        pass


@app.get("/api/health")
def health():
    return {"ok": True, "jobs": sum(1 for j in JOBS.values() if j["state"] in ("queued", "running")), "capabilities": capabilities()}


def _enqueue_job(job_id: str, audio_src: Path, audio_name: str, wanted: list[str], skipped: list[str]) -> dict:
    """Create the job record, copy the source audio into its job directory and
    start its worker thread (which queues on RUN_LOCK)."""
    jdir = _job_path(job_id)
    jdir.mkdir(parents=True, exist_ok=True)
    job = {
        "id": job_id,
        "state": "queued",
        "steps": {},
        "log": [],
        "audioName": audio_name,
        "created": time.time(),
    }
    JOBS[job_id] = job
    # Keep a copy inside the job dir so the app can always fetch the source
    # audio back for playback, whether it was uploaded or referenced by path.
    served = jdir / f"source{audio_src.suffix.lower()}"
    if audio_src.resolve() != served.resolve():
        shutil.copyfile(audio_src, served)
    job["audioPath"] = str(served)
    job["steps"] = {
        **{s: {"state": "queued"} for s in wanted},
        **{s: {"state": "unavailable", "error": f"{STEP_PACKAGES[s]} is not installed"} for s in skipped},
    }
    threading.Thread(target=_run_job, args=(job_id, served, wanted, skipped), daemon=True).start()
    return job


@app.post("/api/jobs")
async def create_job(file: UploadFile | None = File(None), path: str | None = Form(None), steps: str = Form("beats,chords,key")):
    wanted, skipped = _split_steps(steps)

    job_id = str(uuid.uuid4())
    jdir = _job_path(job_id)

    audio: Path | None = None
    audio_name: str | None = None
    if file is not None and file.filename:
        suffix = Path(file.filename).suffix.lower()
        if suffix not in AUDIO_EXT:
            raise HTTPException(400, f"unsupported audio type '{suffix}' — use wav/mp3/flac/ogg/m4a")
        jdir.mkdir(parents=True)
        audio = jdir / f"source{suffix}"
        with open(audio, "wb") as f:
            shutil.copyfileobj(file.file, f)
        audio_name = file.filename
    elif path:
        cand = Path(path).expanduser()
        if not cand.is_file():
            raise HTTPException(400, f"file not found: {cand}")
        if cand.suffix.lower() not in AUDIO_EXT:
            raise HTTPException(400, f"unsupported audio type '{cand.suffix}'")
        jdir.mkdir(parents=True)
        audio = cand
        audio_name = cand.name
    else:
        raise HTTPException(400, "provide an audio file upload or a 'path' field")

    job = _enqueue_job(job_id, audio, audio_name, wanted, skipped)
    return JSONResponse(_public(job), status_code=202)


@app.post("/api/jobs/batch")
async def create_batch(path: str = Form(...), steps: str = Form("beats,chords,key")):
    """Create one job per supported audio file found recursively under a local
    folder path. Jobs queue behind the global run lock and execute sequentially."""
    wanted, skipped = _split_steps(steps)
    folder = Path(path).expanduser()
    if not folder.is_dir():
        raise HTTPException(400, f"folder not found: {folder}")
    files = sorted(p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() in AUDIO_EXT)
    jobs = []
    for f in files:
        job_id = str(uuid.uuid4())
        job = _enqueue_job(job_id, f, f.name, wanted, skipped)
        jobs.append(_public(job))
    return JSONResponse({"count": len(jobs), "jobs": jobs}, status_code=202)


@app.post("/api/jobs/{job_id}/steps")
async def add_steps(job_id: str, steps: str = Form(...)):
    """Run more steps on an existing job. analyze.py folds in whatever the job's
    output folder already holds, so the result is one merged analysis.json —
    e.g. beats/chords/key first for a quick chart, Demucs stems afterwards."""
    wanted, skipped = _split_steps(steps)
    job = JOBS.get(job_id)
    if job is None:
        # Survived a server restart: rebuild the minimum _run_job needs.
        jdir = _job_path(job_id)
        if not (jdir / "job.json").is_file():
            raise HTTPException(404, "unknown job")
        persisted = json.loads((jdir / "job.json").read_text(encoding="utf-8"))
        job = {**persisted, "log": [], "audioPath": None}
        JOBS[job_id] = job
    if job["state"] in ("queued", "running"):
        raise HTTPException(409, "job is still running")
    sources = sorted(_job_path(job_id).glob("source.*"))
    if not sources:
        raise HTTPException(404, "source audio missing for this job")
    job["audioPath"] = str(sources[0])
    # Clear a stale cancel marker left by an earlier cancellation before this
    # new pass queues up.
    (_job_path(job_id) / "cancel").unlink(missing_ok=True)
    job["state"] = "queued"
    job["error"] = None
    threading.Thread(target=_run_job, args=(job_id, Path(job["audioPath"]), wanted, skipped), daemon=True).start()
    return JSONResponse(_public(job), status_code=202)


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    """Stop a running or queued job. analyze.py polls its cancel file, kills
    every stage process and exits with code 3, which marks the job cancelled;
    a queued job notices the cancel file before it ever starts."""
    job = JOBS.get(job_id)
    if job is None or job["state"] not in ("queued", "running"):
        raise HTTPException(409, "job is not running")
    cancel_file = job.get("cancelFile") or str(_job_path(job_id) / "cancel")
    job["cancelFile"] = cancel_file
    Path(cancel_file).parent.mkdir(parents=True, exist_ok=True)
    Path(cancel_file).touch()
    job["log"].append("cancel requested")
    return JSONResponse(_public(job), status_code=202)


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        # Jobs survive restarts on disk; offer a minimal record if files exist.
        jdir = _job_path(job_id)
        if (jdir / "job.json").is_file():
            return JSONResponse(json.loads((jdir / "job.json").read_text(encoding="utf-8")))
        raise HTTPException(404, "unknown job")
    return _public(job)


@app.get("/api/jobs/{job_id}/files/{file_path:path}")
def get_file(job_id: str, file_path: str):
    jdir = _job_path(job_id)
    target = (jdir / file_path).resolve()
    if jdir.resolve() not in target.parents and target != jdir.resolve():
        raise HTTPException(403, "path escapes job directory")
    if not target.is_file():
        raise HTTPException(404, "not found")
    return FileResponse(target)


def main() -> None:
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")


if __name__ == "__main__":
    main()
