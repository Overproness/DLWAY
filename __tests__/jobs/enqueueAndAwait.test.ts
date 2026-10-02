import { describe, it, expect, beforeEach } from "vitest";
import { useJobStore } from "../../lib/jobs/jobStore";
import { awaitJob, enqueueJobAndAwait } from "../../lib/jobs/enqueueAndAwait";

describe("lib/jobs/enqueueAndAwait.ts", () => {
  beforeEach(() => {
    useJobStore.setState({ jobs: {}, jobOrder: [] });
  });

  it("resolves immediately if the job is already terminal", async () => {
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "gc", title: "t", input: {} });
    useJobStore.getState().updateJob(job.id, { state: "done" });
    const result = await awaitJob(job.id);
    expect(result.state).toBe("done");
  });

  it("resolves once the job later transitions to a terminal state", async () => {
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "gc", title: "t", input: {} });
    const promise = awaitJob(job.id);

    let settled = false;
    promise.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false); // still pending — the job hasn't reached a terminal state yet

    useJobStore.getState().updateJob(job.id, { state: "failed", error: { message: "boom", retryable: false } });
    const result = await promise;
    expect(result.state).toBe("failed");
    expect(result.error?.message).toBe("boom");
  });

  it("enqueueJobAndAwait enqueues then awaits in one call", async () => {
    const promise = enqueueJobAndAwait({ projectId: "p1", kind: "gc", title: "t", input: {} });
    const jobId = useJobStore.getState().jobOrder[0];
    useJobStore.getState().updateJob(jobId, { state: "done" });
    const result = await promise;
    expect(result.id).toBe(jobId);
    expect(result.state).toBe("done");
  });
});
