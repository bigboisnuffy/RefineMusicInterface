export type AccentId = "blue" | "emerald" | "amber" | "violet" | "rose" | "cyan" | "mono";
export type ThemeId = "graphite" | "oled" | "slate" | "charcoal" | "studio-light";
export type RadiusId = "sharp" | "balanced" | "soft" | "pill";
export type DensityId = "compact" | "comfortable" | "spacious";
export type ChordBlockMode = "all" | "active" | "off";
export type ChordDiagramSize = "sm" | "md" | "lg";
export type NashvilleMode = "off" | "on" | "both";
export type NumeralSystem = "arabic" | "roman";

export type StretchQuality = "default" | "cheaper";

export type UiCustomization = {
  theme: ThemeId;
  accent: AccentId;
  radius: RadiusId;
  density: DensityId;
  chordBlockMode: ChordBlockMode;
  chordDiagramSize: ChordDiagramSize;
  showSplitDiagrams: boolean;
  showFretTextOnBlocks: boolean;
  showNowPlayingDiagram: boolean;
  showFingerHighlight: boolean;
  showTitlePills: boolean;
  showTimeline: boolean;
  showSectionTags: boolean;
  showBarNumbers: boolean;
  showBeatDots: boolean;
  showStatusBar: boolean;
  sideWidth: number;
  inspectorWidth: number;
  dockHeight: number;
  chordScale: number;
  nashvilleMode: NashvilleMode;
  nashvilleFromRelativeMajor: boolean;
  numberSystem: NumeralSystem;
  stretchQuality: StretchQuality;
};

export const DEFAULT_CUSTOMIZATION: UiCustomization = {
  theme: "graphite",
  accent: "blue",
  radius: "soft",
  density: "comfortable",
  chordBlockMode: "all",
  chordDiagramSize: "md",
  showSplitDiagrams: true,
  showFretTextOnBlocks: false,
  showNowPlayingDiagram: true,
  showFingerHighlight: true,
  showTitlePills: true,
  showTimeline: true,
  showSectionTags: true,
  showBarNumbers: true,
  showBeatDots: true,
  showStatusBar: true,
  sideWidth: 200,
  inspectorWidth: 196,
  dockHeight: 164,
  chordScale: 100,
  nashvilleMode: "both",
  nashvilleFromRelativeMajor: false,
  numberSystem: "roman",
  stretchQuality: "cheaper",
};

export const ACCENT_PRESETS: Record<AccentId, { label: string; main: string; hi: string; soft: string; fg: string }> = {
  blue:    { label: "Blue",    main: "#0a84ff", hi: "#409cff", soft: "rgba(10, 132, 255, 0.16)", fg: "#ffffff" },
  emerald: { label: "Emerald", main: "#10b981", hi: "#34d399", soft: "rgba(16, 185, 129, 0.16)", fg: "#042f2e" },
  amber:   { label: "Amber",   main: "#f59e0b", hi: "#fbbf24", soft: "rgba(245, 158, 11, 0.16)", fg: "#1c1202" },
  violet:  { label: "Violet",  main: "#8b5cf6", hi: "#a78bfa", soft: "rgba(139, 92, 246, 0.18)", fg: "#ffffff" },
  rose:    { label: "Rose",    main: "#f43f5e", hi: "#fb7185", soft: "rgba(244, 63, 94, 0.16)",  fg: "#ffffff" },
  cyan:    { label: "Cyan",    main: "#06b6d4", hi: "#22d3ee", soft: "rgba(6, 182, 212, 0.16)",  fg: "#082f49" },
  mono:    { label: "Mono",    main: "#e4e4e7", hi: "#ffffff", soft: "rgba(228, 228, 231, 0.15)", fg: "#09090b" },
};

export const THEME_PRESETS: Record<ThemeId, {
  label: string;
  canvas: string;
  canvas2: string;
  panel: string;
  s1: string;
  s2: string;
  s3: string;
  s4: string;
  s5: string;
  text: string;
  text2: string;
  text3: string;
  hairline: string;
  hairline2: string;
  hairline3: string;
  isLight?: boolean;
}> = {
  graphite: {
    label: "Graphite",
    canvas: "#0b0b0d", canvas2: "#0f0f11", panel: "#111113",
    s1: "#151517", s2: "#1b1b1e", s3: "#232327", s4: "#2c2c31", s5: "#36363c",
    text: "#f5f5f7", text2: "#a1a1a6", text3: "#6e6e73",
    hairline: "rgba(255,255,255,0.075)", hairline2: "rgba(255,255,255,0.13)", hairline3: "rgba(255,255,255,0.2)",
  },
  oled: {
    label: "OLED",
    canvas: "#000000", canvas2: "#050506", panel: "#08080a",
    s1: "#0e0e11", s2: "#141418", s3: "#1c1c21", s4: "#25252b", s5: "#2f2f37",
    text: "#ffffff", text2: "#a8a8b3", text3: "#6d6d78",
    hairline: "rgba(255,255,255,0.09)", hairline2: "rgba(255,255,255,0.16)", hairline3: "rgba(255,255,255,0.24)",
  },
  slate: {
    label: "Slate",
    canvas: "#0b1120", canvas2: "#0f172a", panel: "#111a2e",
    s1: "#162036", s2: "#1c2842", s3: "#243352", s4: "#2e4066", s5: "#384d7a",
    text: "#f1f5f9", text2: "#94a3b8", text3: "#64748b",
    hairline: "rgba(148,163,184,0.14)", hairline2: "rgba(148,163,184,0.22)", hairline3: "rgba(148,163,184,0.32)",
  },
  charcoal: {
    label: "Warm",
    canvas: "#12100e", canvas2: "#171411", panel: "#1a1613",
    s1: "#1f1b17", s2: "#26211c", s3: "#302923", s4: "#3a322b", s5: "#463c33",
    text: "#faf7f2", text2: "#b5aba0", text3: "#7d746a",
    hairline: "rgba(250,247,242,0.08)", hairline2: "rgba(250,247,242,0.14)", hairline3: "rgba(250,247,242,0.22)",
  },
  "studio-light": {
    label: "Light",
    canvas: "#f3f4f6", canvas2: "#ffffff", panel: "#fafafa",
    s1: "#ffffff", s2: "#f1f2f5", s3: "#e5e7eb", s4: "#d8dbe2", s5: "#c8cdd7",
    text: "#0f172a", text2: "#475569", text3: "#64748b",
    hairline: "rgba(15,23,42,0.09)", hairline2: "rgba(15,23,42,0.16)", hairline3: "rgba(15,23,42,0.26)",
    isLight: true,
  },
};

export const RADIUS_MAP: Record<RadiusId, { sm: string; md: string; lg: string; card: string; base: string }> = {
  sharp:    { sm: "3px",  md: "5px",  lg: "7px",  card: "6px",  base: "4px"  },
  balanced: { sm: "6px",  md: "9px",  lg: "12px", card: "10px", base: "9px"  },
  soft:     { sm: "8px",  md: "12px", lg: "16px", card: "14px", base: "12px" },
  pill:     { sm: "12px", md: "16px", lg: "22px", card: "20px", base: "16px" },
};

export const DENSITY_MAP: Record<DensityId, { pad: string; gap: string; minH: string; fontMul: number }> = {
  compact:     { pad: "10px 13px 11px", gap: "12px", minH: "116px", fontMul: 0.95 },
  comfortable: { pad: "15px 18px 16px", gap: "18px", minH: "150px", fontMul: 1.15 },
  spacious:    { pad: "18px 21px 19px", gap: "22px", minH: "185px", fontMul: 1.25 },
};

export const DIAGRAM_SIZE_PX: Record<ChordDiagramSize, number> = {
  sm: 40,
  md: 56,
  lg: 72,
};

const STORAGE_KEY = "practice-room.ui-customization.v1";

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeCustomization(raw: unknown): UiCustomization {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_CUSTOMIZATION;
  return {
    theme: o.theme && typeof o.theme === "string" && o.theme in THEME_PRESETS ? (o.theme as ThemeId) : d.theme,
    accent: o.accent && typeof o.accent === "string" && o.accent in ACCENT_PRESETS ? (o.accent as AccentId) : d.accent,
    radius: o.radius && typeof o.radius === "string" && o.radius in RADIUS_MAP ? (o.radius as RadiusId) : d.radius,
    density: o.density && typeof o.density === "string" && o.density in DENSITY_MAP ? (o.density as DensityId) : d.density,
    chordBlockMode: o.chordBlockMode === "active" || o.chordBlockMode === "off" ? o.chordBlockMode : "all",
    chordDiagramSize: o.chordDiagramSize === "sm" || o.chordDiagramSize === "lg" ? o.chordDiagramSize : "md",
    showSplitDiagrams: o.showSplitDiagrams !== false,
    showFretTextOnBlocks: o.showFretTextOnBlocks === true,
    showNowPlayingDiagram: o.showNowPlayingDiagram !== false,
    showFingerHighlight: o.showFingerHighlight !== false,
    showTitlePills: o.showTitlePills !== false,
    showTimeline: o.showTimeline !== false,
    showSectionTags: o.showSectionTags !== false,
    showBarNumbers: o.showBarNumbers !== false,
    showBeatDots: o.showBeatDots !== false,
    showStatusBar: o.showStatusBar !== false,
    sideWidth: clampNum(o.sideWidth, 160, 300, d.sideWidth),
    inspectorWidth: clampNum(o.inspectorWidth, 170, 300, d.inspectorWidth),
    dockHeight: clampNum(o.dockHeight, 120, 260, d.dockHeight),
    chordScale: clampNum(o.chordScale, 80, 140, d.chordScale),
    nashvilleMode: o.nashvilleMode === "on" || o.nashvilleMode === "both" ? o.nashvilleMode : "off",
    nashvilleFromRelativeMajor: o.nashvilleFromRelativeMajor === true,
    numberSystem: o.numberSystem === "arabic" ? "arabic" : "roman",
    stretchQuality: o.stretchQuality === "default" ? "default" : "cheaper",
  };
}

export function loadCustomization(): UiCustomization {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CUSTOMIZATION };
    return sanitizeCustomization(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CUSTOMIZATION };
  }
}

export function saveCustomization(c: UiCustomization) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch {
    /* storage unavailable */
  }
}

export function applyCustomizationToRoot(c: UiCustomization) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const t = THEME_PRESETS[c.theme];
  const a = ACCENT_PRESETS[c.accent];
  const r = RADIUS_MAP[c.radius];
  const d = DENSITY_MAP[c.density];

  root.dataset.theme = c.theme;
  root.classList.toggle("dark", !t.isLight);
  root.classList.toggle("light-theme", !!t.isLight);

  // Legacy app tokens
  root.style.setProperty("--canvas", t.canvas);
  root.style.setProperty("--canvas-2", t.canvas2);
  root.style.setProperty("--panel-bg", t.panel);
  root.style.setProperty("--surface-1", t.s1);
  root.style.setProperty("--surface-2", t.s2);
  root.style.setProperty("--surface-3", t.s3);
  root.style.setProperty("--surface-4", t.s4);
  root.style.setProperty("--surface-5", t.s5);
  root.style.setProperty("--text", t.text);
  root.style.setProperty("--text-2", t.text2);
  root.style.setProperty("--text-3", t.text3);
  root.style.setProperty("--hairline", t.hairline);
  root.style.setProperty("--hairline-2", t.hairline2);
  root.style.setProperty("--hairline-3", t.hairline3);

  root.style.setProperty("--blue", a.main);
  root.style.setProperty("--blue-hi", a.hi);
  root.style.setProperty("--blue-soft", a.soft);
  root.style.setProperty("--accent-fg", a.fg);

  root.style.setProperty("--r-sm", r.sm);
  root.style.setProperty("--r-md", r.md);
  root.style.setProperty("--r-lg", r.lg);
  root.style.setProperty("--card-radius", r.card);

  // shadcn/ui tokens mapped dynamically
  root.style.setProperty("--background", t.canvas);
  root.style.setProperty("--foreground", t.text);
  root.style.setProperty("--card", t.s1);
  root.style.setProperty("--card-foreground", t.text);
  root.style.setProperty("--popover", t.s2);
  root.style.setProperty("--popover-foreground", t.text);
  root.style.setProperty("--primary", a.main);
  root.style.setProperty("--primary-foreground", a.fg);
  root.style.setProperty("--secondary", t.s3);
  root.style.setProperty("--secondary-foreground", t.text);
  root.style.setProperty("--muted", t.s2);
  root.style.setProperty("--muted-foreground", t.text2);
  root.style.setProperty("--accent", t.s3);
  root.style.setProperty("--accent-foreground", t.text);
  root.style.setProperty("--destructive", "#ff453a");
  root.style.setProperty("--destructive-foreground", "#ffffff");
  root.style.setProperty("--border", t.hairline2);
  root.style.setProperty("--input", t.hairline2);
  root.style.setProperty("--ring", a.main);
  root.style.setProperty("--radius", r.base);

  // Layout & density custom variables
  root.style.setProperty("--side-w", `${c.sideWidth}px`);
  root.style.setProperty("--insp-w", `${c.inspectorWidth}px`);
  root.style.setProperty("--dock-h", `${c.dockHeight}px`);
  root.style.setProperty("--bar-pad", d.pad);
  root.style.setProperty("--bar-gap", d.gap);
  root.style.setProperty("--bar-min-h", d.minH);
  root.style.setProperty("--chord-scale", `${(c.chordScale / 100) * d.fontMul}`);
  root.style.setProperty("--cd-size", `${DIAGRAM_SIZE_PX[c.chordDiagramSize]}px`);
}
