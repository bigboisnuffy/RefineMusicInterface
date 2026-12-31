import { chordBass, chordTones, midiFreq } from "./theory";

export type StemId = "drums" | "bass" | "guitar" | "keys" | "vocals" | "other";

/** Tiny synth that stands in for separated stems in this prototype. */
export class Engine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  buses = {} as Record<StemId, GainNode>;
  noise!: AudioBuffer;
  // Voices queued ahead on the audio clock; dropped when the schedule is re-anchored.
  private queued = new Set<{ src: AudioScheduledSourceNode; gain: GainNode }>();

  private track(src: AudioScheduledSourceNode, gain: GainNode, until: number) {
    const v = { src, gain };
    this.queued.add(v);
    src.onended = () => this.queued.delete(v);
    // Safety net in case onended never fires.
    window.setTimeout(() => this.queued.delete(v), (until - (this.ctx?.currentTime ?? 0)) * 1000 + 500);
  }

  /** Silence every queued voice now (pause, seek, schedule re-anchor). */
  cancelScheduled() {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const { src, gain } of this.queued) {
      try {
        gain.gain.cancelScheduledValues(ctx.currentTime);
        gain.gain.setValueAtTime(0, ctx.currentTime);
        src.stop();
      } catch { /* already stopped */ }
    }
    this.queued.clear();
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(ctx.destination);
    (["drums", "bass", "guitar", "keys", "vocals", "other"] as StemId[]).forEach((id) => {
      const g = ctx.createGain();
      g.connect(this.master);
      this.buses[id] = g;
    });
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  setStem(id: StemId, v: number) {
    if (this.ctx) this.buses[id].gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  tone(dest: AudioNode, midi: number, dur: number, type: OscillatorType, vol: number, delay = 0, at?: number) {
    const ctx = this.ctx!;
    const t = (at ?? ctx.currentTime) + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = midiFreq(midi);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.08, dur));
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    this.track(o, g, t + dur + 0.05);
  }

  click(accent: boolean, at?: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = at ?? ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1600 : 1000;
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.06);
    this.track(o, g, t + 0.06);
  }

  drum(kind: "kick" | "snare" | "hat", at?: number) {
    const ctx = this.ctx!;
    const t = at ?? ctx.currentTime;
    const dest = this.buses.drums;
    if (kind === "kick") {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(140, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
      g.gain.setValueAtTime(0.9, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g).connect(dest);
      o.start(t);
      o.stop(t + 0.22);
      this.track(o, g, t + 0.22);
      return;
    }
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = kind === "hat" ? 7000 : 1500;
    const g = ctx.createGain();
    const len = kind === "hat" ? 0.04 : 0.14;
    g.gain.setValueAtTime(kind === "hat" ? 0.2 : 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(dest);
    s.start(t);
    s.stop(t + len + 0.02);
    this.track(s, g, t + len + 0.02);
  }

  piano(midi: number) {
    this.init();
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    g.connect(this.master);
    this.tone(g, midi, 0.9, "triangle", 0.35);
  }

  /** Preview any chord symbol — chord tones plus the bass note. Used by chord
      charts for instruments that have no strum (piano, bass, ukulele). */
  playChord(name: string) {
    this.init();
    const pcs = chordTones(name);
    if (!pcs.length) return;
    const g = this.ctx!.createGain();
    g.gain.value = 0.7;
    g.connect(this.master);
    pcs.forEach((pc, i) => this.tone(g, 60 + pc, 1.6, "triangle", 0.15, i * 0.03));
    this.tone(g, 48 + chordBass(name), 1.9, "sine", 0.2);
  }

  /** Strum a guitar chord voicing (low E → high e fret array, -1 = muted). */
  strum(frets: number[]) {
    this.init();
    const open = [40, 45, 50, 55, 59, 64];
    const dest = this.buses.guitar ?? this.master;
    let delay = 0;
    for (let s = 0; s < 6; s++) {
      const f = frets[s];
      if (f === undefined || f < 0) continue;
      this.tone(dest, open[s] + f, 1.35, "triangle", 0.22, delay);
      this.tone(dest, open[s] + f, 0.65, "sawtooth", 0.03, delay);
      delay += 0.026;
    }
  }

  /* ---- decoded audio buffers (real analysis results) ----
     Playback of these goes through the Signalsmith Stretch nodes (src/stretch.ts)
     so speed changes keep pitch. Buffer sources with playbackRate are gone. */
  mixBuf: AudioBuffer | null = null;
  stemBufs: Partial<Record<StemId, AudioBuffer>> = {};

  setMixBuffer(b: AudioBuffer | null) { this.mixBuf = b; }
  setStemBuffer(id: StemId, b: AudioBuffer | null) {
    if (b) this.stemBufs[id] = b; else delete this.stemBufs[id];
  }
  hasStemBuffers() { return Object.keys(this.stemBufs).length > 0; }

  dispose() {
    if (!this.ctx) return;
    try { void this.ctx.close(); } catch { /* already closed */ }
    this.ctx = null;
  }
}
