import { memo, useCallback, useEffect, useState } from "react";
import Project, { type Start } from "./Project";
import { Home, ImportSheet, Library, Settings } from "./Screens";
import { Icon, Segmented } from "./ui";
import { prefersReducedMotion, SETTINGS_EVENT } from "./settings";
import { addServerTracks, addTracks, db, removeTrack, useLibrary, type PendingSong, type Track } from "./db";
import { analyseTrack, cancelTrack, initImporter, QUICK_STEPS, useServerInfo } from "./importer";
import { startBatch } from "./analysis";
import "./import.css";

type Screen = "home" | "library" | "settings";
type Origin = "home" | "library";

// Memoised so background library analysis never re-renders the open workbench.
const ProjectView = memo(Project);

export default function App() {
  const [screen, setScreen] = useState<Screen>("home");
  // The library lives in IndexedDB; it is undefined for the first tick only.
  const tracks = useLibrary();
  const [open, setOpen] = useState<{ id: number; track: Track; start?: Start; from: Origin } | null>(null);
  const [adding, setAdding] = useState(false);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const server = useServerInfo();

  useEffect(() => { initImporter(); }, []);

  useEffect(() => {
    const sync = () => setReduced(prefersReducedMotion());
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    window.addEventListener(SETTINGS_EVENT, sync);
    mq?.addEventListener("change", sync);
    return () => {
      window.removeEventListener(SETTINGS_EVENT, sync);
      mq?.removeEventListener("change", sync);
    };
  }, []);

  const onBack = useCallback(() => setOpen(null), []);

  // Persist every song (audio included), then queue the quick analysis pass.
  // The first one opens straight away; the rest show their progress in the library.
  const add = useCallback(async (songs: PendingSong[]) => {
    const ids = await addTracks(songs);
    setAdding(false);
    if (!ids.length) { setScreen("library"); return; }
    ids.forEach((id) => void analyseTrack(id));
    // The record was just written, so read it back once for the project's first render.
    const first = await db.tracks.get(ids[0]);
    if (!first) { setScreen("library"); return; }
    void db.tracks.update(first.id, { openedAt: Date.now() }).catch(() => { /* storage unavailable */ });
    // Back from a freshly added song lands on the library, as its button says.
    setScreen("library");
    setOpen({ id: first.id, track: { ...first, openedAt: Date.now() }, from: "library" });
  }, []);

  // Batch folder processing: the server queues a job for every supported audio
  // file in the folder (recursively); each job becomes a library row that
  // adopts its job when the importer picks it up.
  const addBatch = useCallback(async (path: string) => {
    const res = await startBatch(path, QUICK_STEPS);
    const jobs = res.jobs ?? [];
    if (!jobs.length) throw new Error("No supported audio files (MP3, WAV, FLAC, OGG, M4A) were found in that folder.");
    const items = jobs.map((j) => {
      const name = j.audioName || "audio";
      return {
        title: name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "),
        audioName: name,
        jobId: j.id,
      };
    });
    const ids = await addServerTracks(items);
    ids.forEach((id) => void analyseTrack(id));
    setScreen("library");
  }, []);

  const openTrack = useCallback((t: Track, from: Origin, start?: Start) => {
    void db.tracks.update(t.id, { openedAt: Date.now(), updatedAt: Date.now() }).catch(() => { /* storage unavailable */ });
    setOpen({ id: t.id, track: t, start, from });
  }, []);

  const remove = useCallback(async (id: number) => {
    cancelTrack(id);
    await removeTrack(id);
    setOpen((o) => (o?.id === id ? null : o));
  }, []);

  const list = tracks ?? [];
  const navOptions = [
    { value: "home" as const, label: <><Icon name="home" size={14} /><span>Home</span></> },
    { value: "library" as const, label: <><Icon name="library" size={14} /><span>Library</span></> },
    { value: "settings" as const, label: <><Icon name="settings" size={14} /><span>Settings</span></> },
  ];

  return (
    <div className={`stage ${reduced ? "reduce-motion" : ""}`}>
      {open ? (
        <ProjectView trackId={open.id} initial={open.track} start={open.start} onBack={onBack} backLabel={open.from === "home" ? "Home" : "Library"}
          onRemove={() => void remove(open.id)} />
      ) : (
        <div className="shell">
          <header className="app-nav">
            <button className="brand" onClick={() => setScreen("home")} aria-label="Practice Room home">
              <span className="brand-mark"><Icon name="waveform" size={17} /></span>
              <span className="brand-name">Practice Room</span>
            </button>
            <nav className="nav-center" aria-label="Main">
              <Segmented value={screen} options={navOptions} onChange={setScreen} label="Sections" />
            </nav>
            <div className="nav-end">
              {/* Shown until the backend answers, so a cold start never looks like a broken import. */}
              {server.ok === false && (
                <span className="engine-pill" role="status" title="Songs you add are analysed as soon as the analysis engine is up.">
                  <i />Analysis engine offline
                </span>
              )}
              <button className="btn btn-primary add-song" onClick={() => setAdding(true)}>
                <Icon name="plus" size={15} /><span>Add song</span>
              </button>
            </div>
          </header>
          <div className="scroll" key={screen}>
            {screen === "home" && <Home tracks={list} onOpen={(t, s) => openTrack(t, "home", s)} onImport={() => setAdding(true)} goLibrary={() => setScreen("library")} />}
            {screen === "library" && <Library tracks={list} onOpen={(t) => openTrack(t, "library")} onImport={() => setAdding(true)} onRemove={(t) => void remove(t.id)} />}
            {screen === "settings" && <Settings />}
          </div>
        </div>
      )}
      {adding && <ImportSheet onClose={() => setAdding(false)} onAdd={add} onAddBatch={addBatch} />}
    </div>
  );
}
