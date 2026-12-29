import { useEffect, useMemo, useState } from "react";
import {
  buildControlManifest, copyText, downloadText, prettyCombo, prettyMidi,
  type ControlCommand, type KeyBinds, type MidiBinds,
} from "./controls";
import { Icon } from "./ui";

type Props = {
  commands: ControlCommand[];
  binds: KeyBinds;
  midiBinds: MidiBinds;
  listening: string | null;
  setListening: (id: string | null) => void;
  midiLearning: string | null;
  onMidiLearn: (id: string | null) => void;
  clearMidi: (id: string) => void;
  resetAll: () => void;
  midiStatus: string;
  onClose: () => void;
};

export default function ControlLinker(p: Props) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");

  useEffect(() => {
    if (!p.listening && !p.midiLearning) {
      const h = (e: KeyboardEvent) => { if (e.key === "Escape") p.onClose(); };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }
  }, [p.listening, p.midiLearning, p.onClose]);

  const q = query.trim().toLowerCase();
  const list = useMemo(() => p.commands.filter((c) =>
    `${c.label} ${c.id} ${c.group} ${p.binds[c.id] ?? ""} ${p.midiBinds[c.id] ?? ""}`.toLowerCase().includes(q),
  ), [p.commands, p.binds, p.midiBinds, q]);
  const groups = Array.from(new Set(list.map((c) => c.group)));
  const linked = p.commands.filter((c) => p.binds[c.id] || p.midiBinds[c.id]).length;
  const manifest = () => JSON.stringify(buildControlManifest(p.commands, p.binds, p.midiBinds), null, 2);

  const copy = async () => {
    const ok = await copyText(manifest());
    setCopied(ok ? "ok" : "fail");
    window.setTimeout(() => setCopied("idle"), 1800);
  };

  return (
    <div className="scrim linker-scrim" onMouseDown={p.onClose}>
      <div className="linker" role="dialog" aria-modal="true" aria-label="Control Linker" onMouseDown={(e) => e.stopPropagation()}>
        <div className="linker-head">
          <div className="sheet-title">
            <span className="sheet-icon"><Icon name="command" size={19} /></span>
            <div><h2>Control Linker</h2><p>Stable command IDs, keyboard shortcuts and MIDI CC links — exportable for your app code.</p></div>
          </div>
          <button type="button" className="icon-btn" onClick={p.onClose} aria-label="Close Control Linker"><Icon name="x" size={15} /></button>
        </div>

        <div className="linker-toolbar">
          <label className="search-field">
            <Icon name="search" size={15} />
            <input autoFocus placeholder="Filter commands, IDs, keys or CC numbers" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter commands" />
            {query && <button type="button" className="clear-btn" onClick={() => setQuery("")} aria-label="Clear filter"><Icon name="x" size={12} /></button>}
          </label>
          <span className="linker-count">{linked} of {p.commands.length} linked</span>
        </div>

        {(p.listening || p.midiLearning) && (
          <div className="learn-banner" role="status">
            <span className="learn-pulse" />
            {p.listening
              ? <span>Press the new shortcut for <b>{p.commands.find((c) => c.id === p.listening)?.label}</b>. Press <kbd>Esc</kbd> to cancel.</span>
              : <span>Move a knob or fader on your MIDI controller for <b>{p.commands.find((c) => c.id === p.midiLearning)?.label}</b>. Listening for a CC message.</span>}
            <button type="button" className="btn btn-xs" onClick={() => {
              if (p.listening) p.setListening(null);
              if (p.midiLearning) p.onMidiLearn(null);
            }}>Cancel</button>
          </div>
        )}

        <div className="linker-table">
          <div className="linker-cols"><span>Command</span><span>Keyboard</span><span>MIDI CC</span></div>
          <div className="linker-scroll">
            {groups.map((g) => (
              <div className="linker-group" key={g}>
                <div className="linker-group-title">{g}</div>
                {list.filter((c) => c.group === g).map((c) => (
                  <div className="linker-row" key={c.id}>
                    <div className="linker-cmd">
                      <b>{c.label}</b>
                      <code>{c.id}</code>
                      {c.description && <em>{c.description}</em>}
                    </div>
                    <button type="button" className={`keycap wide ${p.listening === c.id ? "listening" : ""}`}
                      onClick={() => p.setListening(p.listening === c.id ? null : c.id)} aria-label={`Rebind ${c.label} key`}>
                      {p.listening === c.id ? "Press keys…" : p.binds[c.id] ? prettyCombo(p.binds[c.id]) : "Unbound"}
                    </button>
                    <div className="linker-midi">
                      {p.midiLearning === c.id ? (
                        <button type="button" className="link-chip learning" onClick={() => p.onMidiLearn(null)}>Move a knob…</button>
                      ) : p.midiBinds[c.id] ? (
                        <>
                          <button type="button" className="link-chip bound" title="Click to re-learn" onClick={() => p.onMidiLearn(c.id)}>
                            <Icon name="cable" size={12} />{prettyMidi(p.midiBinds[c.id])}
                          </button>
                          <button type="button" className="icon-btn tiny" onClick={() => p.clearMidi(c.id)} aria-label={`Clear MIDI link for ${c.label}`}><Icon name="x" size={12} /></button>
                        </>
                      ) : (
                        <button type="button" className="link-chip" onClick={() => p.onMidiLearn(c.id)}>Learn</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
            {!list.length && (
              <div className="empty linker-empty"><span className="empty-icon"><Icon name="search" size={20} /></span><b>No matching commands</b><span className="dim">Try a label, group, key or CC number.</span></div>
            )}
          </div>
        </div>

        <div className="linker-foot">
          <button type="button" className="btn btn-sm" onClick={p.resetAll}><Icon name="reset" size={14} />Reset all links</button>
          <span className="linker-status">{p.midiStatus}</span>
          <div className="linker-foot-actions">
            <button type="button" className="btn btn-sm" onClick={copy}><Icon name={copied === "ok" ? "check" : "copy"} size={14} />{copied === "ok" ? "Copied" : copied === "fail" ? "Copy failed" : "Copy JSON"}</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => downloadText("practice-room-controls.json", manifest())}><Icon name="download" size={14} />Export JSON</button>
            <button type="button" className="btn btn-sm" onClick={p.onClose}>Done</button>
          </div>
        </div>
      </div>
    </div>
  );
}
