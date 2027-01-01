import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadSettings, saveSettings, type Settings as Prefs } from "./settings";
import { prefersReducedMotion } from "./settings";
import { Icon, Segmented, Switch, type IconName } from "./ui";
import { ago, trackReady, type PendingSong, type Track } from "./db";

export type { Track };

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

const ready = trackReady;
const failed = (t: Track) => t.state === "error";
const sourceLabel = (s: string) => (s === "link" ? "Direct link" : s === "file" ? "Local file" : s === "folder" ? "Folder" : s);
const tempoLabel = (t: Track) =>
  t.tempoChanges?.length ? `${t.tempoChanges.join(" → ")} bpm` : t.bpm ? `${t.bpm} bpm` : "Tempo pending";
const keyLabel = (t: Track) => (t.key === "Detecting" && failed(t) ? "Not analysed" : t.key);

/** Animated equaliser bars — the mark for anything still being imported or analysed. */
export function Equalizer({ bars = 5, className = "" }: { bars?: number; className?: string }) {
  return (
    <span className={`eq ${className}`} aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => <i key={i} style={{ animationDelay: `${(i % bars) * -0.13}s` }} />)}
    </span>
  );
}

function Badge({ t }: { t: Track }) {
  if (ready(t)) return <span className="badge ok"><i />Ready</span>;
  if (failed(t)) return <span className="badge fail"><i />{t.error === "Cancelled" ? "Cancelled" : "Failed"}</span>;
  return <span className="badge run"><i />Analysing {Math.floor(t.progress)}%</span>;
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
  // "Continue" is the most recently opened song, ready or not — an import in
  // flight is exactly what the user wants to get back to.
  const recent = (a: Track, b: Track) => (b.openedAt ?? 0) - (a.openedAt ?? 0) || b.createdAt - a.createdAt;
  const first = [...tracks].sort(recent)[0];
  const resume = first?.practice?.loop && ready(first) ? first.practice : null;
  const sub = !first
    ? ""
    : !ready(first)
      ? failed(first) ? "Needs another try — open it to retry" : "Analysis in progress — open it to watch"
      : resume
        ? `Loop bars ${resume.loop!.a + 1}–${resume.loop!.b + 1} · ${resume.speed}% speed`
        : "Open the song and practise at your own pace";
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
          <div className="eyebrow-row">
            <span className="eyebrow">Continue practising</span>
            {first && <Badge t={first} />}
          </div>
          {first ? (
            <>
              <div className="hero-main">
                <Cover t={first} size={112} />
                <div className="hero-copy">
                  <h2>{first.title}</h2>
                  <p className="hero-sub">{sub}</p>
                  {ready(first) && (
                    <div className="meta-row">
                      <span>{first.key}</span>
                      {first.keyChanges?.length ? <><i /><span title="Key changes">{first.keyChanges.join(" → ")}</span></> : null}
                      <i /><span title={first.tempoChanges?.length ? "Tempo changes" : undefined}>{tempoLabel(first)}</span>
                      {(first.timeSignature || first.demo) && <><i /><span title="Time signature">{first.timeSignature ?? "4/4"}</span></>}
                      {first.duration ? <><i /><span>{Math.floor(first.duration / 60)}:{String(Math.round(first.duration % 60)).padStart(2, "0")}</span></> : null}
                    </div>
                  )}
                  <p className="dim">Last practised {ago(first.openedAt, "never")}</p>
                </div>
              </div>
              <div className="hero-foot">
                {resume
                  ? <button className="btn btn-primary btn-lg" onClick={() => onOpen(first, { loop: resume.loop!, speed: resume.speed })}>
                      <Icon name="play" size={13} />Resume loop
                    </button>
                  : <button className="btn btn-primary btn-lg" onClick={() => onOpen(first)}>
                      <Icon name={ready(first) ? "play" : "pulse"} size={13} />{ready(first) ? "Open song" : failed(first) ? "Retry analysis" : "View progress"}
                    </button>}
                {resume && <button className="btn btn-secondary btn-lg" onClick={() => onOpen(first)}>Open song</button>}
              </div>
            </>
          ) : (
            <div className="hero-main">
              <div className="hero-copy">
                <h2>Your practice room is quiet</h2>
                <p className="hero-sub">Add a song and its chords, key and tempo appear automatically.</p>
              </div>
            </div>
          )}
        </section>

        <section className="card-surface quick">
          <button className="quick-tile" onClick={onImport}>
            <span className="tile-icon blue"><Icon name="plus" size={17} /></span>
            <span className="tile-copy"><b>Add a song</b><span>Drop in an audio file or paste a direct link</span></span>
            <Icon name="chevronRight" size={15} />
          </button>
          <button className="quick-tile" onClick={goLibrary}>
            <span className="tile-icon"><Icon name="library" size={17} /></span>
            <span className="tile-copy"><b>Browse library</b><span>{tracks.length} song{tracks.length === 1 ? "" : "s"} in your collection</span></span>
            <Icon name="chevronRight" size={15} />
          </button>
        </section>
      </div>

      <div className="section-head">
        <div><h3>Recent</h3><p className="dim">Jump back into a song</p></div>
        <button className="link-btn" onClick={goLibrary}>See all <Icon name="arrowRight" size={13} /></button>
      </div>
      <div className="shelf">
        {[...tracks].sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).slice(0, 5).map((t) => (
          <button key={t.id} className={`song-card ${ready(t) ? "" : "pending"}`} onClick={() => onOpen(t)}>
            <Cover t={t} size={120} />
            <b>{t.title}</b>
            <span className="dim">{ready(t) ? `${t.key} · ${tempoLabel(t)}${t.timeSignature && t.timeSignature !== "4/4" ? ` · ${t.timeSignature}` : ""}` : t.artist}</span>
            <Badge t={t} />
          </button>
        ))}
        {!tracks.length && (
          <div className="empty shelf-empty">
            <span className="empty-icon"><Icon name="music" size={20} /></span>
            <b>No songs yet</b>
            <span className="dim">Add one and it will live here.</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function Library({ tracks, onOpen, onImport, onRemove }: {
  tracks: Track[]; onOpen: (t: Track) => void; onImport: () => void; onRemove: (t: Track) => void;
}) {
  const [q, setQ] = useState("");
  const [f, setF] = useState<"all" | "ready" | "busy">("all");
  // Delete is a two-step gesture: the first click arms the button, the second removes.
  const [armed, setArmed] = useState<number | null>(null);
  const armTimer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(armTimer.current), []);
  const arm = (id: number) => {
    if (armed === id) { setArmed(null); onRemove(tracks.find((t) => t.id === id)!); return; }
    setArmed(id);
    window.clearTimeout(armTimer.current);
    armTimer.current = window.setTimeout(() => setArmed(null), 3000);
  };
  const query = q.trim().toLowerCase();
  const list = tracks.filter((t) =>
    `${t.title} ${t.artist} ${t.key} ${t.timeSignature ?? ""} ${(t.keyChanges ?? []).join(" ")}`.toLowerCase().includes(query) &&
    (f === "all" || (f === "ready" ? ready(t) : !ready(t))),
  );
  const counts = { all: tracks.length, ready: tracks.filter(ready).length, busy: tracks.filter((t) => !ready(t)).length };
  return (
    <div className="screen library">
      <div className="page-head">
        <div>
          <p className="eyebrow">Collection</p>
          <h1>Library</h1>
          <p className="lede">{tracks.length} song{tracks.length === 1 ? "" : "s"} · {counts.ready} ready to practise{counts.busy ? ` · ${counts.busy} in progress` : ""}</p>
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
            label: <>{k === "all" ? "All" : k === "ready" ? "Ready" : "In progress"}<em>{counts[k]}</em></>,
          }))} />
      </div>

      <div className="list-card">
        {list.map((t) => (
          <div key={t.id} className="song-row-wrap">
            <button className={`song-row ${ready(t) ? "" : "pending"}`} onClick={() => onOpen(t)} title={failed(t) ? t.error ?? "Analysis failed" : undefined}>
              <Cover t={t} size={52} />
              <div className="row-meta">
                <b>{t.title}</b>
                <span>{t.artist} · {sourceLabel(t.source)}</span>
              </div>
              <div className="row-key">
                <b>{keyLabel(t)}</b>
                <span>{t.bpm || t.tempoChanges?.length ? tempoLabel(t) : ready(t) ? "Tempo pending" : failed(t) ? "Tap to retry" : "Analysing"}{t.timeSignature && ready(t) ? ` · ${t.timeSignature}` : ""}</span>
              </div>
              <div className="row-status">
                {ready(t) ? <span className="badge ok"><i />Ready</span> : failed(t) ? (
                  <span className="badge fail"><i />{t.error === "Cancelled" ? "Cancelled" : "Failed"}</span>
                ) : (
                  <span className="row-progress">
                    <span className="prog"><i style={{ transform: `scaleX(${Math.max(0.04, t.progress / 100)})` }} /></span>
                    <Equalizer bars={4} />
                    <em>{Math.floor(t.progress)}%</em>
                  </span>
                )}
                {ready(t) && <Icon name="chevronRight" size={15} />}
              </div>
            </button>
            {!t.demo && (
              <button type="button" className={`icon-btn row-del ${armed === t.id ? "armed" : ""}`}
                onClick={() => arm(t.id)} aria-label={armed === t.id ? `Confirm removing ${t.title}` : `Remove ${t.title}`}
                title={armed === t.id ? "Click again to remove" : "Remove from library"}>
                <Icon name={armed === t.id ? "check" : "trash"} size={14} />
              </button>
            )}
          </div>
        ))}
        {!list.length && (
          <div className="empty">
            <span className="empty-icon"><Icon name={tracks.length ? "search" : "music"} size={20} /></span>
            <b>{tracks.length ? "No songs match" : "Your library is empty"}</b>
            <span className="dim">{tracks.length ? "Try a different search or filter." : "Add a song to get started."}</span>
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
    ["S-KEY (ChromaNet)", "Key & modulations", "music"],
    ["Beat This!", "Beats, tempo & time signature", "pulse"],
    ["lv-chordia", "Chord detection (verified against notes)", "music"],
    ["Basic Pitch", "Note transcription (built-in CQT fallback)", "piano"],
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
          <div><b>Count-in before playback</b><span>One bar of clicks at the chosen speed.</span></div>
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

export function ImportSheet({ onClose, onAdd, onAddBatch }: {
  onClose: () => void;
  onAdd: (songs: PendingSong[]) => void;
  /** Queue every audio file in a folder on the analysis-server machine. */
  onAddBatch?: (path: string) => Promise<void>;
}) {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [folderPath, setFolderPath] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  // Once files are accepted the sheet acknowledges them with a short animated
  // "adding" state before handing over to the song, so the drop never feels ignored.
  const [adding, setAdding] = useState<string[] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const handoff = useRef<number>(0);
  // Escape is ignored while adding; read through a ref so this effect never
  // re-runs on `adding` (its cleanup must not cancel the handoff timer).
  const addingRef = useRef(adding);
  addingRef.current = adding;
  const OK = /\.(mp3|wav|flac|ogg|m4a)$/i;
  const clean = (name: string) => name.replace(OK, "").replace(/[_-]+/g, " ");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !addingRef.current) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => () => window.clearTimeout(handoff.current), []);

  const submit = (songs: PendingSong[]) => {
    if (!songs.length) return;
    setErr("");
    setAdding(songs.map((s) => s.file.name));
    handoff.current = window.setTimeout(() => onAdd(songs), prefersReducedMotion() ? 0 : 650);
  };

  const pick = (files: FileList | null, source: "file" | "folder" = "file") => {
    if (!files?.length) return;
    const all = [...files];
    const ok = all.filter((x) => OK.test(x.name));
    if (!ok.length) return setErr("Use MP3, WAV, FLAC, OGG or M4A files.");
    if (source === "file" && ok.length < all.length) setErr(`${all.length - ok.length} file${all.length - ok.length === 1 ? "" : "s"} skipped — not a supported audio type.`);
    else if (source === "folder") setErr("");
    submit(ok.map((f) => ({ title: clean(f.name), source, file: f })));
  };
  // A folder on the server machine is queued in one request; the server
  // analyses every supported audio file inside it (recursively).
  const addBatch = async () => {
    const path = folderPath.trim();
    if (!path || !onAddBatch || batchBusy) return;
    setBatchBusy(true);
    setErr("");
    try {
      await onAddBatch(path);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBatchBusy(false);
    }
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
      submit([{ title: clean(decoded), source: "link", file: new File([blob], raw, { type: blob.type || "application/octet-stream" }) }]);
    } catch (e) {
      setErr(`Could not download that audio (${e instanceof Error ? e.message : e}). The host must allow cross-origin requests — save the file and add it locally instead.`);
    } finally {
      setBusy(false);
    }
  };

  const name = adding?.length === 1 ? adding[0] : `${adding?.length ?? 0} songs`;

  return (
    <div className="scrim" onMouseDown={() => !adding && onClose()}>
      <div className="sheet import-sheet" role="dialog" aria-modal="true" aria-label="Add a song" aria-busy={!!adding} onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div className="sheet-title">
            <span className={`sheet-icon ${adding ? "is-adding" : ""}`}>
              {adding ? <Equalizer bars={4} /> : <Icon name="music" size={19} />}
            </span>
            <div><h2>{adding ? "Adding to your library" : "Add a song"}</h2><p>{adding ? "Saved on this device — analysis starts next." : "Drop a file and we’ll find the chords, key and tempo."}</p></div>
          </div>
          {!adding && <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={15} /></button>}
        </div>
        {adding ? (
          <div className="adding" role="status" aria-live="polite">
            <div className="adding-file">
              <span className="adding-cover"><Equalizer bars={7} /></span>
              <div className="adding-copy">
                <b>{name}</b>
                <span>Storing the audio in your library…</span>
              </div>
            </div>
            <div className="indeterminate" aria-hidden="true"><i /></div>
          </div>
        ) : (
        <>
        <div className={`drop ${drag ? "over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files); }}>
          <span className="drop-icon"><Icon name="upload" size={21} /></span>
          <b>Drop audio files here</b>
          <span>MP3, WAV, FLAC, OGG or M4A — one song or several at once</span>
          <div className="drop-actions">
            <button className="btn btn-secondary" onClick={() => file.current?.click()}>Choose files</button>
            <button className="btn btn-secondary" onClick={() => folder.current?.click()}>Choose folder</button>
          </div>
          <input ref={file} type="file" accept=".mp3,.wav,.flac,.ogg,.m4a,audio/*" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
          <input ref={folder} type="file" multiple hidden {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => { pick(e.target.files, "folder"); e.target.value = ""; }} />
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
        {onAddBatch && (
          <>
            <div className="or"><span>or batch-process a folder on this computer (server path)</span></div>
            <div className="url-row">
              <label className="search-field">
                <Icon name="upload" size={15} />
                <input placeholder="C:\Music\Album" value={folderPath}
                  onChange={(e) => { setFolderPath(e.target.value); setErr(""); }}
                  onKeyDown={(e) => e.key === "Enter" && !batchBusy && void addBatch()} />
              </label>
              <button className="btn btn-primary" onClick={() => void addBatch()} disabled={!folderPath.trim() || batchBusy}>
                {batchBusy ? "Queueing…" : "Queue folder"}
              </button>
            </div>
          </>
        )}
        {err && <p className="err" role="alert"><Icon name="info" size={13} />{err}</p>}
        <p className="sheet-note">YouTube and Spotify links are left out because downloading from them breaks their terms. Direct audio links keep everything above board.</p>
        </>
        )}
      </div>
    </div>
  );
}
