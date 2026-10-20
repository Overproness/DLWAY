"use client";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { getActiveProjectId } from "@/lib/project-store";
import { readAiRestrictions, setAiSwitch, type AiFeature } from "@/lib/ai/switches";
import { featureDependencies } from "@/lib/ai/policy";
import { saveGlobalAiSettings } from "@/lib/ai/policy-client";
import { useAiPolicy } from "../ai/useAiPolicy";
const ROWS: { feature: AiFeature; label: string; hint: string }[] = [
  { feature: "all", label: "All AI", hint: "The master switch for every AI surface. Manual Studio workflows remain available." },
  { feature: "model", label: "Provider access", hint: "Allow requests to the shared AI connection. Preserves the previous language-model switch." },
  { feature: "globalAgent", label: "Studio Agent", hint: "Plan and carry out approved workflows across Studio." },
  { feature: "copilot", label: "Copilot", hint: "Coding chat and the editor coding agent." },
  { feature: "research", label: "Research workspace", hint: "Paper analysis, evidence, research specifications and reproduction tools. Existing artifacts are retained when disabled." },
  { feature: "inline", label: "Inline completions", hint: "Editor AI suggestions. Requires Copilot and provider access." },
  { feature: "assist", label: "Local assistants", hint: "Rule-based questions, insights and explanations running in your browser." },
];
export function AiSwitchesCard() {
  const policy = useAiPolicy(), project = getActiveProjectId();
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [, bump] = useState(0);
  const restrictions = readAiRestrictions();
  const change = async (feature: AiFeature, on: boolean, projectScope: boolean) => {
    if (!setAiSwitch(feature, on, projectScope ? { projectId: project } : {})) { setError("This browser could not save the setting."); return; }
    bump(value => value + 1); setPending(true); setError(null);
    try { await saveGlobalAiSettings(); }
    catch (failure) { setError(`${failure instanceof Error ? failure.message : "Settings could not be saved."} The local restriction remains active.`); }
    finally { setPending(false); bump(value => value + 1); }
  };
  return <Card id="ai-switches" className="scroll-mt-4 p-6">
    <h3 className="text-sm font-semibold">AI availability</h3>
    <p className="mb-5 mt-1 text-xs text-muted-foreground">Configure AI once for Studio. Project switches can further restrict global settings. Organization restrictions cannot be overridden.</p>
    <div className="divide-y divide-studio-border">{ROWS.map(row => {
      const dependencies = featureDependencies(row.feature), locked = dependencies.some(feature => policy?.lockedOff.includes(feature));
      const inheritedOff = dependencies.some(feature => feature !== row.feature && restrictions.off.includes(feature));
      return <div key={row.feature} className="py-4 first:pt-0 last:pb-0"><div className="flex items-start justify-between gap-4"><div><p className="text-sm font-medium">{row.label}</p><p className="mt-1 text-xs text-muted-foreground">{row.hint}</p>{locked && <p className="mt-1 text-xs text-muted-foreground">Locked by your administrator.</p>}{inheritedOff && <p className="mt-1 text-xs text-muted-foreground">Currently unavailable because a required global switch is off.</p>}</div><Switch aria-label={`${row.label}: on globally`} checked={!restrictions.off.includes(row.feature)} disabled={pending || locked} onCheckedChange={on => void change(row.feature, on, false)} /></div>
      {project && row.feature !== "all" && row.feature !== "model" && <label className="mt-3 flex items-center justify-between gap-4 text-xs text-muted-foreground">Allow in this project<Switch aria-label={`${row.label}: on in this project`} checked={!(restrictions.projects[project] ?? []).includes(row.feature)} disabled={pending || locked || inheritedOff || restrictions.off.includes(row.feature)} onCheckedChange={on => void change(row.feature, on, true)} /></label>}</div>;
    })}</div>
    {error && <p role="alert" className="mt-4 text-xs text-destructive">{error}</p>}
  </Card>;
}
