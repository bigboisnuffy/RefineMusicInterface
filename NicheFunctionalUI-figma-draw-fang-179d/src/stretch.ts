import SignalsmithStretch, { type StretchNode, type StretchSchedule } from "signalsmith-stretch";
import type { StemId } from "./audio";

/* Real-audio time stretching + pitch shifting (Signalsmith Stretch, WASM/AudioWorklet).
   One AudioWorklet node per voice (the mix, or each separated stem). Speed keeps
   pitch; transpose changes pitch without changing speed; drums are never
   transposed (their node always gets semitones 0). */

export type StretchStatus = "idle" | "loading" | "ready" | "error";

export type VoiceId = "mix" | StemId;

type Voice = { node: StretchNode; dest: AudioNode; loaded: boolean };

export class StretchEngine {
  status: StretchStatus = "idle";
  error: string | null = null;
  latencySec = 0; // node's own latency (input + output), seconds
  private ctx: AudioContext | null = null;
  private modulePromise: Promise<void> | null = null;
  private voices = new Map<VoiceId, Voice>();

  /** Create the shared worklet module + register this context. Resolves when
      usable, or sets status="error" (never throws — callers check status). */
  init(ctx: AudioContext, opts?: { quality?: "default" | "cheaper"; blockMs?: number; splitComputation?: boolean }): Promise<void> {
    if (this.ctx === ctx && (this.status === "ready" || this.modulePromise)) {
      return this.modulePromise ?? Promise.resolve();
    }
    this.ctx = ctx;
    this.status = "loading";
    this.error = null;
    this.modulePromise = (async () => {
      try {
        // Use "cheaper" preset for ~3x faster processing with minimal quality loss
        const preset = opts?.quality ?? "cheaper";
        const probe = await SignalsmithStretch(ctx, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        // Configure for real-time performance: smaller blocks, split computation
        await probe.configure({
          preset,
          blockMs: opts?.blockMs ?? 60,
          intervalMs: (opts?.blockMs ?? 60) / 4,
          splitComputation: opts?.splitComputation ?? true,
        });
        this.latencySec = (await probe.latency()) || 0;
        await probe.stop();
        probe.disconnect();
        this.status = "ready";
      } catch (e) {
        this.status = "error";
        this.error = e instanceof Error ? e.message : String(e);
      } finally {
        this.modulePromise = null;
      }
    })();
    return this.modulePromise;
  }

  /** (Re)load one voice with an AudioBuffer's content. Creates the node lazily. */
  async setBuffer(id: VoiceId, buf: AudioBuffer, dest: AudioNode): Promise<void> {
    if (!this.ctx) throw new Error("stretch engine not initialised");
    await this.init(this.ctx);
    if (this.status !== "ready") throw new Error(this.error ?? "stretch engine failed to load");
    let v = this.voices.get(id);
    if (!v) {
      const node = await SignalsmithStretch(this.ctx);
      node.connect(dest);
      v = { node, dest, loaded: false };
      this.voices.set(id, v);
    } else if (v.dest !== dest) {
      v.node.disconnect();
      v.node.connect(dest);
      v.dest = dest;
    }
    if (v.loaded) await v.node.dropBuffers();
    const chans: Float32Array[] = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c).slice());
    await v.node.addBuffers(chans);
    v.loaded = true;
  }

  /** Unload a voice's audio (keeps the node for reuse). */
  async clearBuffer(id: VoiceId) {
    const v = this.voices.get(id);
    if (v && v.loaded) {
      await v.node.dropBuffers();
      v.loaded = false;
    }
  }

  /** True once at least one voice holds audio. */
  hasAudio() {
    for (const v of this.voices.values()) if (v.loaded) return true;
    return false;
  }

  /** Latest reported input position (seconds) of a voice's buffer. */
  inputTime(id: VoiceId) {
    return this.voices.get(id)?.node.inputTime ?? 0;
  }

  /** Latest reported input position of the first loaded voice (they all share
      one schedule, so any one of them reports the transport position). */
  primaryInputTime() {
    for (const v of this.voices.values()) if (v.loaded) return v.node.inputTime;
    return 0;
  }

  /** Unload every voice's audio (new song / analysis reset). */
  async clearAll() {
    for (const id of [...this.voices.keys()]) await this.clearBuffer(id);
  }

  /** Ask nodes to report inputTime more often (seconds between updates). */
  async setUpdateInterval(seconds: number) {
    for (const v of this.voices.values()) await v.node.setUpdateInterval(seconds);
  }

  /** Apply one schedule entry to every loaded voice. Drums never transpose. */
  async scheduleAll(obj: StretchSchedule & { ids?: VoiceId[] }) {
    const { ids, ...entry } = obj;
    for (const [id, v] of this.voices) {
      if (!v.loaded) continue;
      if (ids && !ids.includes(id)) continue;
      const semis = id === "drums" ? 0 : entry.semitones ?? 0;
      await v.node.schedule({ ...entry, semitones: semis });
    }
  }

  /** Stop all voices (silence after the node's own latency). */
  async stopAll(when?: number) {
    for (const v of this.voices.values()) {
      if (!v.loaded) continue;
      try { await v.node.stop(when); } catch { /* node may not be started */ }
    }
  }

  /** Disconnect and forget every node (context teardown / project switch). */
  dispose() {
    for (const v of this.voices.values()) {
      try { v.node.disconnect(); } catch { /* already gone */ }
    }
    this.voices.clear();
    this.status = "idle";
    this.error = null;
    this.ctx = null;
    this.modulePromise = null;
  }
}
