import { useState } from "react";
import { Check, Copy, Download, Guitar, Layout, Palette, RotateCcw, SlidersHorizontal, Upload } from "lucide-react";
import {
  ACCENT_PRESETS,
  DEFAULT_CUSTOMIZATION,
  THEME_PRESETS,
  sanitizeCustomization,
  type AccentId,
  type ChordBlockMode,
  type ChordDiagramSize,
  type DensityId,
  type RadiusId,
  type ThemeId,
  type UiCustomization,
} from "./customize";
import { copyText, downloadText } from "./controls";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Switch } from "./components/ui/switch";
import { Slider } from "./components/ui/slider";
import { Button } from "./components/ui/button";
import { Separator } from "./components/ui/separator";
import { cn } from "./lib/utils";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-[var(--foreground)]">{label}</div>
        {hint && <div className="text-[11px] text-[var(--muted-foreground)]">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function PillGroup<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={cn(
            "rounded-[calc(var(--r-sm)-2px)] px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
            value === o.id
              ? "bg-[var(--primary)] text-[var(--primary-foreground)] shadow-xs"
              : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function CustomizeSheet({
  value,
  onChange,
  onClose,
}: {
  value: UiCustomization;
  onChange: (next: UiCustomization) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);

  const patch = <K extends keyof UiCustomization>(key: K, val: UiCustomization[K]) => {
    onChange({ ...value, [key]: val });
  };

  const handleCopy = async () => {
    const ok = await copyText(JSON.stringify(value, null, 2));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const handleImport = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          onChange(sanitizeCustomization(parsed));
          setImportErr(null);
        } catch {
          setImportErr("Invalid JSON preset file.");
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-[680px] max-h-[86vh] flex flex-col gap-0 p-0">
        <DialogHeader className="pr-14">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--blue-soft)] text-[var(--blue-hi)]">
              <SlidersHorizontal className="h-4.5 w-4.5" />
            </span>
            <div>
              <DialogTitle>Customize UI</DialogTitle>
              <DialogDescription>
                Tune theme, accent, layout proportions, chord diagrams on blocks, and visibility. Saved automatically.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Tabs defaultValue="appearance" className="flex flex-1 min-h-0 flex-col">
          <div className="border-b border-[var(--hairline)] px-5 py-2.5">
            <TabsList className="grid w-full grid-cols-3 h-9">
              <TabsTrigger value="appearance"><Palette className="h-3.5 w-3.5" />Appearance</TabsTrigger>
              <TabsTrigger value="chords"><Guitar className="h-3.5 w-3.5" />Chord Blocks</TabsTrigger>
              <TabsTrigger value="layout"><Layout className="h-3.5 w-3.5" />Layout & Chrome</TabsTrigger>
            </TabsList>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
            <TabsContent value="appearance" className="space-y-4">
              <div>
                <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  Surface theme
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {(Object.keys(THEME_PRESETS) as ThemeId[]).map((id) => {
                    const t = THEME_PRESETS[id];
                    const active = value.theme === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => patch("theme", id)}
                        className={cn(
                          "flex flex-col items-center gap-1.5 rounded-[var(--r-sm)] border p-2 transition-all cursor-pointer",
                          active
                            ? "border-[var(--primary)] bg-[var(--blue-soft)] ring-1 ring-[var(--primary)]/40"
                            : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--hairline-3)]",
                        )}
                      >
                        <span
                          className="h-6 w-full rounded-[4px] border"
                          style={{ background: t.s1, borderColor: t.hairline2 }}
                        />
                        <span className="text-[11px] font-medium text-[var(--foreground)]">{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                  Accent color
                </div>
                <div className="grid grid-cols-7 gap-2">
                  {(Object.keys(ACCENT_PRESETS) as AccentId[]).map((id) => {
                    const a = ACCENT_PRESETS[id];
                    const active = value.accent === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => patch("accent", id)}
                        className={cn(
                          "flex flex-col items-center gap-1 rounded-[var(--r-sm)] border p-1.5 transition-all cursor-pointer",
                          active
                            ? "border-[var(--primary)] bg-[var(--blue-soft)]"
                            : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--hairline-3)]",
                        )}
                      >
                        <span
                          className="flex h-5 w-5 items-center justify-center rounded-full"
                          style={{ background: a.main, color: a.fg }}
                        >
                          {active && <Check className="h-3 w-3" />}
                        </span>
                        <span className="text-[10px] font-medium text-[var(--muted-foreground)]">{a.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <Separator />

              <Row label="Corner radius" hint="Applies to cards, dialogs, buttons, and inputs.">
                <PillGroup<RadiusId>
                  value={value.radius}
                  onChange={(v) => patch("radius", v)}
                  options={[
                    { id: "sharp", label: "Sharp" },
                    { id: "balanced", label: "Balanced" },
                    { id: "soft", label: "Soft" },
                    { id: "pill", label: "Pill" },
                  ]}
                />
              </Row>

              <Row label="Chart density" hint="Controls block padding, height, and spacing.">
                <PillGroup<DensityId>
                  value={value.density}
                  onChange={(v) => patch("density", v)}
                  options={[
                    { id: "compact", label: "Compact" },
                    { id: "comfortable", label: "Normal" },
                    { id: "spacious", label: "Spacious" },
                  ]}
                />
              </Row>

              <div className="py-2">
                <div className="mb-2 flex items-center justify-between text-[12.5px]">
                  <span className="font-medium text-[var(--foreground)]">Chord text scale</span>
                  <span className="font-mono text-[11px] text-[var(--muted-foreground)]">{value.chordScale}%</span>
                </div>
                <Slider
                  min={80}
                  max={140}
                  step={5}
                  value={[value.chordScale]}
                  onValueChange={([v]) => patch("chordScale", v)}
                  aria-label="Chord text scale"
                />
              </div>
            </TabsContent>

            <TabsContent value="chords" className="space-y-2">
              <Row label="Diagrams on blocks" hint="Show guitar chord shapes directly on each bar card.">
                <PillGroup<ChordBlockMode>
                  value={value.chordBlockMode}
                  onChange={(v) => patch("chordBlockMode", v)}
                  options={[
                    { id: "all", label: "All bars" },
                    { id: "active", label: "Playing only" },
                    { id: "off", label: "Hidden" },
                  ]}
                />
              </Row>

              <Row label="Diagram size" hint="Adjust how large each guitar voicing renders on blocks.">
                <PillGroup<ChordDiagramSize>
                  value={value.chordDiagramSize}
                  onChange={(v) => patch("chordDiagramSize", v)}
                  options={[
                    { id: "sm", label: "Small" },
                    { id: "md", label: "Medium" },
                    { id: "lg", label: "Large" },
                  ]}
                />
              </Row>

              <Separator className="my-2" />

              <Row label="Split-bar chord diagrams" hint="Show individual diagrams when a bar contains two chords.">
                <Switch
                  checked={value.showSplitDiagrams}
                  onCheckedChange={(v) => patch("showSplitDiagrams", v)}
                  aria-label="Split-bar chord diagrams"
                />
              </Row>

              <Row label="Fret numbers on blocks" hint="Display compact tuning text like 320003 beneath diagrams.">
                <Switch
                  checked={value.showFretTextOnBlocks}
                  onCheckedChange={(v) => patch("showFretTextOnBlocks", v)}
                  aria-label="Fret numbers on blocks"
                />
              </Row>

              <Row label="Live diagram in transport" hint="Show the currently playing guitar chord beside Now Playing.">
                <Switch
                  checked={value.showNowPlayingDiagram}
                  onCheckedChange={(v) => patch("showNowPlayingDiagram", v)}
                  aria-label="Live diagram in transport"
                />
              </Row>

              <Row label="Highlight active chord dots" hint="Glow the guitar chord dots on the block as the song plays.">
                <Switch
                  checked={value.showFingerHighlight}
                  onCheckedChange={(v) => patch("showFingerHighlight", v)}
                  aria-label="Highlight active chord dots"
                />
              </Row>
            </TabsContent>

            <TabsContent value="layout" className="space-y-2">
              <div className="space-y-3 pb-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[12px]">
                    <span className="font-medium">Left panel width</span>
                    <span className="font-mono text-[11px] text-[var(--muted-foreground)]">{value.sideWidth}px</span>
                  </div>
                  <Slider
                    min={220}
                    max={420}
                    step={8}
                    value={[value.sideWidth]}
                    onValueChange={([v]) => patch("sideWidth", v)}
                    aria-label="Left panel width"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[12px]">
                    <span className="font-medium">Right inspector width</span>
                    <span className="font-mono text-[11px] text-[var(--muted-foreground)]">{value.inspectorWidth}px</span>
                  </div>
                  <Slider
                    min={260}
                    max={460}
                    step={8}
                    value={[value.inspectorWidth]}
                    onValueChange={([v]) => patch("inspectorWidth", v)}
                    aria-label="Right inspector width"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[12px]">
                    <span className="font-medium">Bottom dock height</span>
                    <span className="font-mono text-[11px] text-[var(--muted-foreground)]">{value.dockHeight}px</span>
                  </div>
                  <Slider
                    min={120}
                    max={260}
                    step={4}
                    value={[value.dockHeight]}
                    onValueChange={([v]) => patch("dockHeight", v)}
                    aria-label="Bottom dock height"
                  />
                </div>
              </div>

              <Separator className="my-2" />

              <div className="grid grid-cols-2 gap-x-6">
                <Row label="Title bar pills">
                  <Switch checked={value.showTitlePills} onCheckedChange={(v) => patch("showTitlePills", v)} />
                </Row>
                <Row label="Timeline scrubber">
                  <Switch checked={value.showTimeline} onCheckedChange={(v) => patch("showTimeline", v)} />
                </Row>
                <Row label="Section tags">
                  <Switch checked={value.showSectionTags} onCheckedChange={(v) => patch("showSectionTags", v)} />
                </Row>
                <Row label="Bar numbers">
                  <Switch checked={value.showBarNumbers} onCheckedChange={(v) => patch("showBarNumbers", v)} />
                </Row>
                <Row label="Beat dots on bars">
                  <Switch checked={value.showBeatDots} onCheckedChange={(v) => patch("showBeatDots", v)} />
                </Row>
                <Row label="Bottom status bar">
                  <Switch checked={value.showStatusBar} onCheckedChange={(v) => patch("showStatusBar", v)} />
                </Row>
                <Row label="Live FPS meter">
                  <Switch checked={value.showFps} onCheckedChange={(v) => patch("showFps", v)} />
                </Row>
              </div>
              {importErr && <p className="text-xs text-[#ff453a]">{importErr}</p>}
            </TabsContent>
          </div>
        </Tabs>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onChange({ ...DEFAULT_CUSTOMIZATION })}>
            <RotateCcw className="h-3.5 w-3.5" />Reset defaults
          </Button>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="sm" onClick={handleImport}>
              <Upload className="h-3.5 w-3.5" />Import
            </Button>
            <Button variant="outline" size="sm" onClick={handleCopy}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => downloadText("practice-room-ui.json", JSON.stringify(value, null, 2))}>
              <Download className="h-3.5 w-3.5" />Export
            </Button>
            <Button size="sm" onClick={onClose}>Done</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
