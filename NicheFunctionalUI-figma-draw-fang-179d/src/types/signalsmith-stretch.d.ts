/* Type declarations for signalsmith-stretch (the package ships no .d.ts).
   Surface follows its README: an AudioWorkletNode with scheduling extras. */

declare module "signalsmith-stretch" {
  export type StretchSchedule = {
    /** AudioContext time for this change (the node compensates its own latency). */
    output?: number;
    /** Processing audio? */
    active?: boolean;
    /** Position in the input buffer, seconds. */
    input?: number;
    /** Playback rate (0.5 == half speed). 1 == original speed. */
    rate?: number;
    /** Pitch shift in semitones. */
    semitones?: number;
    tonalityHz?: number;
    formantSemitones?: number;
    formantCompensation?: boolean;
    formantBaseHz?: number;
    /** Auto-loop region in input seconds; disabled when both are equal. */
    loopStart?: number;
    loopEnd?: number;
  };

  export type StretchNode = AudioWorkletNode & {
    /** Latest reported input-buffer position (seconds), via message updates. */
    inputTime: number;
    schedule(obj: StretchSchedule): Promise<unknown>;
    start(when?: number | StretchSchedule, offset?: number, duration?: number, rate?: number, semitones?: number): Promise<unknown>;
    stop(when?: number): Promise<unknown>;
    /** Append channels of audio to the node's internal buffer; returns new end time. */
    addBuffers(channels: Float32Array[], transfer?: ArrayBuffer[]): Promise<number>;
    /** Drop all (or before `toSeconds`) buffered input. */
    dropBuffers(toSeconds?: number): Promise<{ start: number; end: number }>;
    /** Total live-mode latency in seconds (input + output latency). */
    latency(): Promise<number>;
    configure(config: Record<string, unknown>): Promise<unknown>;
    setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): Promise<unknown>;
  };

  export default function SignalsmithStretch(audioContext: AudioContext, options?: Record<string, unknown>): Promise<StretchNode>;
}
