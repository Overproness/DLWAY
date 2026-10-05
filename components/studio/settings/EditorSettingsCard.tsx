import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EditorSettings } from "@/components/studio/StudioShell";

const FONT_FAMILIES = [
  { label: "Fira Code", value: "'Fira Code', monospace" },
  { label: "Cascadia Code", value: "'Cascadia Code', monospace" },
  { label: "JetBrains Mono", value: "'JetBrains Mono', monospace" },
  { label: "Consolas", value: "Consolas, monospace" },
  { label: "Monospace", value: "monospace" },
];

interface EditorSettingsCardProps {
  settings: EditorSettings;
  onSet: <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => void;
}

export const EditorSettingsCard = memo(function EditorSettingsCard({ settings, onSet }: EditorSettingsCardProps) {
  return (
    <Card className="p-6">
      <h3 className="text-sm font-semibold mb-5">Editor</h3>
      <div className="space-y-5">
        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <span>Font Size</span>
            <span className="font-mono text-muted-foreground">{settings.fontSize}px</span>
          </div>
          <Slider
            value={[settings.fontSize]}
            min={10}
            max={28}
            step={1}
            onValueChange={([v]) => onSet("fontSize", v)}
          />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Font Family</span>
          <Select value={settings.fontFamily} onValueChange={(value) => onSet("fontFamily", value)}>
            <SelectTrigger className="text-xs bg-muted h-8 w-auto min-w-[10rem]">
              <SelectValue placeholder="Custom" />
            </SelectTrigger>
            <SelectContent>
              {FONT_FAMILIES.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Tab Size</span>
          <div className="flex gap-1">
            {[2, 4, 8].map((s) => (
              <Button
                key={s}
                variant={settings.tabSize === s ? "default" : "outline"}
                size="sm"
                className="h-7 w-10 text-xs"
                onClick={() => onSet("tabSize", s)}
              >
                {s}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Word Wrap</span>
          <Switch checked={settings.wordWrap === "on"} onCheckedChange={(v) => onSet("wordWrap", v ? "on" : "off")} />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Minimap</span>
          <Switch checked={settings.minimap} onCheckedChange={(v) => onSet("minimap", v)} />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Line Numbers</span>
          <Switch checked={settings.lineNumbers === "on"} onCheckedChange={(v) => onSet("lineNumbers", v ? "on" : "off")} />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Cursor Style</span>
          <div className="flex gap-1">
            {(["smooth", "blink", "solid"] as const).map((s) => (
              <Button
                key={s}
                variant={settings.cursorBlinking === s ? "default" : "outline"}
                size="sm"
                className="h-7 px-2 text-xs capitalize"
                onClick={() => onSet("cursorBlinking", s)}
              >
                {s}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Line Highlight</span>
          <div className="flex gap-1">
            {(["none", "gutter", "line", "all"] as const).map((s) => (
              <Button
                key={s}
                variant={settings.renderLineHighlight === s ? "default" : "outline"}
                size="sm"
                className="h-7 px-2 text-xs capitalize"
                onClick={() => onSet("renderLineHighlight", s)}
              >
                {s}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Format on Paste</span>
          <Switch checked={settings.formatOnPaste} onCheckedChange={(v) => onSet("formatOnPaste", v)} />
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs">Format on Save</span>
          <Switch checked={settings.formatOnSave} onCheckedChange={(v) => onSet("formatOnSave", v)} />
        </div>
      </div>
    </Card>
  );
});
