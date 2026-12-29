import { useRef, useState } from "react";
import { loadSettings, saveSettings, type Settings as Prefs } from "./settings";

export type Track = {
  id: number; title: string; artist: string; key: string; bpm: number;
  progress: number; source: string; practised: string;
};

const hue = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

export function Cover({ t, size = 56 }: { t: Track; size?: number }) {
  const h = hue(t.title);
  return (
    <div className="cover" style={{ width: size, height: size, background: `linear-gradient(145deg, hsl(${h} 80% 62%), hsl(${(h + 70) % 360} 75% 38%))` }}>
      <svg viewBox="0 0 40 40" width="60%" height="60%" fill="none" stroke="rgba(255,255,255,.85)" strokeWidth="2.4" strokeLinecap="round">
        {[6, 12, 18, 24, 30, 36].map((x, i) => <path key={x} d={`M${x} ${20 - ((h * (i + 3)) % 14 + 3)}v${2 * ((h * (i + 3)) % 14 + 3)}`} />)}
      </svg>
    </div>
  );
}

const ready = (t: Track) => t.progress >= 100;
const Badge = ({ t }: { t: Track }) => (ready(t) ? <span className="badge ok">Ready</span> : <span className="badge run">Analysing {Math.floor(t.progress)}%</span>);

export function Home({ tracks, onOpen, onImport, goLibrary }: {
  tracks: Track[]; onOpen: (t: Track, s?: { loop?: { a: number; b: number }; speed?: number }) => void; onImport: () => void; goLibrary: () => void;
}) {
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = tracks.find(ready)!;
  const week = [12, 30, 0, 24, 41, 18, 24];
  const days = ["M", "T", "W", "T", "F", "S", "S"];
  return (
    <div className="screen home">
      <h1>{hello}</h1>
      <div className="home-grid">
        <section className="glass hero">
          <div className="eyebrow">Continue practising</div>
          <div className="hero-main">
            <Cover t={first} size={88} />
            <div>
              <h2>{first.title}</h2>
              <p>Chorus loop · bars 13–20 · 80% speed</p>
              <p className="dim">Last practised {first.practised}</p>
            </div>
          </div>
          <div className="row">
            <button className="pill primary" onClick={() => onOpen(first, { loop: { a: 12, b: 19 }, speed: 80 })}>Resume loop</button>
            <button className="pill" onClick={() => onOpen(first)}>Open song</button>
          </div>
        </section>

        <section className="glass week">
          <div className="eyebrow">This week</div>
          <div className="big-stat"><b>149</b><span>minutes</span></div>
          <div className="bars">
            {week.map((m, i) => (
              <div key={i} className={i === 6 ? "today" : ""}>
                <i style={{ height: `${Math.max(4, (m / 45) * 100)}%` }} /><span>{days[i]}</span>
              </div>
            ))}
          </div>
          <p className="dim">Sample figures. Practice time will be tracked once real sessions are logged.</p>
        </section>

        <section className="glass quick">
          <div className="eyebrow">Start</div>
          <button className="tile" onClick={onImport}><b>Add a song</b><span>Local file or direct audio link</span></button>
          <button className="tile" onClick={goLibrary}><b>Browse library</b><span>{tracks.length} songs</span></button>
        </section>
      </div>

      <div className="section-head"><h3>Recent</h3><button className="link" onClick={goLibrary}>See all</button></div>
      <div className="shelf">
        {tracks.slice(0, 5).map((t) => (
          <button key={t.id} className="glass card" disabled={!ready(t)} onClick={() => onOpen(t)}>
            <Cover t={t} size={120} />
            <b>{t.title}</b><span>{t.key} · {t.bpm} bpm</span><Badge t={t} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function Library({ tracks, onOpen, onImport }: { tracks: Track[]; onOpen: (t: Track) => void; onImport: () => void }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState<"all" | "ready" | "busy">("all");
  const list = tracks.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q.toLowerCase()) &&
    (f === "all" || (f === "ready" ? ready(t) : !ready(t))));
  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Library</h1>
        <button className="pill primary" onClick={onImport}>Add song</button>
      </div>
      <div className="row toolbar">
        <input className="glass-input" placeholder="Search songs" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg glass">
          {(["all", "ready", "busy"] as const).map((k) => (
            <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{k === "all" ? "All" : k === "ready" ? "Ready" : "Analysing"}</button>
          ))}
        </div>
      </div>
      <div className="glass list">
        {list.map((t) => (
          <button key={t.id} className="item" disabled={!ready(t)} onClick={() => onOpen(t)}>
            <Cover t={t} />
            <div className="meta"><b>{t.title}</b><span>{t.artist} · from {t.source}</span></div>
            <span className="kb2">{t.key}<em>{t.bpm} bpm</em></span>
            {ready(t) ? <span className="badge ok">Ready</span> : (
              <span className="prog"><i style={{ width: `${t.progress}%` }} /><em>{Math.floor(t.progress)}%</em></span>
            )}
          </button>
        ))}
        {!list.length && <p className="empty">No songs match.</p>}
      </div>
    </div>
  );
}

export function Settings() {
  const [s, setS] = useState<Prefs>(loadSettings);
  const set = (p: Partial<Prefs>) => { const n = { ...s, ...p }; setS(n); saveSettings(n); };
  const Toggle = ({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) => (
    <button role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? "on" : ""}`} onClick={onClick}><i /></button>
  );
  return (
    <div className="screen narrow">
      <h1>Settings</h1>
      <h4>Analysis</h4>
      <div className="glass group">
        <div className="line"><div><b>Processor</b><span>Light runs on the CPU. GPU needs an NVIDIA card.</span></div>
          <div className="seg glass">{(["light", "gpu"] as const).map((m) => <button key={m} className={s.mode === m ? "on" : ""} onClick={() => set({ mode: m })}>{m === "light" ? "Light" : "GPU"}</button>)}</div></div>
        <div className="line"><div><b>Quality</b><span>Best quality is slower, especially without a GPU.</span></div>
          <div className="seg glass">{(["fast", "best"] as const).map((m) => <button key={m} className={s.quality === m ? "on" : ""} onClick={() => set({ quality: m })}>{m === "fast" ? "Fast" : "Best"}</button>)}</div></div>
      </div>
      <h4>Practice</h4>
      <div className="glass group">
        <div className="line"><div><b>Count-in before playback</b><span>Four clicks at the chosen speed.</span></div><Toggle on={s.countIn} label="Count-in" onClick={() => set({ countIn: !s.countIn })} /></div>
        <div className="line"><div><b>Connect MIDI keyboard when a song opens</b><span>Your browser or system will ask for permission.</span></div><Toggle on={s.midiAuto} label="Auto connect MIDI" onClick={() => set({ midiAuto: !s.midiAuto })} /></div>
      </div>
      <h4>Models</h4>
      <div className="glass group">
        {[["Demucs", "Stems"], ["Basic Pitch", "Notes"], ["Beat This!", "Beats"], ["BTC", "Chords"], ["All-In-One", "Sections"], ["Whisper small", "Lyrics"]].map(([n, j]) => (
          <div className="line" key={n}><div><b>{n}</b><span>{j}</span></div><span className="badge ok">Downloaded</span></div>
        ))}
      </div>
      <p className="dim foot">Everything runs offline after setup. You need the rights to any music you load.</p>
    </div>
  );
}

export function ImportSheet({ onClose, onAdd }: { onClose: () => void; onAdd: (title: string, source: string) => void }) {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const OK = /\.(mp3|wav|flac|ogg|m4a)$/i;
  const pick = (files: FileList | null) => {
    if (!files) return;
    const f = [...files].find((x) => OK.test(x.name));
    if (!f) return setErr("Use MP3, WAV, FLAC, OGG or M4A files.");
    onAdd(f.name.replace(OK, "").replace(/[_-]+/g, " "), "file");
  };
  const link = () => {
    let u: URL;
    try { u = new URL(url.trim()); } catch { return setErr("That is not a valid link."); }
    if (/youtube|youtu\.be|spotify/i.test(u.hostname)) return setErr("Streaming sites are not supported. Use a direct link to an audio file.");
    if (!OK.test(u.pathname)) return setErr("The link must end in .mp3, .wav, .flac, .ogg or .m4a.");
    onAdd(decodeURIComponent(u.pathname.split("/").pop()!).replace(OK, "").replace(/[_-]+/g, " "), "link");
  };
  return (
    <div className="scrim" onClick={onClose}>
      <div className="glass sheet" role="dialog" aria-label="Add a song" onClick={(e) => e.stopPropagation()}>
        <div className="screen-head"><h2>Add a song</h2><button className="pill" onClick={onClose}>Cancel</button></div>
        <div className={`drop ${drag ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files); }}>
          <b>Drop an audio file</b><span>MP3, WAV, FLAC, OGG or M4A</span>
          <button className="pill" onClick={() => file.current?.click()}>Choose file</button>
          <input ref={file} type="file" accept=".mp3,.wav,.flac,.ogg,.m4a,audio/*" hidden onChange={(e) => pick(e.target.files)} />
        </div>
        <div className="or">or</div>
        <div className="row">
          <input className="glass-input" placeholder="https://example.com/song.mp3" value={url} onChange={(e) => { setUrl(e.target.value); setErr(""); }} onKeyDown={(e) => e.key === "Enter" && link()} />
          <button className="pill primary" onClick={link} disabled={!url.trim()}>Add</button>
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        <p className="dim">Links to YouTube or Spotify are left out because downloading from them breaks their terms.</p>
      </div>
    </div>
  );
}
