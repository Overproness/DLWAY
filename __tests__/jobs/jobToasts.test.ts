// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobToasts } from "@/components/studio/jobs/JobToasts";
import { useJobStore } from "@/lib/jobs/jobStore";
import type { Job, JobState } from "@/lib/jobs/types";

// Test the notification's lifetime independently of frame-based animation.
vi.mock("framer-motion", async () => {
  const { createElement } = await import("react");
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    useReducedMotion: () => false,
    motion: {
      div: (props: Record<string, unknown>) => {
        const domProps = { ...props };
        for (const key of ["initial", "animate", "exit", "transition"]) delete domProps[key];
        return createElement("div", domProps);
      },
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;

function addJob(state: JobState = "queued", projectId = "p1", kind: Job["kind"] = "import") {
  let job: Job;
  act(() => {
    job = useJobStore.getState().enqueue({ projectId, kind, title: "iris.csv", input: {} });
    if (state !== "queued") useJobStore.getState().updateJob(job.id, { state, attempts: 1 });
  });
  return useJobStore.getState().jobs[job!.id];
}

async function advance(ms: number) {
  await act(async () => { vi.advanceTimersByTime(ms); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-02T12:00:00Z"));
  useJobStore.setState({ jobs: {}, jobOrder: [] });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(JobToasts, { projectId: "p1" })));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("job notifications", () => {
  it("keeps active work visible, then expires the completed card while retaining its history", async () => {
    const job = addJob("running");
    await advance(30_000);
    expect(container.textContent).toContain("iris.csv");
    expect(container.querySelector("button")).toBeNull();
    act(() => {
      useJobStore.getState().appendLog(job.id, "info", "Imported 150 rows");
      useJobStore.getState().updateJob(job.id, { state: "done" });
    });
    await advance(4_999);
    expect(container.textContent).toContain("Done");
    await advance(1);
    expect(container.textContent).not.toContain("iris.csv");
    expect(useJobStore.getState().jobs[job.id].logs[0].message).toBe("Imported 150 rows");
    expect(useJobStore.getState().jobOrder).toContain(job.id);
  });

  it("gives failures eight seconds and cancellations five seconds", async () => {
    const failed = addJob("failed");
    const cancelled = addJob("cancelled");
    await advance(5_000);
    expect(container.querySelectorAll("[role=status]")).toHaveLength(1);
    await advance(3_000);
    expect(container.querySelectorAll("[role=status]")).toHaveLength(0);
    expect(useJobStore.getState().jobs[failed.id].state).toBe("failed");
    expect(useJobStore.getState().jobs[cancelled.id].state).toBe("cancelled");
  });

  it("manual dismissal hides the notification without deleting the job", () => {
    const job = addJob("done");
    act(() => container.querySelector<HTMLButtonElement>("button")!.click());
    expect(container.textContent).not.toContain("iris.csv");
    expect(useJobStore.getState().jobs[job.id]).toBeDefined();
  });

  it("pauses while focused and resumes the remaining time after focus leaves", async () => {
    addJob("done");
    await advance(2_000);
    const button = container.querySelector<HTMLButtonElement>("button")!;
    act(() => button.focus());
    await advance(20_000);
    expect(container.textContent).toContain("iris.csv");
    act(() => button.blur());
    await advance(2_999);
    expect(container.textContent).toContain("iris.csv");
    await advance(1);
    expect(container.textContent).not.toContain("iris.csv");
  });

  it("does not reset the timer on progress or log updates", async () => {
    const job = addJob("done");
    await advance(4_000);
    act(() => {
      useJobStore.getState().appendLog(job.id, "info", "Post-import details");
      useJobStore.getState().updateJob(job.id, { progress: { unit: "steps", done: 1 } });
    });
    await advance(1_000);
    expect(container.textContent).not.toContain("iris.csv");
  });

  it("shows fresh progress and a new completion notification when a job is retried", async () => {
    const job = addJob("failed");
    await advance(8_000);
    act(() => useJobStore.getState().updateJob(job.id, { state: "queued" }));
    expect(container.textContent).toContain("Queued");
    act(() => useJobStore.getState().updateJob(job.id, { state: "running", attempts: 2 }));
    await advance(10_000);
    expect(container.textContent).toContain("iris.csv");
    act(() => useJobStore.getState().updateJob(job.id, { state: "done" }));
    expect(container.textContent).toContain("Done");
    await advance(5_000);
    expect(container.textContent).not.toContain("iris.csv");
  });

  it("does not replay old completed notifications when switching back to a project", async () => {
    addJob("done");
    act(() => root.render(createElement(JobToasts, { projectId: "p2" })));
    await advance(30_000);
    act(() => root.render(createElement(JobToasts, { projectId: "p1" })));
    expect(container.textContent).not.toContain("iris.csv");
  });

  it("only shows import, extraction and conversion jobs for the active project", () => {
    addJob("running", "p2");
    addJob("running", "p1", "profile");
    expect(container.querySelectorAll("[role=status]")).toHaveLength(0);
    addJob("running", "p1", "extract");
    addJob("running", "p1", "convert");
    expect(container.querySelectorAll("[role=status]")).toHaveLength(2);
  });
});
