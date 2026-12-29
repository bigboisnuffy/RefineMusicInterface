import { memo, useCallback, useEffect, useState } from "react";
import Project, { Start } from "./Project";
import { Home, ImportSheet, Library, Settings, Track } from "./Screens";
import { Icon, Segmented } from "./ui";
import { prefersReducedMotion, SETTINGS_EVENT } from "./settings";

type Screen = "home" | "library" | "settings";
type Origin = "home" | "library";

const SEED: Track[] = [
  { id: 1, title: "Harbour Lights", artist: "Demo track", key: "G major", bpm: 96, progress: 100, source: "file", practised: "yesterday", demo: true },
  { id: 2, title: "Slow Fade Parade", artist: "Imported", key: "D minor", bpm: 72, progress: 64, source: "file", practised: "never" },
  { id: 3, title: "Kitchen Table Blues", artist: "Imported", key: "E major", bpm: 88, progress: 20, source: "link", practised: "never" },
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

  // Simulated background analysis, one song at a time to respect the 8 GB limit.
  // The timer only exists while something is actually unfinished.
  const analysingTracks = tracks.some((t) => t.progress < 100);
  useEffect(() => {
    if (!analysingTracks) return;
    const t = window.setInterval(() => {
      setTracks((ts) => {
        const i = ts.findIndex((x) => x.progress < 100);
        if (i < 0) return ts;
        const next = Math.min(100, ts[i].progress + 1.8);
        const finished = next >= 100;
        return ts.map((x, j) => (j !== i ? x : {
          ...x,
          progress: next,
          // Placeholder imports finish with a usable key/tempo instead of staying at "Detecting".
          key: finished && x.key === "Detecting" ? "C major" : x.key,
          bpm: finished && !x.bpm ? 100 : x.bpm,
        }));
      });
    }, 400);
    return () => window.clearInterval(t);
  }, [analysingTracks]);

  const onBack = useCallback(() => setOpen(null), []);

  const add = (title: string, source: string) => {
    const name = title.trim() || "Untitled";
    setTracks((ts) => [...ts, {
      id: Date.now(),
      title: name.replace(/\b\w/g, (c) => c.toUpperCase()),
      artist: "Imported",
      key: "Detecting",
      bpm: 0,
      progress: 0,
      source,
      practised: "never",
    }]);
    setAdding(false);
    setScreen("library");
  };

  const navOptions = [
    { value: "home" as const, label: <><Icon name="home" size={14} /><span>Home</span></> },
    { value: "library" as const, label: <><Icon name="library" size={14} /><span>Library</span></> },
    { value: "settings" as const, label: <><Icon name="settings" size={14} /><span>Settings</span></> },
  ];

  return (
    <div className={`stage ${reduced ? "reduce-motion" : ""}`}>
      {open ? (
        <ProjectView track={open.t} start={open.start} onBack={onBack} backLabel={open.from === "home" ? "Home" : "Library"} />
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
