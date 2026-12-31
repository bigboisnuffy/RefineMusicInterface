import * as Tone from "tone";

/**
 * Tone.js transport wrapper: the sample-accurate position clock the whole
 * player is driven from. The AudioContext is shared with the stretch engine
 * and the synth Engine, so there is exactly one audio clock.
 *
 * Deliberately nothing else lives here: metronome clicks, count-in, the demo
 * backing and the loop wrap are all scheduled by Project.tsx on this clock
 * (engine clicks + the lookahead scheduler) or handled by the stretch nodes.
 * `onStop` is the only callback because it is the only event that fires here.
 */

export type ToneTransportStatus = "idle" | "starting" | "started" | "stopped";

export interface ToneTransportCallbacks {
  onStop: () => void;
}

export class ToneTransport {
  private ctx: AudioContext | null = null;
  private callbacks: ToneTransportCallbacks | null = null;
  private status: ToneTransportStatus = "idle";
  private beatTimes: number[] | null = null; // detected beat times in seconds
  private bpm = 120;
  private speed = 100; // percentage

  /** Attach to the shared AudioContext (no-op re-init while running). */
  init(ctx: AudioContext) {
    if (this.ctx === ctx && this.status !== "idle") return;
    this.ctx = ctx;
    Tone.setContext(ctx as unknown as AudioContext);
    this.status = "started";
  }

  setCallbacks(cb: ToneTransportCallbacks) {
    this.callbacks = cb;
  }

  /** Set detected beat times (from analysis) — kept for diagnostics/timing. */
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
    const running = Tone.getTransport().state === "started";
    const beat = running ? this.getPositionBeats() : 0;
    this.bpm = next;
    if (running) Tone.getTransport().seconds = beat * this.secondsPerBeat();
  }

  setSpeed(pct: number) {
    const next = Math.max(1, pct);
    if (next === this.speed) return;
    const running = Tone.getTransport().state === "started";
    const beat = running ? this.getPositionBeats() : 0;
    this.speed = next;
    if (running) Tone.getTransport().seconds = beat * this.secondsPerBeat();
  }

  /** Start transport from a beat position, optionally after a count-in delay. */
  async start(fromBeat = 0, delaySeconds = 0) {
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    const transport = Tone.getTransport();
    transport.stop();
    transport.start(delaySeconds > 0 ? `+${delaySeconds}` : undefined, fromBeat * this.secondsPerBeat());
    this.status = "started";
  }

  /** Stop transport and reset the position. */
  stop() {
    Tone.getTransport().stop();
    this.status = "stopped";
    this.callbacks?.onStop();
  }

  /** Pause transport, keeping the position. */
  pause() {
    Tone.getTransport().pause();
    this.status = "stopped";
  }

  /** Seek to a beat position. */
  seek(beat: number) {
    // getPositionBeats() scales transport seconds by tempo and speed, so store
    // the real-time equivalent of the requested beat.
    Tone.getTransport().seconds = beat * this.secondsPerBeat();
  }

  /** Current transport position in beats. */
  getPositionBeats(): number {
    return (Tone.getTransport().seconds * this.bpm * this.speed) / 6000;
  }

  /** Detected beat times, if analysis provided them. */
  get detectedBeatTimes(): number[] | null {
    return this.beatTimes;
  }

  getStatus(): ToneTransportStatus { return this.status; }

  /** Clean up. */
  dispose() {
    Tone.getTransport().stop();
    this.ctx = null;
    this.status = "idle";
  }
}
