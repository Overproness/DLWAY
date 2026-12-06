"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Check, ChevronRight, ExternalLink, Loader2, Pause, Plus, RotateCcw, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAISettings } from "@/lib/account-store";
import { getProjectAssets, peekProject, setActiveAsset, subscribeProject } from "@/lib/project-store";
import { PROVIDERS } from "@/lib/ai/providers/registry";
import { activeProviderProfile, connectionLabel } from "@/lib/ai/settings";
import { requestOpenView } from "@/lib/studioNavigation";
import { getWorkspace, openWorkspaceFile } from "@/lib/workspace-store";
import { requestProject } from "@/lib/studio/projectRequests";
import { aiOffReason } from "@/lib/ai/switches";
import { createAgentRun, getAgentRun, listAgentEvents, listAgentRuns, saveAgentRun, subscribeAgentRuns } from "@/lib/ai/agent/store";
import { planAgentRun } from "@/lib/ai/agent/planner";
import { approveAgentRun, executeAgentRun, pauseAgentRun, recoverAgentRuns, retryFailedAgentSteps } from "@/lib/ai/agent/runtime";
import { getStudioCapability, loadStudioCapabilities } from "@/lib/ai/agent/catalog";
import type { AgentArtifact, AgentEvent, AgentRun } from "@/lib/ai/agent/types";
import type { OpenStudioAgentRequest } from "./events";
import { useAiPolicy } from "./useAiPolicy";
import { OfflineIndicator, useOfflineAi } from "./OfflineIndicator";
import { getLocalModelName } from "@/lib/ai/offline";
import { undoAgentRun } from "@/lib/ai/agent/rollback";
import { track } from "@/lib/analytics/track";
const mobileQuery = "(max-width: 639px)";
const subscribeMobile = (listener: () => void) => { const query = window.matchMedia(mobileQuery); query.addEventListener("change", listener); return () => query.removeEventListener("change", listener); };
const mobileSnapshot = () => window.matchMedia(mobileQuery).matches;

function openArtifact(artifact: AgentArtifact, projectId: string) {
  const views: Record<string, string> = { dataHub: "data", prepFlow: "prepflow", visuals: "dashboard", modelBuilder: "model", fineTune: "finetune", deployment: "deploy", deploy: "deploy", pipelines: "pipelines", code: "code", research: "research" };
  const active: Record<string, Parameters<typeof setActiveAsset>[0]> = { dataHub: "datasetId", prepFlow: "prepFlowId", modelBuilder: "modelGraphId", visuals: "visualReportId", deployment: "deploymentId" };
  if (artifact.assetId && active[artifact.module]) setActiveAsset(active[artifact.module], artifact.assetId, projectId);
  requestOpenView({ view: views[artifact.module] ?? "data", projectId, target: artifact.module === "pipelines" ? { definitionId: artifact.assetId ?? "" } : artifact.module === "dataHub" ? { datasetId: artifact.assetId ?? "" } : {} });
  if (artifact.path) {
    const workspace = getWorkspace();
    if (workspace.projectOpened && workspace.projectId === projectId) openWorkspaceFile(artifact.path);
    else requestProject({ kind: "open", projectId, filePath: artifact.path });
  }
}
export function StudioAgentPanel({ projectId, onClose, request }: { projectId: string | null; onClose(): void; request?: OpenStudioAgentRequest & { nonce: number } }) {
  const policy = useAiPolicy();
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false);
  const [width, setWidth] = useState(460);
  const [run, setRun] = useState<AgentRun | null>(null), [history, setHistory] = useState<AgentRun[]>([]), [events, setEvents] = useState<AgentEvent[]>([]);
  const [text, setText] = useState(""), [attachments, setAttachments] = useState<string[]>([]), [assets, setAssets] = useState(() => getProjectAssets(projectId ?? undefined));
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [effectsHash, setEffectsHash] = useState<string | null>(null);
  const explicitEffects = !!run?.planHash && effectsHash === run.planHash;
  const [lastRequest, setLastRequest] = useState<number | undefined>(undefined);
  if (request?.nonce !== lastRequest) { setLastRequest(request?.nonce); if (request?.prompt) setText(request.prompt); if (request?.assetId) setAttachments(previous => [...new Set([...previous, request.assetId!])]); }
  const [catalogReady, setCatalogReady] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null), currentId = useRef<string | null>(null), mounted = useRef(true), newTask = useRef(false), resizeCleanup = useRef<(() => void) | null>(null);
  const off = aiOffReason("globalAgent", projectId);
  const active = busy || run?.status === "running" || run?.status === "planning";
  const settings = getAISettings();
  const offline = useOfflineAi();
  useEffect(() => { mounted.current = true; inputRef.current?.focus(); return () => { mounted.current = false; resizeCleanup.current?.(); }; }, []);
  useEffect(() => { inputRef.current?.focus(); }, [request?.nonce]);
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    const update = async () => {
      const runs = await listAgentRuns(projectId); const id = currentId.current ?? (newTask.current ? undefined : runs[0]?.id);
      const selected = id ? await getAgentRun(id) : null;
      const timeline = selected ? await listAgentEvents(selected.id) : [];
      if (!cancelled) { setHistory(runs); if (selected) { currentId.current = selected.id; setRun(selected); setEvents(timeline.slice(-100)); } }
    };
    void loadStudioCapabilities().then(() => { if (!cancelled) setCatalogReady(true); }).catch(failure => { if (!cancelled) setError(failure.message); });
    void recoverAgentRuns(projectId).then(update).catch(failure => { if (!cancelled) setError(failure.message); });
    const unsubscribe = subscribeAgentRuns(() => { void update().catch(() => {}); });
    const unproject = subscribeProject(() => setAssets(getProjectAssets(projectId)));
    return () => { cancelled = true; unsubscribe(); unproject(); };
  }, [projectId]);
  const action = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : "The action failed."); }
    finally { if (mounted.current) setBusy(false); }
  };
  const submit = () => {
    if (!projectId || !text.trim() || active || off || !policy) return;
    const prompt = text.trim(); setText(""); track("copilot_message");
    void action(async () => {
      let next: AgentRun;
      if (run && !run.plan) { next = { ...run, messages: [...run.messages, { role: "user", text: prompt, at: Date.now() }] }; await saveAgentRun(next); }
      else next = await createAgentRun(projectId, prompt, attachments);
      newTask.current = false; currentId.current = next.id; setRun(next); await planAgentRun(next);
    });
  };
  const resize = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = event.clientX, initial = width; event.currentTarget.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => setWidth(Math.max(320, Math.min(760, initial + start - next.clientX)));
    resizeCleanup.current?.();
    const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); resizeCleanup.current = null; };
    resizeCleanup.current = end;
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", end, { once: true }); window.addEventListener("pointercancel", end, { once: true });
  };
  const risky = run?.plan?.steps.filter(step => ["external", "code"].includes(getStudioCapability(step.capability)?.effects ?? "")) ?? [];
  const navigate = (open: () => void) => {
    if (mobile) onClose();
    open();
    if (mobile) requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById("studio-workspace")?.focus()));
  };
  return <aside id="studio-agent-panel" data-analytics="off" role={mobile ? "dialog" : "complementary"} aria-modal={mobile || undefined} aria-label="Studio Agent" onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onClose(); }
    if (mobile && event.key === "Tab") {
      const elements = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')].filter(element => element.getClientRects().length > 0);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }} className="fixed inset-y-0 right-0 z-50 flex max-w-full shrink-0 flex-col border-l border-studio-border bg-studio-panel sm:relative sm:z-30" style={{ width }}>
    <div role="separator" tabIndex={0} aria-label="Resize Studio Agent" aria-orientation="vertical" aria-valuemin={320} aria-valuemax={760} aria-valuenow={width} className="absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize focus-visible:bg-primary focus-visible:outline-none" onPointerDown={resize} onKeyDown={event => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) { event.preventDefault(); setWidth(previous => event.key === "Home" ? 320 : event.key === "End" ? 760 : Math.max(320, Math.min(760, previous + (event.key === "ArrowLeft" ? 20 : -20)))); } }} />
    <header className="flex min-h-14 items-center gap-2 border-b border-studio-border px-4">
      <h2 className="flex flex-1 items-center gap-2 text-sm font-semibold">Studio Agent <OfflineIndicator /></h2>
      <Button size="icon" variant="ghost" aria-label="New AI task" disabled={active} onClick={() => { newTask.current = true; currentId.current = null; setRun(null); setEvents([]); setAttachments([]); inputRef.current?.focus(); }}><Plus className="h-4 w-4" /></Button>
      <Button size="icon" variant="ghost" aria-label="Close Studio Agent" onClick={onClose}><X className="h-4 w-4" /></Button>
    </header>
    <div className="border-b border-studio-border px-4 py-3 text-xs text-muted-foreground">
      <p className="truncate font-medium text-foreground">Project: {projectId ? peekProject(projectId)?.name ?? projectId : "Open a project"}</p>
      <p className="mt-1 truncate">{offline ? `On this computer · ${getLocalModelName() ?? "connect a model in Settings → AI"}` : `${connectionLabel(activeProviderProfile(), PROVIDERS[settings.provider].label)} · ${settings.model || "Choose a model"}`}</p>
      <p className="mt-1">{policy?.mode === "normal" ? "Browser and attached compute" : "Approved internal services"}</p>
      <p className="mt-1">Plan approval required · {policy?.controls.shareSamples ? "Redacted samples enabled" : "Schemas and aggregates only"}</p>
      {history.length > 0 && <label className="mt-3 block">Task history<select aria-label="Task history" className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2 text-foreground" value={run?.id ?? ""} disabled={active} onChange={event => { const next = history.find(item => item.id === event.target.value); if (next) { currentId.current = next.id; setRun(next); void listAgentEvents(next.id).then(setEvents); } }}><option value="">New task</option>{history.slice(0, 30).map(item => <option key={item.id} value={item.id}>{item.plan?.title ?? item.messages[0]?.text.slice(0, 70)} · {item.status.replaceAll("_", " ")}</option>)}</select></label>}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
      {!projectId ? <p className="text-sm text-muted-foreground">Open a project to create a workflow.</p> : off || !policy ? <div className="space-y-3"><p className="text-sm">{off ?? "Sign in and connect AI settings before starting a task."}</p><Button variant="outline" size="sm" onClick={() => navigate(() => requestOpenView({ view: "settings", target: { section: "ai" } }))}>Open AI settings</Button></div> : <>
        {!run && <div className="mb-6 space-y-2"><h3 className="text-base font-medium">What would you like to create?</h3><p className="text-sm leading-relaxed text-muted-foreground">Ask for an analysis, dashboard, model, or complete workflow. Review the proposed steps before anything runs.</p><button className="mt-3 rounded-md border border-studio-border px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={() => { setText("Create a Q1 report with a dashboard and reusable pipeline. Propose a suitable model only if the data supports one."); inputRef.current?.focus(); }}>Create a Q1 report <ChevronRight className="ml-1 inline h-3 w-3" /></button></div>}
        <div className="space-y-5">{run?.messages.map((message, index) => <div key={index}><p className="mb-1 text-xs font-medium text-muted-foreground">{message.role === "user" ? "You" : "Studio Agent"}</p><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.text}</p></div>)}</div>
        {run?.plan && <section aria-label="Proposed workflow" className="mt-6 border-t border-studio-border pt-5">
          <h3 className="text-base font-semibold">{run.plan.title}</h3><p className="mt-2 text-sm text-muted-foreground">{run.plan.summary}</p>
          {run.plan.assumptions.length > 0 && <div className="mt-4"><h4 className="text-xs font-semibold">Assumptions</h4><ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted-foreground">{run.plan.assumptions.map((item, i) => <li key={i}>{item}</li>)}</ul></div>}
          <ol className="mt-4 space-y-3">{run.plan.steps.map((step, index) => { const status = run.steps[step.id]; return <li key={step.id} className="border-b border-studio-border pb-3"><div className="flex items-start gap-2"><span className="mt-0.5 shrink-0 text-xs text-muted-foreground">{status?.status === "completed" ? <Check className="h-4 w-4" /> : status?.status === "running" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : index + 1}</span><div className="min-w-0 flex-1"><p className="text-sm font-medium">{step.title}</p><p className="mt-1 text-xs text-muted-foreground">{getStudioCapability(step.capability)?.title ?? step.capability} · {status?.status.replaceAll("_", " ") ?? "pending"}</p>{status?.error && <p className="mt-1 break-words text-xs text-destructive">{status.error}</p>}<details className="mt-2 text-xs"><summary className="cursor-pointer text-muted-foreground">Review inputs and dependencies</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-studio-bg p-2">{JSON.stringify(JSON.parse(step.inputJson), null, 2)}</pre>{step.dependsOn.length > 0 && <p className="mt-1">After: {step.dependsOn.join(", ")}</p>}</details></div></div></li>; })}</ol>
          <p className="mt-4 text-xs text-muted-foreground">Limits: {policy.controls.maxRequests} model requests · {policy.controls.maxTokens.toLocaleString()} tokens. Monetary cost is unverified.</p>
          {run.plan.limitations.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-muted-foreground">{run.plan.limitations.map((item, i) => <li key={i}>{item}</li>)}</ul>}
          {!active && run.status !== "completed" && <div className="mt-4 space-y-3">{risky.length > 0 && <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={explicitEffects} onChange={event => setEffectsHash(event.target.checked ? run.planHash ?? null : null)} /><span>I approve the displayed code execution or external actions: {risky.map(step => step.title).join(", ")}. Their destinations and inputs are shown above.</span></label>}<Button size="sm" disabled={!catalogReady || (risky.length > 0 && !explicitEffects)} onClick={() => void action(async () => { await approveAgentRun(run.id, explicitEffects); await executeAgentRun(run.id); })}>Approve plan and run</Button></div>}
        </section>}
        {run?.artifacts.length ? <section className="mt-6"><h3 className="text-sm font-semibold">Created artifacts</h3><ul className="mt-2 space-y-1">{run.artifacts.map((artifact, index) => <li key={index}><button className="flex w-full items-center justify-between gap-2 rounded px-2 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={() => navigate(() => openArtifact(artifact, projectId))}><span className="min-w-0 truncate">{artifact.label}</span><ExternalLink className="h-3.5 w-3.5 shrink-0" /></button></li>)}</ul></section> : null}
        {events.length > 0 && <details className="mt-5 text-xs text-muted-foreground"><summary className="cursor-pointer">Activity ({events.length})</summary><ol className="mt-2 space-y-2">{events.map(event => <li key={event.sequence}>{event.message}</li>)}</ol></details>}
      </>}
      {(error || run?.error) && <p role="alert" className="mt-4 whitespace-pre-wrap break-words text-sm text-destructive">{error ?? run?.error}</p>}
    </div>
    <div className="border-t border-studio-border px-4 py-3">
      <p aria-live="polite" className="mb-2 truncate text-xs text-muted-foreground">{run?.status.replaceAll("_", " ") ?? "Ready"}{events.length ? ` · ${events[events.length - 1].message}` : ""}</p>
      {active && run && <div className="mb-3 flex gap-2"><Button size="sm" variant="outline" onClick={() => void pauseAgentRun(run.id)}><Pause className="mr-1 h-3 w-3" />Pause</Button><Button size="sm" variant="outline" onClick={() => void pauseAgentRun(run.id, true)}><Square className="mr-1 h-3 w-3" />Stop</Button></div>}
      {!active && run?.approval && ["paused", "interrupted", "partially_completed", "failed"].includes(run.status) && <div className="mb-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void action(() => executeAgentRun(run.id))}>Resume</Button><Button size="sm" variant="outline" onClick={() => void action(() => retryFailedAgentSteps(run.id))}><RotateCcw className="mr-1 h-3 w-3" />Retry failed steps</Button></div>}
      {!active && projectId && run && Object.values(run.steps).some(step => step.status === "needs_reconciliation") && <Button className="mb-3" size="sm" variant="outline" onClick={() => void action(() => recoverAgentRuns(projectId))}>Reconcile existing jobs</Button>}
      {!active && run && Object.values(run.steps).some(step => step.checkpoint && !step.checkpoint.reverted) && <details className="mb-3 text-xs text-muted-foreground"><summary className="cursor-pointer">Undo agent changes</summary><p className="my-2">Revert local files and artifacts that still match this run. Later edits and external effects are retained.</p><Button size="sm" variant="outline" onClick={() => void action(async () => { const notes = await undoAgentRun(run.id); setError(notes.join(" ")); })}>Undo unchanged agent outputs</Button></details>}
      {projectId && <label className="mb-2 block text-xs text-muted-foreground">Attach project assets<select aria-label="Attach project asset" value="" disabled={active || !!off} className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2 text-foreground" onChange={event => { if (event.target.value) setAttachments(previous => [...new Set([...previous, event.target.value])]); }}><option value="">Choose an asset…</option>{assets.filter(asset => !attachments.includes(asset.id)).map(asset => <option key={asset.id} value={asset.id}>{asset.name} · {asset.module}</option>)}</select></label>}
      {attachments.length > 0 && <div className="mb-2 flex flex-wrap gap-1">{attachments.map(id => <button key={id} disabled={active} aria-label={`Remove attachment ${assets.find(asset => asset.id === id)?.name ?? id}`} className="max-w-full truncate rounded border border-studio-border px-2 py-1 text-xs" onClick={() => setAttachments(previous => previous.filter(item => item !== id))}>{assets.find(asset => asset.id === id)?.name ?? id}<X className="ml-1 inline h-3 w-3" /></button>)}</div>}
      <form onSubmit={event => { event.preventDefault(); submit(); }} className="flex items-end gap-2"><label className="flex-1"><span className="sr-only">Ask Studio Agent</span><textarea ref={inputRef} rows={3} maxLength={12000} placeholder="Describe the outcome you need…" className="w-full resize-none rounded-md border border-studio-border bg-studio-bg p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60" value={text} disabled={!projectId || !!off || active} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); submit(); } }} /></label><Button type="submit" size="icon" aria-label="Send to Studio Agent" disabled={!projectId || !!off || !policy || !text.trim() || active || !catalogReady}>{active ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <ArrowUp className="h-4 w-4" />}</Button></form>
    </div>
  </aside>;
}
