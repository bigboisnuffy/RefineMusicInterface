import type { CSSProperties, ReactNode } from "react";

const PATHS: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5M5.5 9.5V20h4.5v-5.5h4V20h4.5V9.5",
  library: "M4 5.5h3M4 12h3M4 18.5h3M10 5.5h10M10 12h10M10 18.5h10",
  loop: "M17 2.5l3.5 3.5L17 9.5M3.5 11V9a3 3 0 0 1 3-3h14M7 21.5 3.5 18 7 14.5M20.5 13v2a3 3 0 0 1-3 3h-14",
  pulse: "M2.5 12h4l2.5-7 5 14 2.5-7h5",
  sliders: "M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20M14.5 4.5v5M8.5 14.5v5",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20.5 20.5 16 16",
  undo: "M9.5 14.5 4.5 9.5l5-5M4.5 9.5h9.5a5.5 5.5 0 0 1 0 11h-3",
  redo: "M14.5 14.5l5-5-5-5M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3",
  panelLeft: "M3.5 5.5h17v13h-17zM9.5 5.5v13",
  panelRight: "M3.5 5.5h17v13h-17zM15 5.5v13",
  panelBottom: "M3.5 5.5h17v13h-17zM3.5 14.5h17",
  chevronRight: "M9 5.5 15.5 12 9 18.5",
  chevronDown: "M5.5 9 12 15.5 18.5 9",
  back: "M14.5 5.5 8 12l6.5 6.5",
  x: "M6 6l12 12M18 6 6 18",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  check: "M4.5 12.5l4.5 4.5L19.5 6.5",
  restart: "M5 4.5v15M19 5.5 8.5 12 19 18.5z",
  piano: "M3.5 6h17v12h-17zM8 6v7.5M12.5 6v7.5M17 6v7.5M6.2 6v4.2h1.8V6M10.5 6v4.2h2V6M15 6v4.2h2V6",
  music: "M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z",
  folder: "M3.5 6.5h6l2 2h9v10h-17z",
  link: "M10 13.5a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7L11.5 6.3M14 10.5a4 4 0 0 0-5.7 0L5.5 13.3a4 4 0 0 0 5.7 5.7l1.3-1.3",
  upload: "M12 16V4M7.5 8.5 12 4l4.5 4.5M4.5 15.5v3.5h15v-3.5",
  download: "M12 4v12M7.5 11.5 12 16l4.5-4.5M4.5 15.5v3.5h15v-3.5",
  copy: "M8.5 8.5h10v10h-10zM5.5 15.5v-10h10",
  settings: "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5l1.6 1.2-1.7 2.9-1.9-.7a7 7 0 0 1-2 1.2L15 20h-6l-.4-1.9a7 7 0 0 1-2-1.2l-1.9.7-1.7-2.9 1.6-1.2a7 7 0 0 1 0-2.3L3 10.1l1.7-2.9 1.9.7a7 7 0 0 1 2-1.2L9 4.8h6l.4 1.9a7 7 0 0 1 2 1.2l1.9-.7 1.7 2.9-1.6 1.2a7 7 0 0 1 0 2.2z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2",
  trash: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6v.2",
  cable: "M7 3.5v5M17 3.5v5M4.5 8.5h15v3a7.5 7.5 0 0 1-15 0zM12 18.5V21.5",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  command: "M9 6.5a2.5 2.5 0 1 0-2.5 2.5H17a2.5 2.5 0 1 0-2.5-2.5v11a2.5 2.5 0 1 0 2.5-2.5H6.5A2.5 2.5 0 1 0 9 17.5z",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z",
  waveform: "M4 10v4M8 6.5v11M12 4v16M16 7.5v9M20 10v4",
  arrowRight: "M5 12h14M13.5 6.5 19 12l-5.5 5.5",
  eye: "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  focus: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  save: "M5 4.5h11l3.5 3.5v11.5h-14.5zM8 4.5v5h7v-5M8 19.5v-6h8v6",
  reset: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.5V9H9",
  play: "M7 4.5 19 12 7 19.5z",
  pause: "M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z",
  guitar: "M4 4.5v15M8 4.5v15M12 4.5v15M16 4.5v15M20 4.5v15M4 8.5h16M4 11.5h16M4 14.5h16M4 17h16",
  alert: "M12 3.5 22 20H2zM12 9.5v4.5M12 17.2v.2",
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName | string; size?: number; className?: string }) {
  const filled = name === "play" || name === "pause";
  return (
    <svg className={`ic ${className ?? ""}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] ?? PATHS.info} />
    </svg>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "md", label }: {
  value: T;
  options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  size?: "sm" | "md" | "lg";
  label?: string;
}) {
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const style = { "--seg-n": options.length, "--seg-i": idx } as CSSProperties;
  return (
    <div className={`seg seg-${size}`} style={style} role="group" aria-label={label}>
      {options.length > 1 && <span className="seg-thumb" aria-hidden="true" />}
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} disabled={o.disabled} data-on={o.value === value || undefined}
          aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={`sw ${on ? "on" : ""}`} onClick={() => onChange(!on)}><i /></button>
  );
}
