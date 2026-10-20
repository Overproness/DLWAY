import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import type { EditorSettings } from "@/components/studio/StudioShell";

interface AIAssistantQuickSettingsCardProps {
  settings: EditorSettings;
  onSet: <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => void;
}

/** The lightweight editor-level AI toggles (auto-complete/suggestion delay) — distinct from the
 *  Copilot provider/agent-mode cards below, which configure the separate `AISettings` blob. */
export const AIAssistantQuickSettingsCard = memo(function AIAssistantQuickSettingsCard({ settings, onSet }: AIAssistantQuickSettingsCardProps) {
  return (
    <Card className="p-6">
      <h3 className="text-sm font-semibold mb-2">Editor suggestions</h3>
      <p className="mb-5 text-xs text-muted-foreground">Standard language suggestions run in the editor. AI inline completions are controlled separately in global AI settings and run when explicitly requested.</p>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <span className="text-xs">Auto-complete</span>
          <Switch checked={settings.autoComplete} onCheckedChange={(v) => onSet("autoComplete", v)} />
        </div>
        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <span>Suggestion Delay</span>
            <span className="font-mono text-muted-foreground">{settings.suggestionDelay}ms</span>
          </div>
          <Slider
            value={[settings.suggestionDelay]}
            min={100}
            max={1000}
            step={50}
            onValueChange={([v]) => onSet("suggestionDelay", v)}
          />
        </div>
      </div>
    </Card>
  );
});
