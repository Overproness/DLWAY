// @vitest-environment jsdom
// One alert per pipeline run: what is worth telling someone, who gets told, and that a click opens the run.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs } from "../../../lib/jobs/notifyPrefs";
import { runAlertFor, runWebhookPayload, shouldNotifyRun } from "../../../lib/pipelines/runtime/runNotify";
import type { PipelineRun, PipelineRunStatus } from "../../../lib/pipelines/types";

const runWith = (status: PipelineRunStatus, extra: Partial<PipelineRun> = {}): PipelineRun => ({
  id: "run-1", projectId: "p", definitionId: "def-1", revisionId: "rev-1", triggerContext: { kind: "manual" }, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "h",
  status, createdAt: 1_000_000, updatedAt: 1_000_000 + 42_000, outputRefs: [], ...extra,
});
const prefs = (patch: Partial<NotificationPrefs> = {}): NotificationPrefs => ({ ...DEFAULT_NOTIFICATION_PREFS, desktop: true, onlyWhenHidden: false, ...patch });

describe("runAlertFor", () => {
  it("says what happened, with the pipeline's name and the run's own summary", () => {
    expect(runAlertFor(runWith("failed", { failureSummary: 'Node "train": out of memory' }), "Churn")).toEqual({ title: "Pipeline failed", body: 'Churn: Node "train": out of memory', needsAttention: true });
    expect(runAlertFor(runWith("gated", { failureSummary: "Quality gate rejected, accuracy 0.61 < 0.8" }), "Churn")).toMatchObject({ title: "Pipeline held at a quality gate", needsAttention: true });
    expect(runAlertFor(runWith("succeeded_with_warnings", { failureSummary: "Finished with a warning, 3 rows dropped" }), "Churn")).toMatchObject({ title: "Pipeline finished with a warning", needsAttention: true });
    expect(runAlertFor(runWith("succeeded"), "Churn")).toEqual({ title: "Pipeline finished", body: "Churn · took 42 s", needsAttention: false });
  });

  it("has nothing to say about a run that is still going or that someone cancelled", () => {
    for (const status of ["queued", "validating", "running", "cancelling", "cancelled"] as const) expect(runAlertFor(runWith(status), "Churn")).toBeNull();
  });

  it("keeps a long reason to what fits an alert, and the webhook still carries all of it", () => {
    const long = "x".repeat(900);
    const run = runWith("failed", { failureSummary: long });
    const alert = runAlertFor(run, "Churn")!;
    expect(alert.body.length).toBeLessThanOrEqual(240);
    expect(alert.body.endsWith("…")).toBe(true);
    expect(alert.body.startsWith("Churn: xxx")).toBe(true);
    expect(runWebhookPayload(run, "Churn", alert).run.summary).toBe(long);
  });

  it("still names a failed run that left no summary", () => {
    expect(runAlertFor(runWith("failed"), "Churn")!.body).toContain("a step failed");
  });
});

describe("shouldNotifyRun", () => {
  const ctx = { hidden: true };
  it("alerts about a problem however short the run was, but a quick success only past the minimum duration", () => {
    const quickFail = runWith("failed", { updatedAt: 1_000_000 + 1500 });
    const quickOk = runWith("succeeded", { updatedAt: 1_000_000 + 1500 });
    const slowOk = runWith("succeeded", { updatedAt: 1_000_000 + 60_000 });
    expect(shouldNotifyRun(quickFail, runAlertFor(quickFail, "x")!, prefs(), "desktop", ctx)).toBe(true);
    expect(shouldNotifyRun(quickOk, runAlertFor(quickOk, "x")!, prefs(), "desktop", ctx)).toBe(false);
    expect(shouldNotifyRun(slowOk, runAlertFor(slowOk, "x")!, prefs(), "desktop", ctx)).toBe(true);
  });

  it("follows the same switches as job alerts: desktop on, only-when-hidden, on done, on failed", () => {
    const failed = runWith("failed");
    const ok = runWith("succeeded");
    const alert = (r: PipelineRun) => runAlertFor(r, "x")!;
    expect(shouldNotifyRun(failed, alert(failed), prefs({ desktop: false }), "desktop", ctx)).toBe(false);
    expect(shouldNotifyRun(failed, alert(failed), prefs({ onlyWhenHidden: true }), "desktop", { hidden: false })).toBe(false);
    expect(shouldNotifyRun(failed, alert(failed), prefs({ onlyWhenHidden: true }), "desktop", { hidden: true })).toBe(true);
    expect(shouldNotifyRun(failed, alert(failed), prefs({ onFailed: false }), "desktop", ctx)).toBe(false);
    expect(shouldNotifyRun(ok, alert(ok), prefs({ onDone: false }), "desktop", ctx)).toBe(false);
  });

  it("sends to the webhook only when it is on, https, and the matching event is switched on", () => {
    const failed = runWith("failed");
    const alert = runAlertFor(failed, "x")!;
    const hook = (patch: Partial<NotificationPrefs["webhook"]>) => prefs({ webhook: { ...DEFAULT_NOTIFICATION_PREFS.webhook, enabled: true, url: "https://hooks.example.com/x", ...patch } });
    expect(shouldNotifyRun(failed, alert, hook({}), "webhook", ctx)).toBe(true);
    expect(shouldNotifyRun(failed, alert, hook({ enabled: false }), "webhook", ctx)).toBe(false);
    expect(shouldNotifyRun(failed, alert, hook({ url: "http://insecure.example/x" }), "webhook", ctx)).toBe(false);
    expect(shouldNotifyRun(failed, alert, hook({ onFailed: false }), "webhook", ctx)).toBe(false);
    // a webhook is not held back by "only when the tab is hidden"
    expect(shouldNotifyRun(failed, alert, hook({}), "webhook", { hidden: false })).toBe(true);
  });
});

describe("runWebhookPayload", () => {
  it("carries the pipeline, the run's status and timing, and its summary. Nothing else", () => {
    const run = runWith("failed", { failureSummary: "boom", parameterValues: { secret: "x" } });
    const payload = runWebhookPayload(run, "Churn", runAlertFor(run, "Churn")!);
    expect(payload).toEqual({
      source: "dlway",
      event: "pipeline.failed",
      pipeline: { id: "def-1", name: "Churn" },
      run: { id: "run-1", status: "failed", startedAt: new Date(1_000_000).toISOString(), finishedAt: new Date(1_042_000).toISOString(), durationMs: 42_000, summary: "boom" },
    });
    expect(JSON.stringify(payload)).not.toContain("secret");
    expect(runWebhookPayload(runWith("succeeded"), "Churn", runAlertFor(runWith("succeeded"), "Churn")!).event).toBe("pipeline.done");
  });
});

describe("startRunNotifier", () => {
  const shown: { title: string; options: NotificationOptions; onclick?: () => void; close: () => void }[] = [];

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    shown.length = 0;
    class FakeNotification {
      static permission = "granted";
      onclick?: () => void;
      close = vi.fn();
      constructor(public title: string, public options: NotificationOptions) {
        shown.push(this as never);
      }
    }
    vi.stubGlobal("Notification", FakeNotification);
    (window as unknown as { Notification: unknown }).Notification = FakeNotification;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function env() {
    vi.resetModules();
    const store = await import("../../../lib/pipelines/runs/store");
    const events = await import("../../../lib/pipelines/events");
    const notify = await import("../../../lib/pipelines/runtime/runNotify");
    const nav = await import("../../../lib/studioNavigation");
    const { useNotificationPrefs } = await import("../../../lib/jobs/notifyPrefs");
    useNotificationPrefs.setState({ prefs: prefs(), loaded: true });
    return { store, events, notify, nav, useNotificationPrefs };
  }
  const settle = () => new Promise((r) => setTimeout(r, 30));

  it("raises one alert when a run ends, and clicking it opens that run in Pipelines", async () => {
    const { store, events, notify, nav } = await env();
    await store.createRun(runWith("failed", { failureSummary: "Node \"a\": nope" }), []);
    const stop = notify.startRunNotifier();
    try {
      events.emitPipelineEvent({ kind: "run", projectId: "p", definitionId: "def-1", runId: "run-1" });
      await settle();
      expect(shown).toHaveLength(1);
      expect(shown[0].title).toBe("Pipeline failed");
      expect(shown[0].options.tag).toBe("run-1");
      expect(shown[0].options.body).toContain("nope");

      const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
      shown[0].onclick!();
      expect(focus).toHaveBeenCalled();
      expect(shown[0].close).toHaveBeenCalled();
      expect(nav.consumeOpenViewRequest("pipelines")).toEqual({ view: "pipelines", target: { definitionId: "def-1", runId: "run-1" } });
    } finally {
      stop();
    }
  });

  it("says nothing for a draft saved, a cancelled run, or when alerts are off; and stops when stopped", async () => {
    const { store, events, notify, useNotificationPrefs } = await env();
    await store.createRun(runWith("cancelled"), []);
    const stop = notify.startRunNotifier();
    events.emitPipelineEvent({ kind: "draft", projectId: "p", definitionId: "def-1" });
    events.emitPipelineEvent({ kind: "run", projectId: "p", definitionId: "def-1", runId: "run-1" });
    await settle();
    expect(shown).toHaveLength(0);

    await store.createRun(runWith("failed", { id: "run-2" }), []);
    useNotificationPrefs.setState({ prefs: prefs({ desktop: false }), loaded: true });
    events.emitPipelineEvent({ kind: "run", projectId: "p", definitionId: "def-1", runId: "run-2" });
    await settle();
    expect(shown).toHaveLength(0);

    useNotificationPrefs.setState({ prefs: prefs(), loaded: true });
    stop();
    events.emitPipelineEvent({ kind: "run", projectId: "p", definitionId: "def-1", runId: "run-2" });
    await settle();
    expect(shown).toHaveLength(0);
  });

  it("is idempotent: starting twice does not double the alerts", async () => {
    const { store, events, notify } = await env();
    await store.createRun(runWith("failed"), []);
    const stopA = notify.startRunNotifier();
    const stopB = notify.startRunNotifier();
    events.emitPipelineEvent({ kind: "run", projectId: "p", definitionId: "def-1", runId: "run-1" });
    await settle();
    expect(shown).toHaveLength(1);
    stopA();
    stopB();
  });

  it("a pipeline step job no longer raises its own alert (the run does)", async () => {
    vi.resetModules();
    const { shouldNotify } = await import("../../../lib/jobs/notify");
    const job = { id: "j", kind: "pipelineStep", title: "Pipeline step: x", state: "failed", createdAt: 0, updatedAt: 60_000 } as never;
    expect(shouldNotify(job, prefs(), "desktop", { hidden: true })).toBe(false);
    expect(shouldNotify({ ...(job as object), kind: "import" } as never, prefs(), "desktop", { hidden: true })).toBe(true);
  });
});
