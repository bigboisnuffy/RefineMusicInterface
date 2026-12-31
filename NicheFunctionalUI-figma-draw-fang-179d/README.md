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
npm run dev      # dev server (vite --host 0.0.0.0)
npm run build    # typecheck + production build to dist/
npm run preview  # serve the production build
```

Open the printed local URL (default `http://localhost:5173`).

## What works

- **Chord chart** — bars/cells with beat positions, click-to-seek, shift-click loop ranges, double-click chord editing with undo/redo, bar split/merge. Charts are generated from detected chords + beat times for analysed songs.
- **Pitch tools** — semitone transpose (−11…+11), capo shapes, simplified-chord view.
- **Transport** — play/pause, restart, prev/next bar, A–B loop with named loops, section loops, count-in, metronome click, speed stepper (40–150%). Playback and the metronome are scheduled on the Web Audio clock, so they keep running when the window is hidden.
- **Real audio analysis** — upload any audio file in the Analysis panel and the local Python pipeline detects tempo/beats (Beat This!), chords (lv-chordia), key, and optionally splits stems (Demucs). Results drive the chart, key/BPM display, a real waveform on the timeline, and actual audio playback (stems when separated, otherwise the mix).
- **Stems** — mixer tab (volume, mute, solo per stem). For analysed songs with Demucs the strips control the real separated stems; for the demo song they control the synthesized preview (drums, bass, guitar, keys, vocals).
- **Piano** — on-screen keyboard (pointer/touch/keyboard) plus Web MIDI input for note playing and controller bindings.
- **Chord resources** — per-bar diagrams for guitar (capo/tuning), piano (keyboard voicing), bass and ukulele (fretboard shapes), a chord-chart dialog, strum preview.
- **Controls** — every action is a command: keyboard shortcuts, MIDI learn, a linkable control manifest (exportable JSON), and a command palette.
- **Customization** — themes, accent, radius, density, layout presets, edit-layout mode, chord display options (persisted to localStorage).
- **Persistence** — chord edits, named loops and the last analysis job are saved per song in localStorage and restored on reload.

## What doesn't work yet

- **Only one project shell.** "Harbour Lights" is the bundled demo; other library entries are placeholders. Analysing an audio file replaces that project's chart/audio until you pick "Back to demo chart".
- **No sections or lyrics detection.** The pipeline finds beats, chords, key and stems — not song structure or words, so those panels say so honestly for analysed songs.
- **Speed changes pitch on real audio.** The synth backing is tempo-corrected, but decoded audio plays via `playbackRate`, so slowing it down also lowers the pitch (no time-stretch engine yet).
- **The analysis server is a separate process.** The UI needs `python analysis/server.py` running locally (see below); without it the Analysis panel shows an offline notice.
- **MIDI practice scoring was removed.** The piano is free-play only.
- **Web MIDI** requires a browser with `navigator.requestMIDIAccess` (Chrome/Edge/Opera); elsewhere the on-screen keys still work.

## Real audio analysis

Two pieces: a Python pipeline (`analysis/`) and a small job server (`analysis/server.py`) that the app's Analysis panel talks to through the Vite `/api` proxy.

`analyze.py` analyses one audio file on CPU, one model at a time:

1. **Demucs** (`htdemucs`) → 4 stems as WAV (`drums`, `bass`, `other`, `vocals`) — optional in the UI
2. **Beat This!** → beat times, downbeats, tempo estimate
3. **lv-chordia** (large-vocabulary chord recognition — ensemble of five CQT CNNs with HMM decoding, packaged from the ISMIR 2019 chord-structure-decomposition research) → chord segments
4. **Key estimate** → key/mode via Krumhansl–Schmuckler profiles on mean chroma

Each step runs in a fresh subprocess (so model memory is released between steps), prints its wall time and peak RAM, and any failure aborts with a clear error — no fallback results.

### Setup

Requires Python 3.10+ and ~8 GB free RAM. From the repo root:

```bash
python -m venv .venv
.venv/Scripts/activate          # Windows (source .venv/bin/activate on macOS/Linux)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu   # CPU-only torch, smaller download
pip install -r analysis/requirements.txt
```

Model weights are downloaded automatically on first run (Demucs, Beat This!). The lv-chordia chord model ships inside its package — no download, and it is MIT-licensed (the previous BTC model was CC-BY-NC-SA, non-commercial). lv-chordia is installed from a pinned git commit rather than PyPI: the PyPI release (1.1.0) is a stale snapshot that depends on `h5py` (no wheels for recent Python) and cannot load its own checkpoints under torch ≥ 2.6. The pinned commit needs torch ≥ 2.13, numpy ≥ 2.2.6 and librosa ≥ 0.11, which is compatible with the Demucs and Beat This! requirements. On Python ≥ 3.13 the `audioop-lts` backport is also pulled in, since one of lv-chordia's dependencies uses the stdlib `audioop` module that Python removed. Audio files, stems, job outputs and weights are git-ignored.

### Run the server

```bash
python analysis/server.py       # listens on http://127.0.0.1:8765
```

Then `npm run dev` as usual — the Analysis panel uploads your file, shows live per-step progress/time/RAM, and applies the results when the job finishes. Jobs keep their outputs under `analysis/jobs/<id>/` so you can reopen them later.

### CLI usage (same pipeline, no server)

```bash
python analysis/analyze.py "path/to/song.mp3" -o "path/to/output" --only beats chords key
```

`--only` takes any of `demucs beats chords key` and can be re-run to fill in missing steps. Output: `stems/{drums,bass,other,vocals}.wav`, `beats.json`, `chords.json`, `key.json`, and a merged `analysis.json` that also records each step's seconds and peak RAM.

Chord labels come out in Harte notation (`C`, `A:min`, `G:7`, `C:maj7`, `N`), converted from lv-chordia's JAMS labels so the chart, number system, transpose and diagrams work unchanged.

### Measured on this machine (CPU, 4-minute generated test song)

| Step | Time | Peak RAM |
|---|---|---|
| Demucs htdemucs → 4 stems | ~285 s | 1.70 GB |
| Beat This! | ~32 s | ~0.6 GB |
| lv-chordia chords | ~19 s | ~0.9 GB |
| Key estimate | ~7 s | ~0.3 GB |
| **Total (with stems)** | **~5.5 min** | **1.70 GB peak** |

Without Demucs the same song analyses in about a minute. Peak RAM stays well under the 8 GB target because each model runs in its own subprocess.

For reference, the previous chord model (BTC) measured ~14 s / ~0.4 GB on the same songs under the same accounting, so lv-chordia costs roughly 1.4× the time and 2× the RAM — traded for an MIT licence (BTC weights were CC-BY-NC-SA) and far fewer spurious micro-segments (51 vs 93 on the 4-minute test song). The two agree on the chord root 96–99% of the time on synthetic test songs; differences are mostly chord extensions (e.g. `Am7` vs `Am`).
