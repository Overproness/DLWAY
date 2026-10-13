// Leaving a project while a pipeline runs in it: asked about first, and stopped properly when the person agrees.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Active = { runId: string; projectId: string; definitionId: string };

async function setup(active: Active[], names: Record<string, string> = {}) {
  vi.resetModules();
  const cancelRun = vi.fn((_runId: string) => {});
  let settled = 0;
  const awaitRunTerminal = vi.fn(async (_runId: string) => {
    await Promise.resolve();
    settled++;
  });
  vi.doMock("../../../lib/pipelines/runtime/coordinator", () => ({ listActiveRuns: () => active, cancelRun, awaitRunTerminal }));
  vi.doMock("../../../lib/pipelines/definitions/revisionStore", () => ({
    getDefinition: async (id: string) => (names[id] ? { id, name: names[id] } : undefined),
  }));
  const guard = await import("../../../lib/pipelines/runtime/projectSwitchGuard");
  return { guard, cancelRun, awaitRunTerminal, settledCount: () => settled };
}

describe("confirmLeaveProject", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    vi.doUnmock("../../../lib/pipelines/runtime/coordinator");
    vi.doUnmock("../../../lib/pipelines/definitions/revisionStore");
  });

  it("goes ahead without asking when nothing is running in the project", async () => {
    const { guard } = await setup([{ runId: "r1", projectId: "other", definitionId: "d1" }]);
    const handler = vi.fn(async () => false);
    guard.setLeaveProjectHandler(handler);
    expect(await guard.confirmLeaveProject("p1")).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    expect(await guard.confirmLeaveProject(null)).toBe(true);
    expect(await guard.confirmLeaveProject(undefined)).toBe(true);
  });

  it("goes ahead when nobody is there to ask. The run then stops by itself, as before", async () => {
    const { guard, cancelRun } = await setup([{ runId: "r1", projectId: "p1", definitionId: "d1" }]);
    expect(await guard.confirmLeaveProject("p1")).toBe(true);
    expect(cancelRun).not.toHaveBeenCalled();
  });

  it("asks with the pipelines' names, and stays put when the answer is no. Nothing is cancelled", async () => {
    const { guard, cancelRun } = await setup([{ runId: "r1", projectId: "p1", definitionId: "d1" }, { runId: "r2", projectId: "p1", definitionId: "d2" }], { d1: "Churn" });
    const seen: unknown[] = [];
    guard.setLeaveProjectHandler(async (runs) => {
      seen.push(runs);
      return false;
    });
    expect(await guard.confirmLeaveProject("p1")).toBe(false);
    expect(seen[0]).toEqual([{ runId: "r1", definitionId: "d1", name: "Churn" }, { runId: "r2", definitionId: "d2", name: "A pipeline" }]);
    expect(cancelRun).not.toHaveBeenCalled();
  });

  it("stops this project's runs, and only them, then waits for each to settle, when the person agrees", async () => {
    const { guard, cancelRun, awaitRunTerminal, settledCount } = await setup([
      { runId: "r1", projectId: "p1", definitionId: "d1" },
      { runId: "elsewhere", projectId: "p2", definitionId: "d3" },
      { runId: "r2", projectId: "p1", definitionId: "d2" },
    ]);
    guard.setLeaveProjectHandler(async (_runs, stop) => {
      await stop();
      return true;
    });
    expect(await guard.confirmLeaveProject("p1")).toBe(true);
    expect(cancelRun.mock.calls.map((c) => c[0])).toEqual(["r1", "r2"]);
    expect(awaitRunTerminal.mock.calls.map((c) => c[0])).toEqual(["r1", "r2"]);
    expect(settledCount()).toBe(2); // it did not answer before both had settled
  });

  it("a run that fails while settling does not stop the others from being waited for", async () => {
    const { guard, awaitRunTerminal } = await setup([{ runId: "r1", projectId: "p1", definitionId: "d1" }, { runId: "r2", projectId: "p1", definitionId: "d2" }]);
    awaitRunTerminal.mockRejectedValueOnce(new Error("gone"));
    guard.setLeaveProjectHandler(async (_runs, stop) => {
      await stop();
      return true;
    });
    await expect(guard.confirmLeaveProject("p1")).resolves.toBe(true);
    expect(awaitRunTerminal).toHaveBeenCalledTimes(2);
  });

  it("unregistering the handler puts things back to no guard, and only the registered handler can unregister itself", async () => {
    const { guard } = await setup([{ runId: "r1", projectId: "p1", definitionId: "d1" }]);
    const first = vi.fn(async () => false);
    const second = vi.fn(async () => false);
    const stopFirst = guard.setLeaveProjectHandler(first);
    guard.setLeaveProjectHandler(second);
    stopFirst(); // the first is no longer the registered one: this must not remove the second
    expect(await guard.confirmLeaveProject("p1")).toBe(false);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
