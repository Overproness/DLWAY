import { useState } from "react";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/hooks/use-theme";
import { Sun, Moon, Monitor } from "lucide-react";

const shortcuts = [
  { keys: "⌘ + S", action: "Save File" },
  { keys: "⌘ + R", action: "Run Code" },
  { keys: "⌘ + K", action: "Command Palette" },
  { keys: "⌘ + P", action: "Quick Open File" },
  { keys: "⌘ + Shift + F", action: "Search in Files" },
  { keys: "⌘ + /", action: "Toggle Comment" },
  { keys: "⌘ + Z", action: "Undo" },
  { keys: "⌘ + Shift + Z", action: "Redo" },
  { keys: "⌘ + D", action: "Select Next Occurrence" },
  { keys: "Alt + ↑/↓", action: "Move Line Up/Down" },
];

export function SettingsPanel() {
  const { theme, setTheme } = useTheme();
  const [fontSize, setFontSize] = useState(14);
  const [tabSize, setTabSize] = useState(4);
  const [wordWrap, setWordWrap] = useState(false);
  const [minimap, setMinimap] = useState(true);
  const [lineNumbers, setLineNumbers] = useState(true);
  const [autoComplete, setAutoComplete] = useState(true);
  const [suggestionDelay, setSuggestionDelay] = useState(300);

  const themeOptions: { value: string; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "System", icon: Monitor },
  ];

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Settings</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-2xl mx-auto p-8 space-y-6">
          {/* Editor Settings */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">Editor</h3>
            <div className="space-y-5">
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span>Font Size</span>
                  <span className="font-mono text-muted-foreground">{fontSize}px</span>
                </div>
                <Slider value={[fontSize]} min={12} max={24} step={1} onValueChange={([v]) => setFontSize(v)} />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Tab Size</span>
                <div className="flex gap-1">
                  {[2, 4].map(s => (
                    <Button
                      key={s}
                      variant={tabSize === s ? "default" : "outline"}
                      size="sm"
                      className="h-7 w-10 text-xs"
                      onClick={() => setTabSize(s)}
                    >
                      {s}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Word Wrap</span>
                <Switch checked={wordWrap} onCheckedChange={setWordWrap} />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Minimap</span>
                <Switch checked={minimap} onCheckedChange={setMinimap} />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Line Numbers</span>
                <Switch checked={lineNumbers} onCheckedChange={setLineNumbers} />
              </div>
            </div>
          </Card>

          {/* Theme */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">Theme</h3>
            <div className="flex gap-2">
              {themeOptions.map(opt => (
                <Button
                  key={opt.value}
                  variant={theme === opt.value ? "default" : "outline"}
                  className="flex-1 gap-2 text-xs"
                  onClick={() => setTheme(opt.value as any)}
                >
                  <opt.icon className="h-4 w-4" /> {opt.label}
                </Button>
              ))}
            </div>
          </Card>

          {/* AI Settings */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">AI Assistant</h3>
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs">Auto-complete</span>
                <Switch checked={autoComplete} onCheckedChange={setAutoComplete} />
              </div>
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span>Suggestion Delay</span>
                  <span className="font-mono text-muted-foreground">{suggestionDelay}ms</span>
                </div>
                <Slider value={[suggestionDelay]} min={100} max={1000} step={50} onValueChange={([v]) => setSuggestionDelay(v)} />
              </div>
            </div>
          </Card>

          {/* Keyboard Shortcuts */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">Keyboard Shortcuts</h3>
            <div className="space-y-2">
              {shortcuts.map(s => (
                <div key={s.action} className="flex items-center justify-between text-xs py-1.5 border-b border-studio-border last:border-0">
                  <span className="text-muted-foreground">{s.action}</span>
                  <kbd className="px-2 py-0.5 rounded bg-muted text-[10px] font-mono">{s.keys}</kbd>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </ScrollArea>
    </div>
  );
}
