import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadSettings, saveSettings, type Settings as Prefs } from "./settings";
import { Icon, Segmented, Switch, type IconName } from "./ui";

export type Track = {
  id: number;
  title: string;
  artist: string;
  key: string;
  bpm: number;
  progress: number;
  source: string;
  practised: string;
  /** True when the bundled demo chart and stems belong to this track. */
  demo?: boolean;
  /**
   * The picked audio File for local imports; the project screen runs the real
   * analysis from it. File objects cannot be JSON-serialised, so if track
   * persistence is ever added, strip `file` before saving — a reloaded track
   * just has no file and stays "Detecting" until analysed again.
   */
  file?: File;
};

const COVERS = ["#3b4d6b", "#5c4166", "#2f5b58", "#6b4a3a", "#45543d", "#4d5069", "#63434b"];
const hueOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

export function Cover({ t, size = 56 }: { t: Track; size?: number }) {
  const h = hueOf(t.title);
  const bg = COVERS[h % COVERS.length];
  return (
    <div className="cover" style={{ width: size, height: size, background: bg }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width="68%" height="68%" fill="none" stroke="rgba(255,255,255,.82)" strokeWidth="2.2" strokeLinecap="round">
        {[6, 12, 18, 24, 30, 36].map((x, i) => {
          const half = 2.5 + ((h * (i + 3)) % 11);
          return <path key={x} d={`M${x} ${20 - half}v${half * 2}`} />;
        })}
      </svg>
    </div>
  );
}

const ready = (t: Track) => t.progress >= 100;
const sourceLabel = (s: string) => (s === "link" ? "Direct link" : s === "file" ? "Local file" : s);

function Badge({ t }: { t: Track }) {
  return ready(t)
    ? <span className="badge ok"><i />Ready</span>
    : <span className="badge run"><i />Analysing {Math.floor(t.progress)}%</span>;
}

export function Home({ tracks, onOpen, onImport, goLibrary }: {
  tracks: Track[];
  onOpen: (t: Track, s?: { loop?: { a: number; b: number }; speed?: number }) => void;
  onImport: () => void;
  goLibrary: () => void;
}) {
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const date = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const first = tracks.find(ready) ?? tracks[0];
  return (
    <div className="screen home">
      <div className="page-head">
        <div>
          <p className="eyebrow">{date}</p>
          <h1>{hello}</h1>
          <p className="lede">Pick up where you left off, or shape a new practice session.</p>
        </div>
        <div className="head-chips">
          <span className="stat-chip"><b>{tracks.filter(ready).length}</b><span>ready</span></span>
          <span className="stat-chip"><b>{tracks.length}</b><span>songs</span></span>
        </div>
      </div>

      <div className="home-grid">
        <section className="card-surface hero">
          <div className="eyebrow-row"><span className="eyebrow">Continue practising</span><span className="soft-pill"><i className="dot blue" />Loop saved</span></div>
          <div className="hero-main">
            <Cover t={first} size={112} />
            <div className="hero-copy">
              <h2>{first.title}</h2>
              <p className="hero-sub">Chorus loop · bars 13–20 · 80% speed</p>
              <div className="meta-row">
                <span>{first.key}</span><i /><span>{first.bpm} bpm</span><i /><span>4/4</span>
              </div>
              <p className="dim">Last practised {first.practised}</p>
            </div>
          </div>
          <div className="hero-foot">
            <button className="btn btn-primary btn-lg" onClick={() => onOpen(first, { loop: { a: 12, b: 19 }, speed: 80 })}>
              <Icon name="play" size={13} />Resume loop
            </button>
            <button className="btn btn-secondary btn-lg" onClick={() => onOpen(first)}>Open song</button>
          </div>
        </section>

        <section className="card-surface quick">
          <button className="quick-tile" onClick={onImport}>
            <span className="tile-icon blue"><Icon name="plus" size={17} /></span>
            <span className="tile-copy"><b>Add a song</b><span>Local file or direct audio link</span></span>
            <Icon name="chevronRight" size={15} />
          </button>
          <button className="quick-tile" onClick={goLibrary}>
            <span className="tile-icon"><Icon name="library" size={17} /></span>
            <span className="tile-copy"><b>Browse library</b><span>{tracks.length} songs in your collection</span></span>
            <Icon name="chevronRight" size={15} />
          </button>
        </section>
      </div>

      <div className="section-head">
        <div><h3>Recent</h3><p className="dim">Jump back into a song</p></div>
        <button className="link-btn" onClick={goLibrary}>See all <Icon name="arrowRight" size={13} /></button>
      </div>
      <div className="shelf">
        {tracks.slice(0, 5).map((t) => (
          <button key={t.id} className="song-card" disabled={!ready(t)} onClick={() => onOpen(t)}>
            <Cover t={t} size={120} />
            <b>{t.title}</b>
            <span className="dim">{t.key} · {t.bpm} bpm</span>
            <Badge t={t} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function Library({ tracks, onOpen, onImport }: { tracks: Track[]; onOpen: (t: Track) => void; onImport: () => void }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState<"all" | "ready" | "busy">("all");
  const query = q.trim().toLowerCase();
  const list = tracks.filter((t) =>
    `${t.title} ${t.artist} ${t.key}`.toLowerCase().includes(query) &&
    (f === "all" || (f === "ready" ? ready(t) : !ready(t))),
  );
  const counts = { all: tracks.length, ready: tracks.filter(ready).length, busy: tracks.filter((t) => !ready(t)).length };
  return (
    <div className="screen library">
      <div className="page-head">
        <div>
          <p className="eyebrow">Collection</p>
          <h1>Library</h1>
          <p className="lede">{tracks.length} songs · {counts.ready} ready to practise</p>
        </div>
        <button className="btn btn-primary btn-lg" onClick={onImport}><Icon name="plus" size={15} />Add song</button>
      </div>

      <div className="toolbar">
        <label className="search-field">
          <Icon name="search" size={15} />
          <input placeholder="Search songs, artists or keys" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button className="clear-btn" onClick={() => setQ("")} aria-label="Clear search"><Icon name="x" size={12} /></button>}
        </label>
        <Segmented value={f} onChange={setF} label="Filter songs"
          options={(["all", "ready", "busy"] as const).map((k) => ({
            value: k,
            label: <>{k === "all" ? "All" : k === "ready" ? "Ready" : "Analysing"}<em>{counts[k]}</em></>,
          }))} />
      </div>

      <div className="list-card">
        {list.map((t) => (
          <button key={t.id} className="song-row" disabled={!ready(t)} onClick={() => onOpen(t)}>
            <Cover t={t} size={52} />
            <div className="row-meta">
              <b>{t.title}</b>
              <span>{t.artist} · {sourceLabel(t.source)}</span>
            </div>
            <div className="row-key"><b>{t.key}</b><span>{t.bpm ? `${t.bpm} bpm` : "Tempo pending"}</span></div>
            <div className="row-status">
              {ready(t) ? <span className="badge ok"><i />Ready</span> : (
                <span className="row-progress">
                  <span className="prog"><i style={{ transform: `scaleX(${t.progress / 100})` }} /></span>
                  <em>{Math.floor(t.progress)}%</em>
                </span>
              )}
              {ready(t) && <Icon name="chevronRight" size={15} />}
            </div>
          </button>
        ))}
        {!list.length && (
          <div className="empty">
            <span className="empty-icon"><Icon name="search" size={20} /></span>
            <b>No songs match</b>
            <span className="dim">Try a different search or filter.</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <div className="group-head"><h4>{title}</h4>{note && <span>{note}</span>}</div>
      <div className="group-card">{children}</div>
    </section>
  );
}

export function Settings() {
  const [s, setS] = useState<Prefs>(loadSettings);
  const set = (p: Partial<Prefs>) => {
    const n = { ...s, ...p };
    setS(n);
    saveSettings(n);
  };
  const models: [string, string, IconName][] = [
    ["Demucs", "Stem separation", "waveform"],
    ["Basic Pitch", "Note transcription", "piano"],
    ["Beat This!", "Beats and bars", "pulse"],
    ["lv-chordia", "Chord detection", "music"],
    ["All-In-One", "Section labels", "target"],
    ["Whisper small", "Lyrics", "command"],
  ];
  return (
    <div className="screen narrow settings">
      <div className="page-head">
        <div>
          <p className="eyebrow">Preferences</p>
          <h1>Settings</h1>
          <p className="lede">Tune how Practice Room analyses, plays and feels.</p>
        </div>
      </div>

      <Group title="Analysis" note="Runs offline after setup">
        <div className="line">
          <div><b>Processor</b><span>Light runs on the CPU. GPU needs an NVIDIA card.</span></div>
          <Segmented value={s.mode} onChange={(mode) => set({ mode })} label="Processor"
            options={[{ value: "light", label: "Light" }, { value: "gpu", label: "GPU" }]} />
        </div>
        <div className="line">
          <div><b>Quality</b><span>Best quality is slower, especially without a GPU.</span></div>
          <Segmented value={s.quality} onChange={(quality) => set({ quality })} label="Quality"
            options={[{ value: "fast", label: "Fast" }, { value: "best", label: "Best" }]} />
        </div>
      </Group>

      <Group title="Practice">
        <div className="line">
          <div><b>MIDI playback</b><span>Play the built-in synth backing (drums, bass, guitar, keys). Off by default; the chord chart and playhead work without it.</span></div>
          <Switch on={s.midiPlayback} label="MIDI playback" onChange={(midiPlayback) => set({ midiPlayback })} />
        </div>
        <div className="line">
          <div><b>Instrument</b><span>Piano shows a keyboard of chord tones, guitar and ukulele show fretboard shapes, bass shows a four-string fretboard, Chords shows names only.</span></div>
          <Segmented value={s.instrument} onChange={(instrument) => set({ instrument })} label="Instrument"
            options={[
              { value: "piano", label: "Piano" },
              { value: "guitar", label: "Guitar" },
              { value: "bass", label: "Bass" },
              { value: "ukulele", label: "Ukulele" },
              { value: "chords", label: "Chords" },
            ]} />
        </div>
        <div className="line">
          <div><b>Count-in before playback</b><span>Four clicks at the chosen speed.</span></div>
          <Switch on={s.countIn} label="Count-in" onChange={(countIn) => set({ countIn })} />
        </div>
        <div className="line">
          <div><b>Connect MIDI keyboard automatically</b><span>Your browser or system will ask for permission.</span></div>
          <Switch on={s.midiAuto} label="Auto connect MIDI" onChange={(midiAuto) => set({ midiAuto })} />
        </div>
      </Group>

      <Group title="Appearance & motion" note="Solid surfaces, compositor-only animation">
        <div className="line">
          <div><b>Interface motion</b><span>Reduced removes slides and transitions across the app.</span></div>
          <Segmented value={s.motion} onChange={(motion) => set({ motion })} label="Motion"
            options={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }]} />
        </div>
        <div className="line">
          <div><b>Theme</b><span>Graphite — solid blackish-grey with Apple system colours.</span></div>
          <span className="badge neutral">Dark</span>
        </div>
      </Group>

      <Group title="Models" note="Installed locally">
        {models.map(([name, job, icon]) => (
          <div className="line model-line" key={name}>
            <span className="model-icon"><Icon name={icon} size={16} /></span>
            <div><b>{name}</b><span>{job}</span></div>
            <span className="badge ok"><i />Downloaded</span>
          </div>
        ))}
      </Group>

      <p className="settings-foot"><Icon name="info" size={14} />Everything runs offline after setup. You need the rights to any music you load.</p>
    </div>
  );
}

export function ImportSheet({ onClose, onAdd }: { onClose: () => void; onAdd: (title: string, source: string, file?: File) => void }) {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const OK = /\.(mp3|wav|flac|ogg|m4a)$/i;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pick = (files: FileList | null) => {
    if (!files) return;
    const f = [...files].find((x) => OK.test(x.name));
    if (!f) return setErr("Use MP3, WAV, FLAC, OGG or M4A files.");
    onAdd(f.name.replace(OK, "").replace(/[_-]+/g, " "), "file", f);
  };
  // A direct link is downloaded here and analysed like a local file, so it
  // gets real results too. The host has to allow cross-origin requests.
  const link = async () => {
    let u: URL;
    try { u = new URL(url.trim()); } catch { return setErr("That is not a valid link."); }
    if (u.protocol !== "http:" && u.protocol !== "https:") return setErr("Use an http or https link to an audio file.");
    if (/youtube|youtu\.be|spotify/i.test(u.hostname)) return setErr("Streaming sites are not supported. Use a direct link to an audio file.");
    if (!OK.test(u.pathname)) return setErr("The link must end in .mp3, .wav, .flac, .ogg or .m4a.");
    const raw = u.pathname.split("/").pop() || "Untitled";
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch { /* keep the raw filename if the link has stray % signs */ }
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(u.href);
      if (!r.ok) throw new Error(`the server answered ${r.status}`);
      const blob = await r.blob();
      if (!blob.size) throw new Error("the file is empty");
      onAdd(decoded.replace(OK, "").replace(/[_-]+/g, " "), "link", new File([blob], raw, { type: blob.type || "application/octet-stream" }));
    } catch (e) {
      setErr(`Could not download that audio (${e instanceof Error ? e.message : e}). The host must allow cross-origin requests — save the file and add it locally instead.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Add a song" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div className="sheet-title">
            <span className="sheet-icon"><Icon name="music" size={19} /></span>
            <div><h2>Add a song</h2><p>We’ll split stems, detect chords and map the form.</p></div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={15} /></button>
        </div>
        <div className={`drop ${drag ? "over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files); }}>
          <span className="drop-icon"><Icon name="upload" size={21} /></span>
          <b>Drop an audio file</b>
          <span>MP3, WAV, FLAC, OGG or M4A — up to 8 GB RAM friendly</span>
          <button className="btn btn-secondary" onClick={() => file.current?.click()}>Choose file</button>
          <input ref={file} type="file" accept=".mp3,.wav,.flac,.ogg,.m4a,audio/*" hidden onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
        </div>
        <div className="or"><span>or paste a direct link</span></div>
        <div className="url-row">
          <label className="search-field">
            <Icon name="link" size={15} />
            <input placeholder="https://example.com/song.mp3" value={url}
              onChange={(e) => { setUrl(e.target.value); setErr(""); }}
              onKeyDown={(e) => e.key === "Enter" && !busy && void link()} />
          </label>
          <button className="btn btn-primary" onClick={() => void link()} disabled={!url.trim() || busy}>{busy ? "Downloading…" : "Add"}</button>
        </div>
        {err && <p className="err" role="alert"><Icon name="info" size={13} />{err}</p>}
        <p className="sheet-note">YouTube and Spotify links are left out because downloading from them breaks their terms. Direct audio links keep everything above board.</p>
      </div>
    </div>
  );
}
