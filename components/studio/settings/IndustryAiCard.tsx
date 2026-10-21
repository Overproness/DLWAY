"use client";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { connectIndustryGateway, disconnectIndustryGateway, gatewayConnected, refreshAiPolicy } from "@/lib/ai/policy-client";
import { useAccountStore } from "@/lib/account-store";
import { useAiPolicy } from "../ai/useAiPolicy";
import { AI_FEATURES, type AiFeature, type AiPolicyLayer } from "@/lib/ai/policy";
import { canViewIndustrySettings } from "@/lib/ai/settings-access";
import { AiOrganizationMembers } from "./AiOrganizationMembers";
const featureNames: Record<AiFeature, string> = { all: "All AI", model: "Provider requests", globalAgent: "Studio Agent", copilot: "Copilot", research: "Research", inline: "Inline completions", assist: "Local assistants" };
export function IndustryAiCard() {
  const policy = useAiPolicy(), [token, setToken] = useState(""), [message, setMessage] = useState<string | null>(null), [busy, setBusy] = useState(false), [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ mode: policy?.mode ?? "normal", providerOrigins: policy?.providerOrigins.join("\n") ?? "", networkOrigins: policy?.networkOrigins.join("\n") ?? "", models: policy?.models.join("\n") ?? "", gatewayOrigin: policy?.gatewayOrigin ?? "" });
  const admin = policy?.organizationId && ["admin", "owner"].includes(policy.role ?? "");
  const [organization, setOrganization] = useState<AiPolicyLayer | null>(null);
  const [audit, setAudit] = useState<{ action: string; at: string }[]>([]);
  if (!canViewIndustrySettings(policy)) return null;
  const edit = async () => {
    setBusy(true); setMessage(null);
    try {
      const access = await useAccountStore.getState().getValidToken();
      const response = await fetch("/api/studio/ai/policy", { headers: { Authorization: `Bearer ${access}` } });
      const result = await response.json(); if (!response.ok || !result.organizationPolicy) throw new Error(result.message ?? "Organization policy could not be loaded.");
      const value = result.organizationPolicy as AiPolicyLayer;
      setOrganization(value); setAudit(result.audit ?? []);
      setDraft({ mode: value.mode, providerOrigins: value.providerOrigins.join("\n"), networkOrigins: value.networkOrigins.join("\n"), models: value.models.join("\n"), gatewayOrigin: value.gatewayOrigin ?? "" }); setEditing(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Policy could not be loaded."); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!policy || !organization) return; setBusy(true); setMessage(null);
    try {
      const access = await useAccountStore.getState().getValidToken();
      const response = await fetch("/api/studio/ai/policy", { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${access}` }, body: JSON.stringify({ ...organization, mode: draft.mode, providerOrigins: draft.providerOrigins.split("\n").map(value => value.trim()).filter(Boolean), networkOrigins: draft.networkOrigins.split("\n").map(value => value.trim()).filter(Boolean), models: draft.models.split("\n").map(value => value.trim()).filter(Boolean), gatewayOrigin: draft.gatewayOrigin.trim() || null }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.message ?? "Policy could not be saved.");
      await refreshAiPolicy(); setEditing(false); setMessage("Organization policy saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Policy save failed."); } finally { setBusy(false); }
  };
  return <Card id="industry-ai-policy" className="p-6"><h3 className="text-sm font-semibold">Industry AI and data boundary</h3><p className="mt-1 text-xs text-muted-foreground">{policy?.mode === "normal" ? "Standard workspace. Your selected provider handles the context you permit." : policy?.mode === "industry-gateway" ? "Hosted interface with a direct company gateway. Project contents bypass public DLWAY services." : "Company-hosted Studio. Only administrator-approved internal services are permitted."}</p>
    <p className="mt-3 text-xs text-muted-foreground">Industry policy blocks external AI and cloud fallback. All AI can also be disabled. Companies requiring control over the interface code must self-host Studio.</p>
    {policy?.mode === "industry-gateway" && <div className="mt-5 space-y-3"><p className="break-all text-xs">Approved gateway: {policy.gatewayOrigin ?? "Not configured by an administrator"}</p><label className="block text-xs">Short-lived company access token<input type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value)} className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2" /></label><p className="text-xs text-muted-foreground">The token stays in memory. Your browser may request permission to connect to the company network.</p><div className="flex gap-2"><Button size="sm" disabled={busy || !token || !policy.gatewayOrigin} onClick={() => { setBusy(true); void connectIndustryGateway(token).then(() => { setToken(""); setMessage("Internal gateway connected."); }).catch(error => setMessage(error.message)).finally(() => setBusy(false)); }}>{busy ? "Connecting…" : "Connect gateway"}</Button>{gatewayConnected() && <Button size="sm" variant="outline" onClick={() => { disconnectIndustryGateway(); setMessage("Gateway disconnected. Running AI requests were stopped."); }}>Disconnect</Button>}</div></div>}
    {admin && !editing && <Button className="mt-5" size="sm" variant="outline" disabled={busy} onClick={() => void edit()}>Edit organization policy</Button>}
    {admin && editing && organization && <fieldset className="mt-5 space-y-2"><legend className="mb-2 text-xs font-medium">Organization restrictions</legend><p className="text-xs text-muted-foreground">Checked features are disabled for every member. Installation restrictions always take precedence.</p>{AI_FEATURES.map(feature => <label key={feature} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={organization.off.includes(feature)} onChange={event => setOrganization({ ...organization, off: event.target.checked ? [...organization.off, feature] : organization.off.filter(value => value !== feature) })} />Disable {featureNames[feature]}</label>)}<label className="block pt-2 text-xs">Daily requests<input type="number" min={1} max={10000} className="ml-3 w-28 rounded border border-studio-border bg-studio-bg p-2" value={organization.dailyRequests} onChange={event => setOrganization({ ...organization, dailyRequests: Number(event.target.value) })} /></label><label className="block text-xs">Daily tokens<input type="number" min={1} max={20000000} className="ml-3 w-28 rounded border border-studio-border bg-studio-bg p-2" value={organization.dailyTokens} onChange={event => setOrganization({ ...organization, dailyTokens: Number(event.target.value) })} /></label></fieldset>}
    {admin && editing && <div className="mt-5 space-y-4"><label className="block text-xs">Deployment policy<select className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2" value={draft.mode} onChange={event => setDraft(previous => ({ ...previous, mode: event.target.value as typeof draft.mode }))}><option value="normal">Standard</option><option value="industry-self-hosted">Industry: self-hosted</option><option value="industry-gateway">Industry: hosted interface and internal gateway</option></select></label>{([{ key: "providerOrigins", title: "Approved internal AI origins" }, { key: "networkOrigins", title: "Approved internal service origins" }, { key: "models", title: "Approved model IDs" }] as const).map(field => <label key={field.key} className="block text-xs">{field.title}<textarea rows={3} className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2" value={draft[field.key]} onChange={event => setDraft(previous => ({ ...previous, [field.key]: event.target.value }))} /></label>)}<label className="block text-xs">Internal gateway HTTPS origin<input className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2" value={draft.gatewayOrigin} onChange={event => setDraft(previous => ({ ...previous, gatewayOrigin: event.target.value }))} /></label><div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void save()}>Save policy</Button><Button size="sm" variant="outline" onClick={() => setEditing(false)}>Cancel</Button></div></div>}
    {admin && <AiOrganizationMembers owner={policy.role === "owner"} />}
    {audit.length > 0 && <details className="mt-5 text-xs"><summary className="cursor-pointer">Recent policy audit</summary><ul className="mt-2 space-y-2">{audit.map((entry, index) => <li key={index}>{new Date(entry.at).toLocaleString()} · {entry.action}</li>)}</ul></details>}
    {message && <p role="status" className="mt-4 text-xs text-muted-foreground">{message}</p>}
  </Card>;
}
