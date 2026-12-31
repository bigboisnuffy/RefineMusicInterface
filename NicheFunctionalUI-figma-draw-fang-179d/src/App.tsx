import { memo, useCallback, useEffect, useState } from "react";
import Project, { Start } from "./Project";
import { Home, ImportSheet, Library, Settings, Track } from "./Screens";
import { Icon, Segmented } from "./ui";
import { prefersReducedMotion, SETTINGS_EVENT } from "./settings";

type Screen = "home" | "library" | "settings";
type Origin = "home" | "library";

// Only the bundled demo ships with the app; everything else is a real import.
const SEED: Track[] = [
  { id: 1, title: "Harbour Lights", artist: "Demo track", key: "G major", bpm: 96, progress: 100, source: "file", practised: "yesterday", demo: true },
];

// Memoised so background library analysis never re-renders the open workbench.
const ProjectView = memo(Project);

export default function App() {
  const [screen, setScreen] = useState<Screen>("home");
  const [tracks, setTracks] = useState(SEED);
  const [open, setOpen] = useState<{ t: Track; start?: Start; from: Origin } | null>(null);
  const [adding, setAdding] = useState(false);
  const [reduced, setReduced] = useState(prefersReducedMotion);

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

  const add = (title: string, source: string, file?: File) => {
    const name = title.trim() || "Untitled";
    const t: Track = {
      id: Date.now(),
      title: name.replace(/\b\w/g, (c) => c.toUpperCase()),
      artist: "Imported",
      // File imports stay "Detecting" until the real analysis reports back.
      key: "Detecting",
      bpm: 0,
      progress: 0,
      source,
      practised: "never",
      file,
    };
    setTracks((ts) => [...ts, t]);
    setAdding(false);
    // A real file goes straight to its project, where the analysis starts.
    if (file) setOpen({ t, from: "library" }); else setScreen("library");
  };

  // Real analysis results from the open project, mirrored onto its library row.
  const onAnalysed = useCallback((id: number, { key, bpm }: { key: string; bpm: number }) => {
    setTracks((ts) => ts.map((t) => (t.id === id ? { ...t, key, bpm, progress: 100 } : t)));
  }, []);

  const navOptions = [
    { value: "home" as const, label: <><Icon name="home" size={14} /><span>Home</span></> },
    { value: "library" as const, label: <><Icon name="library" size={14} /><span>Library</span></> },
    { value: "settings" as const, label: <><Icon name="settings" size={14} /><span>Settings</span></> },
  ];

  return (
    <div className={`stage ${reduced ? "reduce-motion" : ""}`}>
      {open ? (
        <ProjectView track={open.t} start={open.start} onBack={onBack} backLabel={open.from === "home" ? "Home" : "Library"}
          onAnalysed={(info) => onAnalysed(open.t.id, info)} />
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
              <button className="btn btn-primary add-song" onClick={() => setAdding(true)}>
                <Icon name="plus" size={15} /><span>Add song</span>
              </button>
            </div>
          </header>
          <div className="scroll" key={screen}>
            {screen === "home" && <Home tracks={tracks} onOpen={(t, s) => setOpen({ t, start: s, from: "home" })} onImport={() => setAdding(true)} goLibrary={() => setScreen("library")} />}
            {screen === "library" && <Library tracks={tracks} onOpen={(t) => setOpen({ t, from: "library" })} onImport={() => setAdding(true)} />}
            {screen === "settings" && <Settings />}
          </div>
        </div>
      )}
      {adding && <ImportSheet onClose={() => setAdding(false)} onAdd={add} />}
    </div>
  );
}
