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
import type { AISettings } from "@/lib/account-store";

interface CopilotProviderCardProps {
  aiSettings: AISettings;
  onUpdate: <K extends keyof AISettings>(key: K, value: AISettings[K]) => void;
  onSave: () => void;
  saved: boolean;
}

export const CopilotProviderCard = memo(function CopilotProviderCard({ aiSettings, onUpdate, onSave, saved }: CopilotProviderCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Copilot Provider</h3>
        {saved && <span className="text-[10px] text-primary">Saved</span>}
      </div>
      <div className="grid gap-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Provider</label>
            <Select value={aiSettings.provider} onValueChange={(value) => onUpdate("provider", value as AISettings["provider"])}>
              <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="anthropic">Anthropic</SelectItem>
                <SelectItem value="openai-compatible">OpenAI-compatible</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Model</label>
            <input
              value={aiSettings.model}
              onChange={(e) => onUpdate("model", e.target.value)}
              placeholder={aiSettings.provider === "anthropic" ? "claude-3-5-sonnet-latest" : "gpt-4.1-mini"}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">API Key</label>
          <input
            type="password"
            value={aiSettings.apiKey}
            onChange={(e) => onUpdate("apiKey", e.target.value)}
            placeholder="Stored locally in this browser"
            className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
          />
        </div>
        {aiSettings.provider === "openai-compatible" && (
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Base URL</label>
            <input
              value={aiSettings.baseUrl}
              onChange={(e) => onUpdate("baseUrl", e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        )}
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Max Output Tokens</label>
            <input
              type="number"
              min={256}
              max={32000}
              value={aiSettings.maxTokens}
              onChange={(e) => onUpdate("maxTokens", Math.max(256, Number(e.target.value) || 2048))}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Temperature</label>
            <input
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={aiSettings.temperature}
              onChange={(e) => onUpdate("temperature", Math.min(2, Math.max(0, Number(e.target.value) || 0)))}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Requests Per Minute</label>
            <input
              type="number"
              min={1}
              max={120}
              value={aiSettings.requestsPerMinute}
              onChange={(e) => onUpdate("requestsPerMinute", Math.max(1, Number(e.target.value) || 12))}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Daily Message Limit</label>
            <input
              type="number"
              min={1}
              max={10000}
              value={aiSettings.dailyMessageLimit}
              onChange={(e) => onUpdate("dailyMessageLimit", Math.max(1, Number(e.target.value) || 200))}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
            <span className="text-xs text-muted-foreground">Include active file context</span>
            <Switch checked={aiSettings.includeFileContext} onCheckedChange={(value) => onUpdate("includeFileContext", value)} />
          </label>
          <label className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
            <span className="text-xs text-muted-foreground">Include chat history</span>
            <Switch checked={aiSettings.includeConversationHistory} onCheckedChange={(value) => onUpdate("includeConversationHistory", value)} />
          </label>
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Custom System Prompt</label>
          <Textarea
            value={aiSettings.customSystemPrompt}
            onChange={(e) => onUpdate("customSystemPrompt", e.target.value)}
            placeholder="Add tone, coding style, constraints, or project-specific rules for Copilot."
            className="mt-1 min-h-[112px] bg-muted border-studio-border text-xs"
          />
        </div>
        <Button size="sm" className="h-8 text-xs justify-self-start" onClick={onSave}>
          Save Copilot Settings
        </Button>
      </div>
    </Card>
  );
});
