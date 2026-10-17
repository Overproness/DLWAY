// settings/AiSwitchesCard.tsx
// The switches that turn AI off for this workspace or for the project that is open (lib/ai/switches.ts).
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { getActiveProjectId } from "@/lib/project-store";
import { isAiEnabled, setAiSwitch, type AiFeature } from "@/lib/ai/switches";

const ROWS: { feature: AiFeature; label: string; hint: string }[] = [
  { feature: "model", label: "Language model (Copilot)", hint: "Sends your words and the files it reads to the provider you chose. Off: Copilot cannot be asked." },
  { feature: "assist", label: "Assistants that work from rules", hint: "The question box, insights and explanations. They run in this browser and send nothing." },
];

export function AiSwitchesCard() {
  const project = getActiveProjectId();
  const [, bump] = useState(0);
  const set = (feature: AiFeature, on: boolean, projectScope: boolean) => {
    setAiSwitch(feature, on, projectScope ? { projectId: project } : {});
    bump((n) => n + 1);
  };
  return (
    <Card id="ai-switches" className="p-6 scroll-mt-4">
      <h3 className="text-sm font-semibold mb-1">Turn AI off</h3>
      <p className="text-xs text-muted-foreground mb-4">Switch a kind of AI off for everything in this browser, or just for the project that is open.</p>
      <div className="grid gap-4">
        {ROWS.map((r) => (
          <div key={r.feature} className="grid gap-1.5">
            <div className="text-xs font-medium">{r.label}</div>
            <p className="text-[11px] text-muted-foreground">{r.hint}</p>
            <label className="flex items-center justify-between text-xs">
              On in this workspace
              <Switch aria-label={`${r.label}: on in this workspace`} checked={isAiEnabled(r.feature)} onCheckedChange={(on) => set(r.feature, on, false)} />
            </label>
            {project && (
              <label className="flex items-center justify-between text-xs">
                On in this project
                <Switch aria-label={`${r.label}: on in this project`} checked={isAiEnabled(r.feature, project)} disabled={!isAiEnabled(r.feature)} onCheckedChange={(on) => set(r.feature, on, true)} />
              </label>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
