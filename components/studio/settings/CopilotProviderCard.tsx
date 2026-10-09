import { memo, useState } from "react";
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
import { getAISettings, saveAISettings } from "@/lib/account-store";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "@/lib/ai/providers/registry";
import { createProviderProfile, selectProviderProfile, readProviderSettings, writeProviderSettings, removeProviderProfile } from "@/lib/ai/settings";
import { authenticatedPost } from "@/lib/ai/client";

interface CopilotProviderCardProps {
  aiSettings: AISettings;
  onUpdate: <K extends keyof AISettings>(key: K, value: AISettings[K]) => void;
  onSave: () => void;
  saved: boolean;
}

export const CopilotProviderCard = memo(function CopilotProviderCard({ aiSettings, onUpdate, onSave, saved }: CopilotProviderCardProps) {
  const [status, setStatus] = useState(""); const [models, setModels] = useState<string[]>([]); const [busy, setBusy] = useState(false);
  const profiles = readProviderSettings();
  const reload = () => { const next = getAISettings(); for (const key of Object.keys(next) as (keyof AISettings)[]) onUpdate(key, next[key]); setModels([]); setStatus(""); };
  const check = async (action: "models" | "test") => { setBusy(true); setStatus(""); try { const response = await authenticatedPost(`/api/studio/ai/${action}`, { provider: aiSettings.provider, model: aiSettings.model || "discovery", apiKey: aiSettings.apiKey, baseUrl: aiSettings.baseUrl, maxTokens: aiSettings.maxTokens }); const result = await response.json(); if (!response.ok) throw new Error(result.message ?? "Connection failed."); if (action === "models") { setModels(result.models); setStatus(`${result.models.length} account model IDs. Capabilities and prices remain unverified until tested.`); } else { setStatus("Connection and structured JSON tested. Image support/context/pricing unverified. No paper content was sent."); const current = readProviderSettings(); if (current) writeProviderSettings({ ...current, profiles: current.profiles.map(profile => profile.id === aiSettings.profileId ? { ...profile, testedAt: Date.now() } : profile) }); } } catch(error) { setStatus(error instanceof Error ? error.message : "Connection failed."); } finally {setBusy(false);} };
  return (
    <Card id="provider" className="p-6 scroll-mt-4">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Copilot Provider</h3>
        {saved && <span className="text-[10px] text-primary">Saved</span>}
      </div>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs">Saved connection <select aria-label="Saved provider connection" className="ml-2 rounded border bg-muted p-2" value={aiSettings.profileId ?? ""} onChange={event => { saveAISettings(aiSettings); selectProviderProfile(event.target.value); reload(); }}>{profiles?.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>
          <Button size="sm" variant="outline" onClick={() => { saveAISettings(aiSettings); createProviderProfile(aiSettings.provider); reload(); }}>New connection</Button>
          {profiles && profiles.profiles.length > 1 && <Button size="sm" variant="ghost" onClick={() => {removeProviderProfile(aiSettings.profileId!); reload();}}>Remove connection</Button>}
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Provider</label>
            <Select value={aiSettings.provider} onValueChange={(value) => { saveAISettings(aiSettings); createProviderProfile(value as ProviderId); reload(); }}>
              <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROVIDER_IDS.map(provider => <SelectItem key={provider} value={provider}>{PROVIDERS[provider].label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Model</label>
            <input
              value={aiSettings.model}
              onChange={(e) => onUpdate("model", e.target.value)}
              placeholder="Enter an account-accessible model ID"
              list="research-provider-models"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <datalist id="research-provider-models">{models.map(model => <option key={model} value={model} />)}</datalist>
        <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy || !aiSettings.apiKey} onClick={() => void check("models")}>Refresh models</Button><Button size="sm" variant="outline" disabled={busy || !aiSettings.apiKey || !aiSettings.model} onClick={() => void check("test")}>Test connection</Button></div>
        {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">API Key</label>
          <input
            type="password"
            value={aiSettings.apiKey}
            onChange={(e) => onUpdate("apiKey", e.target.value)}
            placeholder="Session memory unless Remember is enabled"
            className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
          />
        </div>
        <label className="flex items-center gap-2 text-xs"><Switch checked={aiSettings.rememberKey ?? false} onCheckedChange={value => onUpdate("rememberKey", value)} />Remember key on this device</label>
        <p className="text-xs text-muted-foreground">Remembered credentials are accessible to code under this application origin. Research inherits this connection. Only selected source text is sent; images are disabled.</p>
        {profiles && <div className="grid sm:grid-cols-2 gap-3 border-t pt-3"><label className="text-xs">Research request cap<input aria-label="Research request cap" type="number" min={1} className="mt-1 w-full rounded border bg-muted p-2" value={profiles.research.maxRequests} onChange={event => { const value = Number(event.target.value); if (Number.isInteger(value) && value > 0) {writeProviderSettings({...profiles,research:{...profiles.research,maxRequests:value}}); setStatus("Research request cap saved.");} }} /></label><label className="text-xs">Research token cap<input aria-label="Research token cap" type="number" min={1} className="mt-1 w-full rounded border bg-muted p-2" value={profiles.research.maxTokens} onChange={event => {const value = Number(event.target.value); if (Number.isInteger(value) && value > 0) {writeProviderSettings({...profiles,research:{...profiles.research,maxTokens:value}}); setStatus("Research token cap saved.");} }} /></label></div>}
        {(aiSettings.provider === "openai-compatible" || aiSettings.provider === "anthropic-compatible") && (
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Base URL</label>
            <input
              value={aiSettings.baseUrl}
              onChange={(e) => onUpdate("baseUrl", e.target.value)}
              placeholder={aiSettings.provider === "anthropic-compatible" ? "https://api.kimi.ai/coding/" : "https://api.openai.com/v1"}
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
            {aiSettings.provider === "anthropic-compatible" && (
              <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                A service that answers Anthropic&rsquo;s Messages API at its own address — the same value Claude Code takes as ANTHROPIC_BASE_URL (for Kimi Code: https://api.kimi.ai/coding/). Agent mode (tools) works with it. Use the model name and API key that service issued; the base URL still has
                the OpenAI value from before until you change it.
              </p>
            )}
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
