// A pipeline's step jobs, folded into one row per run for Job Centre.

import { describe, expect, it } from "vitest";
import { RUN_ROW_PREFIX, groupPipelineRuns, isRunRow, runRowInput } from "../../lib/jobs/pipelineRunRows";
import type { Job, JobState } from "../../lib/jobs/types";

let clock = 1000;
function step(runId: string, nodeId: string, state: JobState, extra: Partial<Job> = {}, attempt = 1): Job {
  clock += 10;
  return {
    id: `${runId}:${nodeId}:${attempt}`, projectId: "p", kind: "pipelineStep", title: `Pipeline step: ${nodeId}`, state, priority: 0,
    progress: { unit: "steps", done: 0 }, attempts: 1, logs: [], createdAt: clock, updatedAt: clock + 5,
    input: { definitionId: "def-1", pipelineRunId: runId, nodeId, attemptId: `${runId}:${nodeId}:${attempt}`, operationId: `op.${nodeId}` },
    ...extra,
  };
}
const other = (id: string, kind: Job["kind"] = "import"): Job => ({ id, projectId: "p", kind, title: id, state: "done", priority: 0, progress: { unit: "files", done: 1 }, attempts: 1, logs: [], input: {}, createdAt: 1, updatedAt: 2 });

describe("groupPipelineRuns", () => {
  it("folds a run's step jobs into one row and passes every other job through, in order", () => {
    const jobs = [other("a"), step("r1", "n1", "done"), other("b", "profile"), step("r1", "n2", "running", { progress: { unit: "steps", done: 0, pct: 40, stage: "Epoch 4/10" } })];
    const grouped = groupPipelineRuns(jobs);
    expect(grouped.map((j) => j.id)).toEqual(["a", `${RUN_ROW_PREFIX}r1`, "b"]);
    const row = grouped[1];
    expect(isRunRow(row)).toBe(true);
    expect(isRunRow(grouped[0])).toBe(false);
    expect(row).toMatchObject({ kind: "pipelineStep", state: "running", progress: { unit: "steps", done: 1, pct: 40, stage: "Epoch 4/10" } });
    expect(runRowInput(row)).toEqual({ pipelineRunId: "r1", definitionId: "def-1", childJobIds: ["r1:n1:1", "r1:n2:1"] });
  });

  it("names the row after the pipeline when it can, and says what is running when the step has no stage", () => {
    const jobs = [step("r1", "n1", "running")];
    expect(groupPipelineRuns(jobs)[0].title).toBe("Pipeline run");
    const named = groupPipelineRuns(jobs, (id) => (id === "def-1" ? "Churn" : undefined))[0];
    expect(named.title).toBe("Churn");
    expect(named.progress.stage).toBe("Running op.n1");
  });

  it("keeps two runs apart", () => {
    const grouped = groupPipelineRuns([step("r1", "n1", "done"), step("r2", "n1", "failed", { error: { message: "boom", retryable: false } }), step("r1", "n2", "done")]);
    expect(grouped.map((j) => [j.id, j.state])).toEqual([[`${RUN_ROW_PREFIX}r1`, "done"], [`${RUN_ROW_PREFIX}r2`, "failed"]]);
    expect(grouped[1].error).toEqual({ message: "boom", retryable: false });
  });

  it("is queued when nothing runs yet, failed when a step failed and nothing is in flight, cancelled only when every step was", () => {
    expect(groupPipelineRuns([step("r", "n1", "done"), step("r", "n2", "queued")])[0].state).toBe("queued");
    expect(groupPipelineRuns([step("r", "n1", "done"), step("r", "n2", "failed", { error: { message: "x", retryable: true } })])[0].state).toBe("failed");
    expect(groupPipelineRuns([step("r", "n1", "cancelled"), step("r", "n2", "cancelled")])[0].state).toBe("cancelled");
    expect(groupPipelineRuns([step("r", "n1", "done"), step("r", "n2", "cancelled")])[0].state).toBe("done");
    // a running step wins over an earlier failure elsewhere
    expect(groupPipelineRuns([step("r", "n1", "failed"), step("r", "n2", "running")])[0].state).toBe("running");
  });

  it("counts only a step's latest attempt, so a step that failed and then passed doesn't make the run failed", () => {
    const jobs = [step("r", "n1", "failed", { error: { message: "worker did not start", retryable: false } }, 1), step("r", "n1", "done", {}, 2)];
    const row = groupPipelineRuns(jobs)[0];
    expect(row.state).toBe("done");
    expect(row.error).toBeUndefined();
    expect(row.progress.done).toBe(1);
    // both attempts are what dismissing the row removes
    expect(runRowInput(row)!.childJobIds).toEqual(["r:n1:1", "r:n1:2"]);
  });

  it("never offers a retry: the row's error is not retryable, so a step can't be re-run outside its run", () => {
    const row = groupPipelineRuns([step("r", "n1", "failed", { error: { message: "x", retryable: true } })])[0];
    expect(row.error?.retryable).toBe(false);
  });

  it("spans the run's whole time, and leaves the jobs it was given alone", () => {
    const jobs = [step("r", "n1", "done"), step("r", "n2", "done")];
    const copy = JSON.stringify(jobs);
    const row = groupPipelineRuns(jobs)[0];
    expect(row.createdAt).toBe(jobs[0].createdAt);
    expect(row.updatedAt).toBe(jobs[1].updatedAt);
    expect(JSON.stringify(jobs)).toBe(copy);
  });

  it("leaves a pipeline-step job with no run id as an ordinary job", () => {
    const orphan = step("r", "n1", "done", { input: { nodeId: "n1" } });
    expect(groupPipelineRuns([orphan])).toEqual([orphan]);
  });
});
