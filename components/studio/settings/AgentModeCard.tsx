import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Wand2 } from "lucide-react";
import type { AISettings } from "@/lib/account-store";
import { ANTHROPIC_MODELS } from "@/lib/copilot/models";

interface AgentModeCardProps {
  agentMode: AISettings["agentMode"];
  userMemory: string;
  onUpdateAgentMode: <K extends keyof AISettings["agentMode"]>(key: K, value: AISettings["agentMode"][K]) => void;
  onUpdateUserMemory: (value: string) => void;
  onGenerateDlwayMd: () => void;
  generatingMemory: boolean;
  onSave: () => void;
  saved: boolean;
}

export const AgentModeCard = memo(function AgentModeCard({
  agentMode,
  userMemory,
  onUpdateAgentMode,
  onUpdateUserMemory,
  onGenerateDlwayMd,
  generatingMemory,
  onSave,
  saved,
}: AgentModeCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Agent Mode</h3>
        {saved && <span className="text-[10px] text-primary">Saved</span>}
      </div>
      <div className="grid gap-3">
        <label className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
          <span className="text-xs text-muted-foreground">Enable agent mode (tool-use loop)</span>
          <Switch checked={agentMode.enabled} onCheckedChange={(value) => onUpdateAgentMode("enabled", value)} />
        </label>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Permission mode</label>
            <Select
              value={agentMode.permissionMode}
              onValueChange={(value) => onUpdateAgentMode("permissionMode", value as AISettings["agentMode"]["permissionMode"])}
            >
              <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ask">Ask before every mutation</SelectItem>
                <SelectItem value="auto-edits">Auto-approve edits, ask for execution</SelectItem>
                <SelectItem value="auto-all">Auto-approve everything</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Default model</label>
            <Select value={agentMode.defaultModel} onValueChange={(value) => onUpdateAgentMode("defaultModel", value)}>
              <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ANTHROPIC_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Max iterations per turn</label>
            <input
              type="number"
              min={5}
              max={50}
              value={agentMode.maxIterationsPerTurn}
              onChange={(e) => onUpdateAgentMode("maxIterationsPerTurn", Math.min(50, Math.max(5, Number(e.target.value) || 25)))}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Effort</label>
            <Select value={agentMode.effort} onValueChange={(value) => onUpdateAgentMode("effort", value as AISettings["agentMode"]["effort"])}>
              <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low, cheapest, fastest</SelectItem>
                <SelectItem value="medium">Medium, balanced</SelectItem>
                <SelectItem value="high">High, most capable, priciest</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">User memory (applied across every project)</label>
          <Textarea
            value={userMemory}
            onChange={(e) => onUpdateUserMemory(e.target.value)}
            placeholder="Personal preferences the agent should always follow, in any project."
            className="mt-1 min-h-[72px] bg-muted border-studio-border text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" className="h-8 text-xs gap-1.5" onClick={onGenerateDlwayMd} disabled={generatingMemory}>
            <Wand2 className="h-3 w-3" /> {generatingMemory ? "Generating…" : "Generate DLWAY.md"}
          </Button>
          <Button size="sm" className="h-8 text-xs" onClick={onSave}>
            Save Copilot Settings
          </Button>
        </div>
      </div>
    </Card>
  );
});
