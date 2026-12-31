import * as Tone from "tone";
import type { StemId } from "./audio";
import { Engine } from "./audio";

/**
 * Tone.js transport wrapper that shares the AudioContext with the stretch engine.
 * Provides: metronome, count-in, looping, demo backing (synth).
 * Uses detected beat times for tempo following (not fixed BPM).
 */

export type ToneTransportStatus = "idle" | "starting" | "started" | "stopped";

export interface ToneTransportCallbacks {
  onBeat: (beat: number, time: number) => void;
  onCountIn: (count: number, time: number) => void;
  onLoop: (loopStart: number, loopEnd: number) => void;
  onStop: () => void;
}

interface MetronomeEvent { accent: boolean; }
interface CountInEvent { count: number; }

export class ToneTransport {
  private ctx: AudioContext | null = null;
  private callbacks: ToneTransportCallbacks | null = null;
  private status: ToneTransportStatus = "idle";
  private countInActive = false;
  private countInCount = 0;
  private lastBeat = -1;
  private loopEnabled = false;
  private loopStartBeat = 0;
  private loopEndBeat = 0;
  private beatTimes: number[] | null = null; // detected beat times in seconds
  private bpm = 120;
  private speed = 100; // percentage
  private metronomeEnabled = false;
  private countInEnabled = false;
  private midiPlaybackEnabled = false;

  // Tone.js parts
  private metronomePart: Tone.Part<MetronomeEvent> | null = null;
  private countInPart: Tone.Part<CountInEvent> | null = null;
  private synthParts: Map<string, Tone.Part> = new Map();

  // Demo synth instruments (shared with Engine for consistency)
  private kick: Tone.MembraneSynth | null = null;
  private snare: Tone.NoiseSynth | null = null;
  private hihat: Tone.NoiseSynth | null = null;
  private bass: Tone.MonoSynth | null = null;
  private keys: Tone.PolySynth | null = null;
  private guitar: Tone.PolySynth | null = null;

  /** Initialize with the shared AudioContext from Engine. */
  init(ctx: AudioContext, engine: Engine) {
    if (this.ctx === ctx && this.status !== "idle") return;
    this.ctx = ctx;
    Tone.setContext(ctx);
    this.status = "starting";

    // Create metronome click
    this.metronomePart = new Tone.Part((time, value: { accent: boolean }) => {
      if (this.metronomeEnabled && this.callbacks) {
        this.callbacks.onCountIn(value.accent ? 0 : 1, time);
      }
    }, [] as Array<{ time: number; accent: boolean }>).start(0);

    // Count-in: 4 clicks
    this.countInPart = new Tone.Part((time, value: { count: number }) => {
      if (this.countInActive && this.callbacks) {
        this.callbacks.onCountIn(value.count, time);
      }
    }, [] as Array<{ time: number; count: number }>).start(0);

    // Demo synth instruments
    this.kick = new Tone.MembraneSynth({
      pitchDecay: 0.05, octaves: 10, oscillator: { type: "sine" }, envelope: { attack: 0.001, decay: 0.4, sustain: 0.01, release: 1.4 },
    }).toDestination();
    this.snare = new Tone.NoiseSynth({
      noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.1 },
    }).toDestination();
    this.hihat = new Tone.NoiseSynth({
      noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.02 },
    }).toDestination();
    this.bass = new Tone.MonoSynth({
      oscillator: { type: "sine" }, envelope: { attack: 0.005, decay: 0.1, sustain: 0.5, release: 1 }, filter: { type: "lowpass", frequency: 200 },
    }).toDestination();
    this.keys = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "triangle" }, envelope: { attack: 0.01, decay: 0.3, sustain: 0.4, release: 1 }, detune: 0,
    }).toDestination();
    this.guitar = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "sawtooth" }, envelope: { attack: 0.001, decay: 0.5, sustain: 0.1, release: 0.5 }, detune: 0,
    }).toDestination();

    // Route through engine's stem buses so mixer works
    if (engine.ctx === ctx) {
      this.kick.connect(engine.buses.drums);
      this.snare.connect(engine.buses.drums);
      this.hihat.connect(engine.buses.drums);
      this.bass.connect(engine.buses.bass);
      this.keys.connect(engine.buses.keys);
      this.guitar.connect(engine.buses.guitar);
    }

    this.status = "started";
  }

  setCallbacks(cb: ToneTransportCallbacks) {
    this.callbacks = cb;
  }

  /** Set detected beat times (from analysis) for tempo following. */
  setBeatTimes(times: number[], bpm: number) {
    this.beatTimes = times;
    this.setBpm(bpm);
  }

  /** Real seconds per beat at the current tempo and playback speed. */
  private secondsPerBeat() {
    return 60 / (this.bpm * (this.speed / 100));
  }

  /** Set the song tempo. Keeps the current beat if the transport is running. */
  setBpm(bpm: number) {
    const next = Math.max(1, bpm);
    if (next === this.bpm) return;
    const running = Tone.Transport.state === "started";
    const beat = running ? this.getPositionBeats() : 0;
    this.bpm = next;
    if (running) Tone.Transport.seconds = beat * this.secondsPerBeat();
  }

  setSpeed(pct: number) {
    const next = Math.max(1, pct);
    if (next === this.speed) return;
    const running = Tone.Transport.state === "started";
    const beat = running ? this.getPositionBeats() : 0;
    this.speed = next;
    if (running) Tone.Transport.seconds = beat * this.secondsPerBeat();
  }
  setMetronome(on: boolean) { this.metronomeEnabled = on; }
  setCountIn(on: boolean) { this.countInEnabled = on; }
  setMidiPlayback(on: boolean) { this.midiPlaybackEnabled = on; }
  setLoop(on: boolean, startBeat: number, endBeat: number) {
    this.loopEnabled = on;
    this.loopStartBeat = startBeat;
    this.loopEndBeat = endBeat;
  }

  /** Start transport from a given beat position. */
  async start(fromBeat = 0) {
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    // Position the transport at the requested beat, then start it now. Passing
    // a beat-derived time to start() would schedule it in the future instead.
    Tone.Transport.stop();
    Tone.Transport.seconds = fromBeat * this.secondsPerBeat();
    Tone.Transport.start();
    this.scheduleMetronome();
    this.scheduleCountIn();
    this.scheduleSynthBacking();
    this.status = "started";
  }

  /** Stop transport. */
  stop() {
    Tone.Transport.stop();
    this.status = "stopped";
    this.countInActive = false;
    this.countInCount = 0;
    if (this.callbacks) this.callbacks.onStop();
  }

  /** Pause transport. */
  pause() {
    Tone.Transport.pause();
    this.status = "stopped";
  }

  /** Seek to a beat position. */
  seek(beat: number) {
    // getPositionBeats() scales transport seconds by tempo and speed, so store
    // the real-time equivalent of the requested beat.
    Tone.Transport.seconds = beat * this.secondsPerBeat();
    this.lastBeat = -1;
  }

  /** Convert beat index to seconds using detected beat times (with interpolation). */
  beatToSeconds(beat: number): number {
    if (!this.beatTimes || this.beatTimes.length < 2) {
      return (beat * 60) / this.bpm;
    }
    const i = Math.floor(beat);
    const f = beat - i;
    if (i >= this.beatTimes.length - 1) return this.beatTimes[this.beatTimes.length - 1];
    const a = this.beatTimes[i];
    const b = this.beatTimes[Math.min(i + 1, this.beatTimes.length - 1)];
    return a + (b - a) * f;
  }

  /** Schedule metronome clicks at each beat. */
  private scheduleMetronome() {
    if (!this.metronomePart) return;
    this.metronomePart.cancel();
    if (!this.beatTimes || !this.metronomeEnabled) return;
    for (let i = 0; i < this.beatTimes.length; i++) {
      this.metronomePart.at(this.beatTimes[i], { accent: i % 4 === 0 });
    }
  }

  /** Schedule count-in (4 clicks before start). */
  private scheduleCountIn() {
    if (!this.countInPart) return;
    this.countInPart.cancel();
    if (!this.countInEnabled || !this.beatTimes) return;
    this.countInActive = true;
    this.countInCount = 0;
    const startTime = Tone.Transport.seconds;
    const bps = this.bpm / 60;
    for (let i = 0; i < 4; i++) {
      this.countInPart.at(startTime - (4 - i) / bps, { count: i });
    }
    // End count-in after 4 clicks
    setTimeout(() => {
      this.countInActive = false;
    }, 4000 / (this.speed / 100));
  }

  /** Schedule demo synth backing following chord changes. */
  private scheduleSynthBacking() {
    if (!this.midiPlaybackEnabled) return;
    // This would be called with chord events from the chart
    // For now, the Engine handles synth backing in onBeatAt
  }

  /** Trigger a drum hit (called from Engine.onBeatAt for demo backing). */
  triggerDrum(kind: "kick" | "snare" | "hihat", time: number) {
    if (!this.midiPlaybackEnabled) return;
    if (kind === "kick") this.kick?.triggerAttackRelease("C1", "8n", time);
    else if (kind === "snare") this.snare?.triggerAttackRelease("8n", time);
    else this.hihat?.triggerAttackRelease("32n", time);
  }

  /** Trigger bass note. */
  triggerBass(note: string, duration: number, time: number) {
    if (!this.midiPlaybackEnabled) return;
    this.bass?.triggerAttackRelease(note, duration, time);
  }

  /** Trigger chord on keys. */
  triggerKeys(notes: string[], duration: number, time: number) {
    if (!this.midiPlaybackEnabled) return;
    notes.forEach((n, i) => {
      setTimeout(() => this.keys?.triggerAttackRelease(n, duration, time + i * 0.01), 0);
    });
  }

  /** Trigger guitar strum. */
  triggerGuitar(notes: string[], time: number) {
    if (!this.midiPlaybackEnabled) return;
    notes.forEach((n, i) => {
      setTimeout(() => this.guitar?.triggerAttackRelease(n, "8n", time + i * 0.01), 0);
    });
  }

  /** Get current transport position in beats. */
  getPositionBeats(): number {
    return Tone.Transport.seconds * this.bpm / 60 * (this.speed / 100);
  }

  /** Check if currently in count-in. */
  isCountInActive(): boolean { return this.countInActive; }

  /** Get current status. */
  getStatus(): ToneTransportStatus { return this.status; }

  /** Clean up. */
  dispose() {
    this.metronomePart?.dispose();
    this.countInPart?.dispose();
    this.kick?.dispose();
    this.snare?.dispose();
    this.hihat?.dispose();
    this.bass?.dispose();
    this.keys?.dispose();
    this.guitar?.dispose();
    this.synthParts.forEach(p => p.dispose());
    this.synthParts.clear();
    Tone.Transport.stop();
    this.ctx = null;
    this.status = "idle";
  }
}