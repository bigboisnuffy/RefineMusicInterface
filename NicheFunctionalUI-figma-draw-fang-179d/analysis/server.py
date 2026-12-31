"""Practice Room analysis server — runs the real pipeline for the web app.

    python analysis/server.py            # serves on http://127.0.0.1:8765

Endpoints:
    GET  /api/health                     -> {"ok": true}
    POST /api/jobs                       multipart: file=<audio>  steps=demucs,beats,chords,key
    GET  /api/jobs/{id}                  -> job state, per-step progress, log tail
    GET  /api/jobs/{id}/files/{path}     -> result files (analysis.json, stems/*.wav, source audio)

Each job runs analysis/analyze.py as a subprocess (which itself runs one
model per process), so memory is released between steps. Step progress is
parsed from the child's stdout.
"""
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

STEP_IDS = ["demucs", "beats", "chords", "key"]
# The human-readable step names analyze.py prints after "=== ... ===".
LABEL_TO_STEP = {
    "demucs": "demucs",
    "beat-this (beat this!)": "beats",
    "lv-chordia chord recognition": "chords",
    "key estimate (krumhansl-schmuckler)": "key",
}
PCT_RE = re.compile(r"(\d+)%\|")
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


def _run_job(job_id: str, audio: Path, steps: list[str]) -> None:
    job = JOBS[job_id]
    out_dir = _job_path(job_id) / "out"
    cmd = [sys.executable, str(HERE / "analyze.py"), str(audio), "-o", str(out_dir)]
    if set(steps) != set(STEP_IDS):
        cmd += ["--only", ",".join(steps)]
    # Merge rather than replace: extra steps run on a finished job keep the
    # record of the ones already done.
    job["steps"] = {**job.get("steps", {}), **{s: {"state": "queued"} for s in steps}}
    job["log"].append("")
    proc = subprocess.Popen(cmd, cwd=str(HERE.parent), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    current = None
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            job["log"].append(line.rstrip())
            if len(job["log"]) > 400:
                del job["log"][:200]
            head = HEAD_RE.search(line)
            if head:
                label = head.group(1).strip().lower()
                step = LABEL_TO_STEP.get(label)
                current = step if step in job["steps"] else None
                if current:
                    job["steps"][current] = {"state": "running", "pct": 0}
                continue
            done = DONE_RE.search(line)
            if done and current and current in job["steps"]:
                job["steps"][current] = {
                    "state": "done",
                    "seconds": float(done.group(2)),
                    "peakRamGb": float(done.group(3)),
                }
                continue
            pct = PCT_RE.search(line)
            if pct and current and current in job["steps"] and job["steps"][current]["state"] == "running":
                job["steps"][current]["pct"] = int(pct.group(1))
        code = proc.wait()
    except Exception as exc:  # noqa: BLE001 - surfaced to the client verbatim
        job["state"] = "error"
        job["error"] = f"analysis process error: {exc}"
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
    return {"ok": True, "jobs": len(JOBS)}


@app.post("/api/jobs")
async def create_job(file: UploadFile | None = File(None), path: str | None = Form(None), steps: str = Form("demucs,beats,chords,key")):
    wanted = [s.strip() for s in steps.split(",") if s.strip()]
    bad = [s for s in wanted if s not in STEP_IDS]
    if bad or not wanted:
        raise HTTPException(400, f"steps must be a subset of {STEP_IDS}; got {wanted}")

    job_id = str(uuid.uuid4())
    jdir = _job_path(job_id)
    jdir.mkdir(parents=True)

    audio: Path | None = None
    audio_name: str | None = None
    if file is not None and file.filename:
        suffix = Path(file.filename).suffix.lower()
        if suffix not in AUDIO_EXT:
            raise HTTPException(400, f"unsupported audio type '{suffix}' — use wav/mp3/flac/ogg/m4a")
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
        audio = cand
        audio_name = cand.name
    else:
        raise HTTPException(400, "provide an audio file upload or a 'path' field")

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
    if audio is not None:
        served = jdir / f"source{audio.suffix.lower()}"
        if audio.resolve() != served.resolve():
            shutil.copyfile(audio, served)
        job["audioPath"] = str(served)
        audio = served
    threading.Thread(target=_run_job, args=(job_id, audio, wanted), daemon=True).start()
    return JSONResponse(_public(job), status_code=202)


@app.post("/api/jobs/{job_id}/steps")
async def add_steps(job_id: str, steps: str = Form(...)):
    """Run more steps on an existing job. analyze.py folds in whatever the job's
    output folder already holds, so the result is one merged analysis.json —
    e.g. beats/chords/key first for a quick chart, Demucs stems afterwards."""
    wanted = [s.strip() for s in steps.split(",") if s.strip()]
    bad = [s for s in wanted if s not in STEP_IDS]
    if bad or not wanted:
        raise HTTPException(400, f"steps must be a non-empty subset of {STEP_IDS}; got {wanted}")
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
    job["state"] = "queued"
    job["error"] = None
    threading.Thread(target=_run_job, args=(job_id, Path(job["audioPath"]), wanted), daemon=True).start()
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
