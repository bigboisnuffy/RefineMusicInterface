# Musicians’ practice app: version 1 draft

Draft, 29 December 2026

## Goal

A free desktop app for Windows and Linux that takes a song, breaks it into parts and helps a musician practise it.

## Getting songs in

- **Local files:** MP3, WAV, FLAC, OGG and M4A.
- **Paste a link:** version 1 accepts direct links to audio files. Downloading from YouTube or Spotify is left out because it breaks their terms, which is a risk for an app given to others.

## Analysis pipeline

Each song is analysed once and the results are saved. The minimum computer has 8 GB of RAM, so models run one at a time. A song should be usable within a minute: playback first, then beats, key and chords, with stems and notes finishing in the background.

| Stage | Tool |
| --- | --- |
| Split stems | Demucs |
| Transcribe notes | Basic Pitch |
| Find beats and bars | Beat This! |
| Detect chords | lv-chordia |
| Estimate key | Chroma key profiles, checked against chords |
| Label sections | All-In-One |
| Transcribe lyrics | Whisper small |

Both modes use the same tools: GPU mode runs them on an NVIDIA GPU, and light mode on the CPU. The app picks a mode on first launch, and the user can change it in settings.

Each tool does one job, so any of them can be replaced if testing shows a better one.

## Practice features

- **Transpose:** moves audio, chords, notes and score together, leaving drums unchanged.
- **Speed:** slows or speeds up without changing pitch.
- **Loop:** A to B, snapping to bars, with optional speed increase on each repeat.
- **Stems:** mute, solo and volume for each part.
- **Metronome and count-in:** follows the detected beats and the chosen speed.

## Views

- **Chord timeline:** the main screen, with editable chords.
- **Piano roll and keyboard:** highlights notes as they play.
- **Sheet music and tabs:** generated from the notes. Expect to need hand corrections, especially for rhythm and fingering.

## MIDI keyboard practice

- **Wait mode:** playback pauses until the right notes are played.
- **Feedback:** shows missed, wrong and late notes, one stem at a time.

## Version 1 and later

| Area | Version 1 | Later |
| --- | --- | --- |
| Practice | Named loops, one-hand MIDI practice, tuner, scales for soloing over each section | Section suggestions, record and compare, singer pitch feedback, drum grooves, ear training from your songs |
| Guitar and bass | Tabs, chord diagrams, simplified chords, capo and alternate tunings |  |
| Songs | Correct chords, beats and section names; playlists; auto-scrolling lyrics and chord chart | Import MIDI or MusicXML, share projects without audio, rearrange song sections |
| Export | Chord charts, then MIDI, backing track without your part | Stems (optional) |
| Look | Dark theme |  |

Quality and reliability:

- **Version 1:** fast or best-quality analysis, undo and redo, and offline use after setup.
- **Later:** adding many songs by drag and drop, a storage manager for stems and models, and project backup and restore.

## Proposed tech stack

- **Interface:** Tauri with a web front end.
- **Playback and MIDI input:** Rust, with Signalsmith Stretch for pitch and speed.
- **Models:** a separate Python process, with all models downloaded during setup, so the app then works offline.
- **Scores:** MusicXML export, shown with Verovio.

## Build order

1. Test the pipeline on a few songs from the command line.
2. Player with stems, speed, transpose and loop.
3. Chords, beats, metronome and count-in.
4. Piano roll and MIDI keyboard practice.
5. Sheet music and tabs.
6. Installers for Windows and Linux.

## Risks

- **Accuracy:** transcription and chords will have errors, so editing matters. Removing guitar or piano needs Demucs’s six-stem model, and its piano stem is weak.
- **Licensing:** The chosen tools are published under permissive licences, but check the terms for each model’s weights before release. Users need rights to the music they load.
- **Size and hardware:** Demucs and All-In-One are likely to be slow without an NVIDIA GPU.
- **Packaging:** shipping Python and GPU libraries on two systems needs early testing.

## Open questions

- What processor should the 8 GB minimum computer be assumed to have?
