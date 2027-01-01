# Practice Room

A browser-based practice workbench for learning songs: chord charts with transpose/capo, A–B looping, metronome and count-in, tempo control, a stem mixer, an on-screen/MIDI piano, guitar chord diagrams, and a full command-palette control system.

Built with React 18, TypeScript and Vite. All audio is synthesized in the browser with the Web Audio API — there are no audio files to ship.

## Setup

Requires Node.js 18+.

```bash
npm install
```

## Run

```bash
npm run dev      # dev server (vite --host 0.0.0.0); also starts analysis/server.py if it isn't running
npm run build    # typecheck + production build to dist/
npm run preview  # serve the production build (start analysis/server.py yourself first)
```

Open the printed local URL (default `http://localhost:5173`).

## What works

- **Chord chart** — bars/cells with exact chord-change beat positions, click-to-seek, shift-click loop ranges, double-click chord editing with undo/redo, bar split/merge. Charts are generated from detected chords + beat times for analysed songs: chords held across more than one bar render as a single long block, short gaps and spurious `N.C.` segments are cleaned up, and chord changes sit at their exact (possibly off-beat) times. Any detected time signature drives bar layout, beat dots, count-in, loops and timeline.
- **Pitch tools** — semitone transpose (−11…+11), capo shapes, simplified-chord view.
- **Transport** — play/pause, restart, prev/next bar, A–B loop with named loops, section loops, count-in, metronome click, speed stepper (40–150%). Playback and the metronome are scheduled on the Web Audio clock, so they keep running when the window is hidden.
- **Real audio analysis** — "Add song" takes audio files (drag-and-drop, several at once), a folder, or a direct link; a folder path on the server machine can be queued as a batch and every supported audio file in it is analysed in turn. The local Python pipeline detects beats, tempo changes and time signature (Beat This!, `final0` checkpoint), chords (lv-chordia, cross-checked and amended against the transcribed notes), key and modulations (S-KEY / ChromaNet), notes (Basic Pitch when installed, otherwise a built-in librosa CQT polyphonic fallback), and optionally splits stems (Demucs). Results drive the chart, key/key-change and BPM/tempo-change display, time-signature pill, a real waveform with key-region and tempo-change markers on the timeline, and actual audio playback (stems when separated, otherwise the mix).
- **Import feedback** — the song screen shows an animated analysis stage with live per-step progress instead of an empty chart; play stays locked until the chart and audio are ready. Analysis runs app-wide, so you can leave the song and the library row keeps its progress; a failed run offers a retry.
- **Stems** — mixer tab (volume, mute, solo per stem). For analysed songs with Demucs the strips control the real separated stems; for the demo song they control the synthesized preview (drums, bass, guitar, keys, vocals).
- **Piano** — on-screen keyboard (pointer/touch/keyboard) plus Web MIDI input for note playing and controller bindings.
- **Chord resources** — per-bar diagrams for guitar (capo/tuning), piano (keyboard voicing), bass and ukulele (fretboard shapes), a chord-chart dialog, strum preview.
- **Controls** — every action is a command: keyboard shortcuts, MIDI learn, a linkable control manifest (exportable JSON), and a command palette.
- **Customization** — themes, accent, radius, density, layout presets, edit-layout mode, chord display options (persisted to localStorage).
- **Persistence** — the library lives in IndexedDB (Dexie): every song's audio, analysis results, metadata (key, key changes, BPM, tempo changes, time signature, duration) and practice state (speed, transpose, loop, position) survive a reload, so a reopened song opens with its chart and sound without the server. Batch-imported songs adopt their server job and cache their audio on first playback. Chord edits and named loops are kept per song in localStorage.

## What doesn't work yet

- **No sections or lyrics detection.** The pipeline finds beats, chords, key and stems — not song structure or words, so those panels say so honestly for analysed songs.
- **Note transcription uses `basic-pitch` when it is installed**; where its wheels are unavailable (e.g. Python 3.15) the Notes step falls back to a built-in librosa CQT polyphonic transcription. Chord verification and the piano roll work either way, and the engine used is recorded in the analysis output.
- **The analysis server is still a separate process.** `npm run dev` starts it automatically when nothing is listening on `127.0.0.1:8765`; the production build (`npm run preview`) does not, so run `python analysis/server.py` yourself there. Without it, imports wait on an "analysis engine" notice rather than silently producing a blank chart.
- **MIDI practice scoring was removed.** The piano is free-play only.
- **Web MIDI** requires a browser with `navigator.requestMIDIAccess` (Chrome/Edge/Opera); elsewhere the on-screen keys still work.

## Real audio analysis

Two pieces: a Python pipeline (`analysis/`) and a small job server (`analysis/server.py`) that the app's Analysis panel talks to through the Vite `/api` proxy.

`analyze.py` analyses one audio file on CPU:

1. **Beat This!** (`final0` checkpoint) → beat times, downbeats, tempo, tempo changes and time signature (`beats.json`)
2. **lv-chordia** (large-vocabulary chord recognition — ensemble of five CQT CNNs with HMM decoding, packaged from the ISMIR 2019 chord-structure-decomposition research) → chord segments, then cross-checked/amended against transcribed notes (spurious segments and bogus `N.C.` removed)
3. **Key & modulations** → S-KEY (ChromaNet) with local key-change segmentation; output records key, mode, confidence, engine and key regions (`key.json`)
4. **Notes** → Basic Pitch if `basic-pitch` is installed, else a built-in librosa CQT polyphonic fallback; output includes `notes_engine` and a chord `verification` summary (`notes.json`)
5. **Demucs** (`htdemucs`) → 4 stems as WAV (`drums`, `bass`, `other`, `vocals`) — optional, runs alone

The beat, chord and key stages run **concurrently**, each in its own process, and Demucs runs on its own afterwards so model memory is released between steps. On CPU each stage spends several seconds on imports and audio decoding that use a single core, and the heavy models only saturate the CPU during their forward pass — running them as a queue just added those serial phases up. Each stage prints its wall time and peak RAM. Required-step failures abort with a clear error; optional steps degrade gracefully (a missing model is reported up front as `unavailable`).

### Setup

Requires Python 3.10+ and ~8 GB free RAM. From the repo root:

```bash
python -m venv .venv
.venv/Scripts/activate          # Windows (source .venv/bin/activate on macOS/Linux)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu   # CPU-only torch, smaller download
pip install -r analysis/requirements.txt
```

Model weights are downloaded automatically on first run (Demucs, Beat This!). The lv-chordia chord model ships inside its package — no download, and it is MIT-licensed (the previous BTC model was CC-BY-NC-SA, non-commercial). S-KEY (ChromaNet) is vendored under `analysis/skey_infer/` (MIT) and needs `nnAudio` from `analysis/requirements.txt`; its weights ship with the vendored package. lv-chordia is installed from a pinned git commit rather than PyPI: the PyPI release (1.1.0) is a stale snapshot that depends on `h5py` (no wheels for recent Python) and cannot load its own checkpoints under torch ≥ 2.6. The pinned commit needs torch ≥ 2.13, numpy ≥ 2.2.6 and librosa ≥ 0.11, which is compatible with the Demucs and Beat This! requirements. On Python ≥ 3.13 the `audioop-lts` backport is also pulled in, since one of lv-chordia's dependencies uses the stdlib `audioop` module that Python removed. Audio files, stems, job outputs and weights are git-ignored.

### Run the server

`npm run dev` starts it for you: a small Vite plugin checks `127.0.0.1:8765` and, if nothing answers, launches `.venv`'s Python on `analysis/server.py` (stopping it again when the dev server exits). A server that is already running is left alone. For the production build, or to run it by hand:

```bash
python analysis/server.py       # listens on http://127.0.0.1:8765
```

Add a song and the app uploads the audio, shows live per-step progress in the song screen and the library, and applies the results when the job finishes — the audio is also kept in IndexedDB, so reopening a song later needs no server. Jobs keep their outputs under `analysis/jobs/<id>/` so extra passes (stems, notes) can build on them. `POST /api/jobs/batch` (form fields `path` and `steps`) queues every supported audio file in a folder (recursively); jobs run sequentially and report `queued` while waiting. `GET /api/health` also reports which optional steps the server can run (`capabilities`), and `POST /api/jobs/{id}/cancel` stops a running or queued job.

### CLI usage (same pipeline, no server)

```bash
python analysis/analyze.py "path/to/song.mp3" -o "path/to/output" --only beats,chords,key
python analysis/analyze.py "path/to/music/folder" -o "path/to/out-root"    # batch: every audio file in the folder
```

`--only` takes any of `demucs,beats,chords,key,notes` (comma-separated) and can be re-run to fill in missing steps. `--sequential` runs the stages one at a time (lowest peak RAM); `--threads N` sets the torch threads per heavy stage. Output: `stems/{drums,bass,other,vocals}.wav`, `beats.json`, `chords.json`, `key.json`, `notes.json`, and a merged `analysis.json` that also records each step's seconds and peak RAM.

Chord labels come out in Harte notation (`C`, `A:min`, `G:7`, `C:maj7`, `N`), converted from lv-chordia's JAMS labels so the chart, number system, transpose and diagrams work unchanged.

### Measured on this machine (CPU, 4-minute generated test song)

| Step | Alone | Concurrent |
|---|---|---|
| Beat This! | ~26 s | ~40 s |
| lv-chordia chords | ~24 s | ~39 s |
| Key estimate | ~7 s | ~10 s |
| **Whole quick pass (beats + chords + key)** | **~59 s** | **~40 s** |
| Demucs htdemucs → 4 stems | ~285 s | runs alone, ~1.8 GB peak |

Wall time for the quick pass dropped from ~59 s (sequential) to ~40 s (concurrent) with byte-identical `beats.json`/`chords.json`/`key.json`. The individual stages take longer side by side because the two models share memory bandwidth, not just cores. Both models are compute-bound on CPU (batching, threading and chunking inside a stage were measured and gave nothing); the stages get 6 torch threads each here. `ANALYSIS_DEVICE=cpu` forces CPU; with a CUDA build of torch installed the beat and chord stages pick the GPU automatically (that path is written but untested — this machine's torch is CPU-only).

For reference, the previous chord model (BTC) measured ~14 s / ~0.4 GB on the same songs under the same accounting, so lv-chordia costs roughly 1.4× the time and 2× the RAM — traded for an MIT licence (BTC weights were CC-BY-NC-SA) and far fewer spurious micro-segments (51 vs 93 on the 4-minute test song). The two agree on the chord root 96–99% of the time on synthetic test songs; differences are mostly chord extensions (e.g. `Am7` vs `Am`).
