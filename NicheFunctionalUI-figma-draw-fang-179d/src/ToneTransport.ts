import * as Tone from "tone";

/**
 * Tone.js transport wrapper: the sample-accurate position clock the whole
 * player is driven from. Positions are in *song seconds* (not beats), so a
 * song whose tempo drifts still maps onto its detected beats — Project.tsx
 * converts between seconds and beats through the beat map. The AudioContext
 * is shared with the stretch engine and the synth Engine, so there is exactly
 * one audio clock.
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
    this.bpm = bpm;
  }

  /** Set the song tempo. Positions are in song seconds, so the clock is unaffected. */
  setBpm(bpm: number) {
    this.bpm = Math.max(1, bpm);
  }

  /** Set the playback speed, keeping the song position if the transport is running. */
  setSpeed(pct: number) {
    const next = Math.max(1, pct);
    if (next === this.speed) return;
    const sec = this.getPositionSec();
    this.speed = next;
    if (this.isRunning()) this.restartAt(sec);
  }

  /** Tone's untimed calls run on its "now", which is 100 ms ahead of the audio
      clock (its lookahead) — an untimed stop() right after a start scheduled on
      the raw clock would land *after* it and kill it. So every call here passes
      an explicit AudioContext time. */
  private isRunning() {
    return Tone.getTransport().state === "started";
  }

  /** Stop and start in the same instant at a song position: applies at once,
      unlike the `seconds` setter (which also takes effect one lookahead later). */
  private restartAt(fromSec: number) {
    const transport = Tone.getTransport();
    const now = this.ctx!.currentTime;
    transport.stop(now);
    transport.start(now, fromSec / (this.speed / 100));
  }

  /** Start transport from a song position (seconds) at a context time. The
      caller owns `at` so the count-in clicks and the first scheduled beats
      share one base. */
  async start(fromSec = 0, at?: number) {
    if (!this.ctx) return;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    const transport = Tone.getTransport();
    transport.stop(this.ctx.currentTime);
    transport.start(at ?? this.ctx.currentTime, fromSec / (this.speed / 100));
    this.status = "started";
  }

  /** Drop a scheduled start (paused during the count-in) without firing onStop. */
  cancelStart() {
    Tone.getTransport().stop(this.ctx?.currentTime);
    this.status = "stopped";
  }

  /** Stop transport and reset the position. */
  stop() {
    Tone.getTransport().stop(this.ctx?.currentTime);
    this.status = "stopped";
    this.callbacks?.onStop();
  }

  /** Pause transport, keeping the position. */
  pause() {
    Tone.getTransport().pause(this.ctx?.currentTime);
    this.status = "stopped";
  }

  /** Seek to a song position (seconds) while running. */
  seek(sec: number) {
    this.restartAt(sec);
  }

  /** Current transport position in song seconds, at the real audio time.
      `transport.seconds` is evaluated at Tone's "now" — the audio clock plus
      its lookahead — which would keep the playhead 100 ms ahead of the sound. */
  getPositionSec(): number {
    const wall = Tone.getTransport().seconds - Tone.getContext().lookAhead;
    return Math.max(0, (wall * this.speed) / 100);
  }

  /** Detected beat times, if analysis provided them. */
  get detectedBeatTimes(): number[] | null {
    return this.beatTimes;
  }

  getStatus(): ToneTransportStatus { return this.status; }

  /** Clean up. */
  dispose() {
    Tone.getTransport().stop(this.ctx?.currentTime);
    this.ctx = null;
    this.status = "idle";
  }
}
