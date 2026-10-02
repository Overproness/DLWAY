import { describe, it, expect, beforeEach } from "vitest";
import { useJobStore, selectJobsForProject } from "../../lib/jobs/jobStore";

function resetStore() {
  useJobStore.setState({ jobs: {}, jobOrder: [] });
}

describe("jobStore", () => {
  beforeEach(resetStore);

  it("enqueue creates a queued job with sane defaults", () => {
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "import.csv", input: {} });
    expect(job.state).toBe("queued");
    expect(job.priority).toBe(0);
    expect(job.attempts).toBe(0);
    expect(job.logs).toEqual([]);
    expect(job.progress).toEqual({ unit: "steps", done: 0 });
    expect(useJobStore.getState().jobs[job.id]).toBe(job);
    expect(useJobStore.getState().jobOrder).toEqual([job.id]);
  });

  it("enqueue with the same explicit id twice returns the original job, not a duplicate", () => {
    const first = useJobStore.getState().enqueue({ id: "fixed", projectId: "p1", kind: "import", title: "a", input: {} });
    const second = useJobStore.getState().enqueue({ id: "fixed", projectId: "p1", kind: "import", title: "b", input: {} });
    expect(second).toBe(first);
    expect(second.title).toBe("a");
    expect(useJobStore.getState().jobOrder).toEqual(["fixed"]);
  });

  it("updateJob merges a patch and bumps updatedAt, no-ops for an unknown id", async () => {
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    const before = useJobStore.getState().jobs[job.id].updatedAt;
    await new Promise((r) => setTimeout(r, 2));
    useJobStore.getState().updateJob(job.id, { state: "running" });
    const after = useJobStore.getState().jobs[job.id];
    expect(after.state).toBe("running");
    expect(after.updatedAt).toBeGreaterThan(before);

    useJobStore.getState().updateJob("nonexistent", { state: "done" });
    expect(useJobStore.getState().jobs["nonexistent"]).toBeUndefined();
  });

  it("appendLog appends and caps the ring buffer at 200 entries, dropping the oldest", () => {
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    for (let i = 0; i < 205; i++) {
      useJobStore.getState().appendLog(job.id, "info", `line ${i}`);
    }
    const logs = useJobStore.getState().jobs[job.id].logs;
    expect(logs).toHaveLength(200);
    expect(logs[0].message).toBe("line 5"); // first 5 dropped
    expect(logs[199].message).toBe("line 204");
  });

  it("removeJob deletes the job and its order entry", () => {
    const a = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    const b = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "b", input: {} });
    useJobStore.getState().removeJob(a.id);
    expect(useJobStore.getState().jobs[a.id]).toBeUndefined();
    expect(useJobStore.getState().jobOrder).toEqual([b.id]);
  });

  it("hydrate merges jobs not already present, in-memory jobs win on id collision", () => {
    const local = useJobStore.getState().enqueue({ id: "shared", projectId: "p1", kind: "import", title: "local", input: {} });
    useJobStore.getState().hydrate([
      { ...local, title: "from-idb" }, // same id — should NOT overwrite the in-memory copy
      {
        id: "from-idb-only",
        projectId: "p1",
        kind: "export",
        title: "idb job",
        state: "failed",
        priority: 0,
        progress: { unit: "steps", done: 0 },
        attempts: 1,
        logs: [],
        input: {},
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    expect(useJobStore.getState().jobs["shared"].title).toBe("local");
    expect(useJobStore.getState().jobs["from-idb-only"].title).toBe("idb job");
    expect(useJobStore.getState().jobOrder).toEqual(["shared", "from-idb-only"]);
  });

  it("selectJobsForProject filters by project and preserves insertion order", () => {
    useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    useJobStore.getState().enqueue({ projectId: "p2", kind: "import", title: "b", input: {} });
    useJobStore.getState().enqueue({ projectId: "p1", kind: "export", title: "c", input: {} });
    const forP1 = selectJobsForProject(useJobStore.getState(), "p1");
    expect(forP1.map((j) => j.title)).toEqual(["a", "c"]);
  });
});
