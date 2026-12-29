import { useEffect, useState } from "react";
import Project, { Start } from "./Project";
import { Home, ImportSheet, Library, Settings, Track } from "./Screens";

type Screen = "home" | "library" | "settings";

const SEED: Track[] = [
  { id: 1, title: "Harbour Lights", artist: "Demo track", key: "G major", bpm: 96, progress: 100, source: "file", practised: "yesterday" },
  { id: 2, title: "Slow Fade Parade", artist: "Imported", key: "D minor", bpm: 72, progress: 64, source: "file", practised: "never" },
  { id: 3, title: "Kitchen Table Blues", artist: "Imported", key: "E major", bpm: 88, progress: 20, source: "link", practised: "never" },
];

export default function App() {
  const [screen, setScreen] = useState<Screen>("home");
  const [tracks, setTracks] = useState(SEED);
  const [open, setOpen] = useState<{ t: Track; start?: Start } | null>(null);
  const [adding, setAdding] = useState(false);

  // Simulated background analysis, one song at a time to respect the 8 GB limit.
  useEffect(() => {
    const t = setInterval(() => {
      setTracks((ts) => {
        const i = ts.findIndex((x) => x.progress < 100);
        if (i < 0) return ts;
        return ts.map((x, j) => (j === i ? { ...x, progress: Math.min(100, x.progress + 1.2) } : x));
      });
    }, 250);
    return () => clearInterval(t);
  }, []);

  const add = (title: string, source: string) => {
    const name = title.trim() || "Untitled";
    setTracks((ts) => [...ts, { id: Date.now(), title: name.replace(/\b\w/g, (c) => c.toUpperCase()), artist: "Imported", key: "Detecting", bpm: 0, progress: 0, source, practised: "never" }]);
    setAdding(false);
    setScreen("library");
  };

  const nav: [Screen, string][] = [["home", "Home"], ["library", "Library"], ["settings", "Settings"]];
  return (
    <div className="stage">
      <div className="orb o1" /><div className="orb o2" /><div className="orb o3" />
      {open ? (
        <Project title={open.t.title} artist={open.t.artist} start={open.start} onBack={() => { setOpen(null); setScreen("library"); }} />
      ) : (
        <div className="shell">
          <header className="glass nav">
            <div className="logo"><span className="brand-mark" />Practice Room</div>
            <nav className="seg glass">
              {nav.map(([k, l]) => <button key={k} className={screen === k ? "on" : ""} onClick={() => setScreen(k)}>{l}</button>)}
            </nav>
            <button className="pill primary" onClick={() => setAdding(true)}>Add song</button>
          </header>
          <div className="scroll">
            {screen === "home" && <Home tracks={tracks} onOpen={(t, s) => setOpen({ t, start: s })} onImport={() => setAdding(true)} goLibrary={() => setScreen("library")} />}
            {screen === "library" && <Library tracks={tracks} onOpen={(t) => setOpen({ t })} onImport={() => setAdding(true)} />}
            {screen === "settings" && <Settings />}
          </div>
        </div>
      )}
      {adding && <ImportSheet onClose={() => setAdding(false)} onAdd={add} />}
    </div>
  );
}
