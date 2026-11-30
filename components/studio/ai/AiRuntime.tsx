"use client";
import { useEffect, useState } from "react";
import { useAccountStore } from "@/lib/account-store";
import { applyCachedAiPolicy, initializeAiPolicy, installAiNetworkGuard, refreshAiPolicy } from "@/lib/ai/policy-client";
import { abortAiFeature, getAiPolicySnapshot, publishAiPolicy } from "@/lib/ai/policy-state";
import { isAiEnabled } from "@/lib/ai/switches";
import { installDataMeter } from "@/lib/net/dataUsage";
import { startConnectionLog } from "@/lib/privacy/networkActivity";
import { subscribeProject, getActiveProjectId } from "@/lib/project-store";
export function AiRuntime() {
  const userId = useAccountStore(state => state.user?.id);
  const [reloadNeeded, setReloadNeeded] = useState(false);
  useEffect(() => {
    const changed = () => { abortAiFeature("all"); setReloadNeeded(true); };
    window.addEventListener("studio:storageVersionChanged", changed);
    return () => window.removeEventListener("studio:storageVersionChanged", changed);
  }, []);
  // The data meter wraps fetch after the guard does, so it is put back first.
  useEffect(() => {
    const stopGuard = installAiNetworkGuard();
    const stopMeter = installDataMeter();
    // Settings > Privacy lists the sites this page contacts; it starts watching when the Studio opens.
    startConnectionLog();
    return () => { stopMeter(); stopGuard(); };
  }, []);
  useEffect(() => {
    let disposed = false, completion: { dispose(): void } | null = null, unsubscribe = () => {};
    void Promise.all([import("@/lib/workspace-store"), import("@/lib/ai/inline-completions")]).then(([{ onMonacoReady }, { registerAiInlineCompletions }]) => {
      if (disposed) return;
      unsubscribe = onMonacoReady(monaco => { completion?.dispose(); completion = registerAiInlineCompletions(monaco); });
    });
    return () => { disposed = true; completion?.dispose(); unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!userId) {
      const current = getAiPolicySnapshot();
      // Keep the company network boundary in force even after signing out.
      publishAiPolicy(current?.mode !== "normal" && current ? { ...current, restrictions: { ...current.restrictions, off: ["all"] } } : null);
      return;
    }
    let cancelled = false;
    // What the server last said about this account is in force right away; the request below confirms or replaces it.
    applyCachedAiPolicy(userId);
    void initializeAiPolicy().catch(() => { /* AI requests fail closed until Settings can reconnect. */ });
    const refresh = () => { if (!cancelled && document.visibilityState === "visible") void refreshAiPolicy().catch(() => {}); };
    const timer = setInterval(refresh, 60000); window.addEventListener("focus", refresh);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [userId]);
  useEffect(() => {
    const projectChanged = () => {
      const projectId = getActiveProjectId();
      if (lastProject === projectId) return;
      const previous = lastProject; lastProject = projectId;
      if (previous) abortAiFeature("all", previous);
      void import("@/lib/ai/agent/tasks").then(({ stopAgentTask }) => { if (previous) stopAgentTask(previous); });
      if (projectId) void Promise.all([import("@/lib/ai/agent/store"), import("@/lib/ai/policy-state")]).then(([{ forgetAgentHistory }, { getAiPolicySnapshot }]) => {
        const policy = getAiPolicySnapshot(); if (policy) return forgetAgentHistory(projectId, Date.now() - policy.controls.historyDays * 86400000);
      }).catch(() => {});
    };
    let lastProject = getActiveProjectId();
    const unsubscribe = subscribeProject(projectChanged);
    const changed = () => {
      if (isAiEnabled("research", getActiveProjectId())) return;
      void Promise.all([import("@/lib/jobs/jobStore"), import("@/lib/jobs/enqueueAndAwait")]).then(([{ useJobStore }, { cancelJobById }]) => {
        for (const job of Object.values(useJobStore.getState().jobs)) if (["extract", "researchStage", "ocr"].includes(job.kind) && (job.input as { sessionId?: string })?.sessionId) cancelJobById(job.id);
      });
    };
    window.addEventListener("studio:aiPolicyChanged", changed);
    return () => { unsubscribe(); window.removeEventListener("studio:aiPolicyChanged", changed); };
  }, []);
  return reloadNeeded ? <div role="alert" className="fixed inset-x-4 bottom-4 z-50 flex flex-wrap items-center justify-between gap-3 rounded border border-studio-border bg-studio-panel p-4 text-sm shadow-lg"><p>Studio storage was updated in another tab. Copy any unsaved edits, then reload to continue. Agent work is paused.</p><button className="rounded border border-studio-border px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onClick={() => window.location.reload()}>Reload Studio</button></div> : null;
}
