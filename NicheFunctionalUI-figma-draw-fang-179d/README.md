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

- **Chord chart** — bars/cells with beat positions, click-to-seek, shift-click loop ranges, double-click chord editing with undo/redo, bar split/merge.
- **Pitch tools** — semitone transpose (−11…+11), capo shapes, simplified-chord view.
- **Transport** — play/pause, restart, prev/next bar, A–B loop with named loops, section loops, count-in, metronome click, speed stepper (40–150%, pitch preserved).
- **Stems** — quick solo/mute chips in the transport plus a full mixer tab (volume, mute, solo per stem). Backed by a synthesized preview: drums, bass, guitar, keys and a vocal-ish layer.
- **Piano** — on-screen keyboard (pointer/touch/keyboard) plus Web MIDI input for note playing and controller bindings.
- **Chord resources** — per-bar guitar diagrams, a chord-chart dialog with every voicing in the song (click a bar number to jump), strum preview.
- **Controls** — every action is a command: keyboard shortcuts, MIDI learn, a linkable control manifest (exportable JSON), and a command palette.
- **Customization** — themes, accent, radius, density, panel widths, chord display options (persisted to localStorage).
- **Lyrics & sections** — lyric lines under bars and clickable section tags (when analysis finishes).

## What doesn't work yet

- **Only one real song.** "Harbour Lights" is the bundled demo with a real chart, lyrics and synth. Other library entries are placeholders that show an honest "no chart" notice.
- **Analysis is simulated in the app.** The in-app stages (stems, notes, sections, lyrics) run on timers to demo the UX. A real offline analysis pipeline lives in `analysis/` (below) but is not wired into the UI yet.
- **No audio import or original-mix playback.** There is no file picker for songs and no playback of a real recording; the "stems" are synth buses, not separated audio.
- **MIDI practice scoring was removed.** The piano is free-play only — no wait/score modes, hit tally or note grading.
- **Web MIDI** requires a browser with `navigator.requestMIDIAccess` (Chrome/Edge/Opera); elsewhere the on-screen keys still work.

## Analysis times (simulated)

Background stages run sequentially after opening a song. Base durations are scaled by processor mode (`gpu` = 1×, `light` = 1.8×) and quality (`fast` = 1×, `best` = 1.5×):

| Stage | Tool (planned) | GPU · Fast | GPU · Best | Light · Fast | Light · Best |
|---|---|---|---|---|---|
| Split stems | Demucs | ~1.6 s | ~2.4 s | ~2.9 s | ~4.3 s |
| Transcribe notes | Basic Pitch | ~1.4 s | ~2.1 s | ~2.5 s | ~3.8 s |
| Label sections | All-In-One | ~1.2 s | ~1.8 s | ~2.2 s | ~3.2 s |
| Lyrics | Whisper small | ~1.6 s | ~2.4 s | ~2.9 s | ~4.3 s |
| **Total (sequential)** | | **~5.8 s** | **~8.7 s** | **~10.5 s** | **~15.6 s** |

Until a stage finishes, dependent UI stays locked or pending (e.g. the mixer unlocks when stems hit 100%, lyrics appear when transcription finishes).

## Real audio analysis (optional, offline)

`analysis/analyze.py` is a standalone CLI that analyses one audio file on CPU, one model at a time:

1. **Demucs** (`htdemucs`) → 4 stems as WAV (`drums`, `bass`, `other`, `vocals`)
2. **Beat This!** → beat times, downbeats, tempo estimate
3. **BTC** (bi-directional transformer chord recognition, ISMIR'19) → chord segments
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

Model weights are downloaded automatically on first run (Demucs, Beat This!, BTC — note the BTC weights are CC-BY-NC-SA, non-commercial). Audio files, stems and weights are git-ignored.

### Run

```bash
python analysis/analyze.py "path/to/song.mp3" -o "path/to/output"
```

Output: `stems/{drums,bass,other,vocals}.wav`, `beats.json`, `chords.json`, `key.json`, and a merged `analysis.json` that also records each step's seconds and peak RAM.
