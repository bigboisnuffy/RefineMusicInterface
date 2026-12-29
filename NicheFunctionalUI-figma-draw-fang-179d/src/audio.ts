import { midiFreq } from "./theory";

export type StemId = "drums" | "bass" | "guitar" | "keys" | "vocals" | "other";

/** Tiny synth that stands in for separated stems in this prototype. */
export class Engine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  buses = {} as Record<StemId, GainNode>;
  noise!: AudioBuffer;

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
  }

  piano(midi: number) {
    this.init();
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    g.connect(this.master);
    this.tone(g, midi, 0.9, "triangle", 0.35);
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

  /* ---- decoded audio buffers (real analysis results) ---- */
  mixBuf: AudioBuffer | null = null;
  stemBufs: Partial<Record<StemId, AudioBuffer>> = {};
  private bufSources = new Set<AudioBufferSourceNode>();

  setMixBuffer(b: AudioBuffer | null) { this.mixBuf = b; }
  setStemBuffer(id: StemId, b: AudioBuffer | null) {
    if (b) this.stemBufs[id] = b; else delete this.stemBufs[id];
  }
  hasStemBuffers() { return Object.keys(this.stemBufs).length > 0; }

  /** Schedule a stretch of an AudioBuffer at an absolute AudioContext time. */
  startBuffer(buf: AudioBuffer, when: number, offset: number, dur: number, dest: AudioNode, rate = 1) {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    s.connect(dest);
    s.start(when, Math.max(0, offset), Math.max(0.01, dur));
    this.bufSources.add(s);
    s.onended = () => this.bufSources.delete(s);
    return s;
  }

  stopBuffers() {
    for (const s of [...this.bufSources]) { try { s.stop(); } catch { /* already ended */ } }
    this.bufSources.clear();
  }

  setBufferRate(rate: number) {
    for (const s of this.bufSources) s.playbackRate.value = rate;
  }

  dispose() {
    if (!this.ctx) return;
    this.stopBuffers();
    try { void this.ctx.close(); } catch { /* already closed */ }
    this.ctx = null;
  }
}
