"use client";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { getSharedAiUsage, readAgentControls, refreshAiPolicy, saveGlobalAiSettings } from "@/lib/ai/policy-client";
import type { AgentControls } from "@/lib/ai/policy";
import { getActiveProjectId } from "@/lib/project-store";
import { useAiPolicy } from "../ai/useAiPolicy";
export function GlobalAgentCard() {
  const policy = useAiPolicy(), [initial] = useState(readAgentControls), [draft, setDraft] = useState<AgentControls | null>(null), [saving, setSaving] = useState(false), [notice, setNotice] = useState<string | null>(null);
  const controls = draft ?? policy?.controls ?? initial;
  const [excludedColumns, setExcludedColumns] = useState<string | null>(null);
  const update = <K extends keyof AgentControls>(key: K, value: AgentControls[K]) => setDraft({ ...controls, [key]: value });
  const usage = getSharedAiUsage();
  return <Card id="studio-agent-controls" className="p-6">
    <h3 className="text-sm font-semibold">Studio Agent execution and data</h3>
    <p className="mb-5 mt-1 text-xs text-muted-foreground">You approve a concrete workflow before it runs. New destinations, broader access and additional spending require a new approval. Work runs while the app and approved runtimes are connected.</p>
    <div className="mb-5 border-y border-studio-border py-4 text-xs"><p className="font-medium">Shared usage today (UTC)</p><p className="mt-1 text-muted-foreground">{usage.requests.toLocaleString()} / {policy?.dailyRequests.toLocaleString() ?? "—"} requests · {usage.tokens.toLocaleString()} / {policy?.dailyTokens.toLocaleString() ?? "—"} tokens reserved or used. Monetary cost is unverified; aborted requests keep their reservation until usage is known.</p><ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">{Object.entries(usage.surfaces).map(([surface, requests]) => <li key={surface}>{surface === "globalAgent" ? "Studio Agent" : surface}: {requests} requests</li>)}</ul><Button className="mt-2" size="sm" variant="ghost" onClick={() => void refreshAiPolicy().catch(error => setNotice(error.message))}>Refresh usage</Button></div>
    <div className="grid gap-4 sm:grid-cols-2">
      {([{ key: "maxRequests", label: "Model requests per task", min: 1, max: 500 }, { key: "maxTokens", label: "Tokens per task", min: 1000, max: 2000000 }, { key: "dailyRequests", label: "Shared daily request limit", min: 1, max: 10000 }, { key: "dailyTokens", label: "Shared daily token limit", min: 1000, max: 20000000 }, { key: "repairAttempts", label: "Automatic repair attempts", min: 0, max: 2 }, { key: "historyDays", label: "History retention in days", min: 0, max: 365 }] as const).map(field => <label key={field.key} className="block text-xs">{field.label}<input type="number" min={field.min} max={field.max} value={controls[field.key]} onChange={event => update(field.key, Number(event.target.value))} className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2 text-sm" /></label>)}
    </div>
    <div className="mt-5 space-y-4 border-t border-studio-border pt-5">
      <fieldset><legend className="mb-2 text-xs font-medium">Modules Studio Agent may use</legend><div className="grid gap-2 sm:grid-cols-2">{[{ id: "dataHub", label: "Data Hub and Transform" }, { id: "prepFlow", label: "PrepFlow" }, { id: "visuals", label: "Dashboards and reports" }, { id: "modelBuilder", label: "Model Builder" }, { id: "fineTune", label: "Fine-tuning" }, { id: "pipelines", label: "Pipelines" }, { id: "code", label: "Project files and code" }, { id: "research", label: "Research" }, { id: "deployment", label: "Deployment" }].map(domain => <label key={domain.id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!controls.disabledDomains.includes(domain.id)} onChange={event => update("disabledDomains", event.target.checked ? controls.disabledDomains.filter(value => value !== domain.id) : [...controls.disabledDomains, domain.id])} />{domain.label}</label>)}</div></fieldset>
      <label className="flex items-start justify-between gap-4 text-sm"><span>Share redacted samples<span className="mt-1 block text-xs text-muted-foreground">Off uses schemas and aggregate statistics. At most 20 rows and 32 KiB per attachment when enabled.</span></span><Switch aria-label="Share redacted samples" checked={controls.shareSamples} onCheckedChange={value => update("shareSamples", value)} /></label>
      <label className="block text-xs">Excluded columns<textarea rows={3} value={excludedColumns ?? controls.excludedColumns.join("\n")} onChange={event => setExcludedColumns(event.target.value)} className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2 text-sm" placeholder="One column name per line" /></label>
      <label className="flex items-start justify-between gap-4 text-sm"><span>Project memory<span className="mt-1 block text-xs text-muted-foreground">Use summaries of completed tasks in this project. Memory is never shared across projects.</span></span><Switch aria-label="Project memory" checked={controls.memory} onCheckedChange={value => update("memory", value)} /></label>
    </div>
    <div className="mt-5 flex flex-wrap gap-2"><Button size="sm" disabled={saving} onClick={() => { setSaving(true); setNotice(null); const next = { ...controls, excludedColumns: excludedColumns === null ? controls.excludedColumns : [...new Set(excludedColumns.split("\n").map(value => value.trim()).filter(Boolean))] }; void saveGlobalAiSettings(next).then(() => { setDraft(null); setExcludedColumns(null); setNotice("Global AI settings saved."); }).catch(error => setNotice(error.message)).finally(() => setSaving(false)); }}>{saving ? "Saving…" : "Save global AI settings"}</Button><Button size="sm" variant="outline" disabled={saving || !getActiveProjectId()} onClick={() => { const id = getActiveProjectId(); if (!id) return; void import("@/lib/ai/agent/store").then(({ forgetAgentHistory }) => forgetAgentHistory(id)).then(() => setNotice("Inactive task history cleared. Created artifacts are retained.")).catch(error => setNotice(error.message)); }}>Clear project AI history</Button></div>
    {notice && <p role="status" className="mt-3 text-xs text-muted-foreground">{notice}</p>}
  </Card>;
}
