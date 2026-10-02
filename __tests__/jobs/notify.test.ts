import { describe, it, expect, vi } from "vitest";
import {
  finishedTransitions,
  notificationContent,
  sendWebhook,
  shouldNotify,
  validateWebhookUrl,
  webhookPayload,
} from "../../lib/jobs/notify";
import { DEFAULT_NOTIFICATION_PREFS, type NotificationPrefs } from "../../lib/jobs/notifyPrefs";
import type { Job } from "../../lib/jobs/types";

function job(overrides: Partial<Job> = {}): Job {
  return {
    id: "j1",
    projectId: "p1",
    kind: "import",
    title: "titanic.csv",
    state: "running",
    priority: 0,
    progress: { unit: "rows", done: 0 },
    attempts: 1,
    logs: [],
    input: {},
    createdAt: 0,
    updatedAt: 30_000,
    ...overrides,
  };
}

const on: NotificationPrefs = {
  ...DEFAULT_NOTIFICATION_PREFS,
  desktop: true,
  webhook: { enabled: true, url: "https://hooks.example.com/x", onDone: true, onFailed: true },
};

describe("finishedTransitions", () => {
  it("reports running→done and queued→failed, ignoring progress updates and jobs new to the store", () => {
    const prev = { a: job({ id: "a" }), b: job({ id: "b", state: "queued" }), c: job({ id: "c" }) };
    const next = {
      a: job({ id: "a", state: "done" }),
      b: job({ id: "b", state: "failed" }),
      c: job({ id: "c", progress: { unit: "rows", done: 5 } }),
      d: job({ id: "d", state: "done" }), // hydrated from IndexedDB
    };
    expect(finishedTransitions(prev, next).map((j) => j.id)).toEqual(["a", "b"]);
  });

  it("doesn't re-report a job that was already done", () => {
    const done = job({ state: "done" });
    expect(finishedTransitions({ j1: done }, { j1: { ...done, logs: [] } })).toEqual([]);
  });
});

describe("shouldNotify", () => {
  const done = job({ state: "done" }) as Job & { state: "done" };

  it("desktop alerts respect the hidden-tab rule", () => {
    expect(shouldNotify(done, on, "desktop", { hidden: true })).toBe(true);
    expect(shouldNotify(done, on, "desktop", { hidden: false })).toBe(false);
    expect(shouldNotify(done, { ...on, onlyWhenHidden: false }, "desktop", { hidden: false })).toBe(true);
  });

  it("skips short jobs, housekeeping kinds, and turned-off events", () => {
    expect(shouldNotify({ ...done, updatedAt: 2_000 }, on, "desktop", { hidden: true })).toBe(false);
    expect(shouldNotify({ ...done, kind: "gc" }, on, "desktop", { hidden: true })).toBe(false);
    expect(shouldNotify(done, { ...on, onDone: false }, "desktop", { hidden: true })).toBe(false);
  });

  it("webhooks ignore visibility but need a valid URL", () => {
    expect(shouldNotify(done, on, "webhook", { hidden: false })).toBe(true);
    expect(shouldNotify(done, { ...on, webhook: { ...on.webhook, url: "http://insecure.example" } }, "webhook", { hidden: false })).toBe(false);
  });
});

describe("content and payload", () => {
  it("describes finished and failed jobs", () => {
    expect(notificationContent(job({ state: "done" }) as Job & { state: "done" })).toEqual({ title: "Import finished", body: "titanic.csv · took 30 s" });
    expect(notificationContent(job({ state: "failed", error: { message: "Bad header", retryable: true } }) as Job & { state: "failed" }).body).toBe(
      "titanic.csv: Bad header",
    );
  });

  it("carries only job metadata", () => {
    const payload = webhookPayload(job({ state: "done", input: { file: "secret rows" }, resultRefs: { rows: [1, 2] } }) as Job & { state: "done" });
    expect(Object.keys(payload.job).sort()).toEqual(["durationMs", "finishedAt", "id", "kind", "startedAt", "state", "title"]);
    expect(JSON.stringify(payload)).not.toContain("secret");
  });
});

describe("webhooks", () => {
  it("validates URLs", () => {
    expect(validateWebhookUrl("")).toBe("Enter the webhook URL.");
    expect(validateWebhookUrl("nope")).toBe("That isn't a valid URL.");
    expect(validateWebhookUrl("http://x.example")).toMatch(/https/);
    expect(validateWebhookUrl("https://x.example/hook")).toBeNull();
  });

  const payload = webhookPayload(job({ state: "done" }) as Job & { state: "done" });

  it("reports delivery when the endpoint allows cross-origin requests", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok", { status: 200 }));
    expect(await sendWebhook("https://x.example", payload, fetchImpl as unknown as typeof fetch)).toEqual({ status: "delivered" });
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toEqual({ "Content-Type": "text/plain;charset=UTF-8" });
  });

  it("falls back to no-cors and reports the send as unconfirmed", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.mode === "cors") throw new TypeError("Failed to fetch");
      return new Response(null, { status: 200 });
    });
    expect(await sendWebhook("https://x.example", payload, fetchImpl as unknown as typeof fetch)).toEqual({ status: "unconfirmed" });
  });

  it("reports an error status from the endpoint", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 404, statusText: "Not Found" }));
    expect(await sendWebhook("https://x.example", payload, fetchImpl as unknown as typeof fetch)).toEqual({ status: "error", message: "The endpoint answered 404 Not Found." });
  });
});
