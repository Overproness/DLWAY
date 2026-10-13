import { describe, expect, it, vi } from "vitest";
import { sameTarget, schedulerTick, type SchedulerDeps } from "@/lib/pipelines/runtime/scheduler";
import { describeTrigger, formatClock, initialCron, initialDaily, initialInterval, nextDailyOccurrence, parseClock } from "@/lib/pipelines/triggers";
import type { PipelineDefinition, PipelineTriggerConfig } from "@/lib/pipelines/types";

// The scheduler decides what is due; these tests drive that decision with injected dependencies, so
// no timers, workers or IndexedDB are involved.

const MINUTE = 60_000;
const NOW = 1_700_000_000_000;

function definition(id: string, over: Partial<PipelineDefinition> = {}): PipelineDefinition {
  return {
    id,
    projectId: "p1",
    name: id,
    schemaVersion: 1,
    draft: null,
    publishedRevisionId: `${id}-rev`,
    createdAt: 0,
    updatedAt: 0,
    archived: false,
    ...over,
  };
}

interface Harness {
  deps: SchedulerDeps;
  saved: Map<string, PipelineTriggerConfig>;
  startRun: ReturnType<typeof vi.fn>;
}

function harness(
  definitions: PipelineDefinition[],
  over: Partial<SchedulerDeps> & { versions?: Record<string, { versionId: string; parentVersionId: string | null; writtenByPipeline: boolean } | null>; busy?: string[]; startOk?: boolean } = {},
): Harness {
  const saved = new Map<string, PipelineTriggerConfig>();
  const startRun = vi.fn(async () => (over.startOk === false ? { ok: false as const, issues: [{ severity: "error" as const, message: "Nothing to run", code: "x" }] } : { ok: true as const, runId: "run-1" }));
  const deps: SchedulerDeps = {
    now: () => NOW,
    activeProjectId: () => "p1",
    isLeader: () => true,
    runInFlightHere: () => false,
    listDefinitions: async () => definitions.map((d) => ({ ...d, trigger: saved.get(d.id) ?? d.trigger })),
    activeDefinitionIds: async () => new Set(over.busy ?? []),
    startRun: startRun as unknown as SchedulerDeps["startRun"],
    saveTrigger: async (id, trigger) => {
      saved.set(id, trigger);
    },
    newestVersion: (_project, datasetId) => (over.versions ? (over.versions[datasetId] ?? null) : null),
    ...over,
  };
  return { deps, saved, startRun };
}

describe("interval schedules", () => {
  it("runs a pipeline that is due, then moves the next time one interval on", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: NOW - 1 };
    const h = harness([definition("a", { trigger })]);
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual(["a"]);
    expect(h.startRun).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", revisionId: "a-rev", triggerContext: { kind: "interval", scheduled: true } }));
    const after = h.saved.get("a");
    expect(after).toMatchObject({ kind: "interval", lastTriggeredAt: NOW, nextDueAt: NOW + 5 * MINUTE, lastMessage: "Started." });
  });

  it("an every-minute schedule runs at the tick that is a minute after the last, even when that tick fires a hair early", async () => {
    // The last run started at NOW and set the next time to NOW + 1 minute; the tick two intervals of 30 s later fires 5 ms early.
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW + MINUTE };
    const early = harness([definition("a", { trigger })], { now: () => NOW + MINUTE - 5 });
    expect((await schedulerTick(early.deps)).started).toEqual(["a"]);
    // but a tick that really is early — half a tick before it is due — leaves it alone
    const tooEarly = harness([definition("a", { trigger })], { now: () => NOW + MINUTE - 30_000 });
    expect((await schedulerTick(tooEarly.deps)).started).toEqual([]);
  });

  it("does nothing before it is due", async () => {
    const h = harness([definition("a", { trigger: { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: NOW + MINUTE } })]);
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.saved.size).toBe(0);
  });

  it("runs an overdue schedule ONCE, not once per missed interval", async () => {
    // Tab was closed for hours: nextDueAt is far in the past.
    const h = harness([definition("a", { trigger: { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW - 5 * 60 * MINUTE } })]);
    await schedulerTick(h.deps);
    expect(h.startRun).toHaveBeenCalledTimes(1);
    expect((h.saved.get("a") as { nextDueAt: number }).nextDueAt).toBe(NOW + MINUTE);
    // A second pass right after finds it not due.
    await schedulerTick(h.deps);
    expect(h.startRun).toHaveBeenCalledTimes(1);
  });

  it("skips (and stays due) while the pipeline already has a run in progress", async () => {
    const h = harness([definition("a", { trigger: { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW - 1 } })], { busy: ["a"] });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(result.skipped).toEqual([{ definitionId: "a", reason: "A run is already in progress." }]);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.saved.size).toBe(0); // not advanced: it runs at the next pass after the current run ends
  });

  it("never runs when a run is in flight in this tab, in a non-leader tab, or with no project", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW - 1 };
    for (const over of [{ runInFlightHere: () => true }, { isLeader: () => false }, { activeProjectId: () => null }] as Partial<SchedulerDeps>[]) {
      const h = harness([definition("a", { trigger })], over);
      const result = await schedulerTick(h.deps);
      expect(result.started).toEqual([]);
      expect(h.startRun).not.toHaveBeenCalled();
    }
  });

  it("ignores disabled triggers and archived pipelines", async () => {
    const due = { kind: "interval" as const, everyMinutes: 1, nextDueAt: NOW - 1 };
    const h = harness([definition("off", { trigger: { ...due, enabled: false } }), definition("gone", { archived: true, trigger: { ...due, enabled: true } })]);
    await schedulerTick(h.deps);
    expect(h.startRun).not.toHaveBeenCalled();
  });

  it("starts one pipeline per pass so heavy steps never pile up", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW - 1 };
    const h = harness([definition("a", { trigger }), definition("b", { trigger })]);
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual(["a"]);
    expect(h.saved.has("b")).toBe(false); // b is still due for the next pass
  });

  it("does not run an unpublished pipeline, and says so", async () => {
    const h = harness([definition("a", { publishedRevisionId: undefined, trigger: { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW - 1 } })]);
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.saved.get("a")).toMatchObject({ lastMessage: "Not run, publish the pipeline first.", nextDueAt: NOW + MINUTE });
  });

  it("records why a start was refused, and still moves on to the next interval", async () => {
    const h = harness([definition("a", { trigger: { kind: "interval", everyMinutes: 1, enabled: true, nextDueAt: NOW - 1 } })], { startOk: false });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(result.skipped[0]).toEqual({ definitionId: "a", reason: "Nothing to run" });
    expect(h.saved.get("a")).toMatchObject({ lastMessage: "Could not start: Nothing to run", nextDueAt: NOW + MINUTE });
  });
});

describe("dataset-version triggers", () => {
  const watch = (extra: Partial<Extract<PipelineTriggerConfig, { kind: "datasetVersion" }>> = {}): PipelineTriggerConfig => ({ kind: "datasetVersion", datasetId: "ds", enabled: true, ...extra });

  it("only records the current version the first time it sees the dataset (no run for what already exists)", async () => {
    const h = harness([definition("a", { trigger: watch() })], { versions: { ds: { versionId: "v1", parentVersionId: null, writtenByPipeline: false } } });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.saved.get("a")).toMatchObject({ kind: "datasetVersion", lastVersionId: "v1" });
  });

  it("runs when a new version appears, once", async () => {
    const versions = { ds: { versionId: "v2", parentVersionId: "v1", writtenByPipeline: false } };
    const h = harness([definition("a", { trigger: watch({ lastVersionId: "v1" }) })], { versions });
    const first = await schedulerTick(h.deps);
    expect(first.started).toEqual(["a"]);
    expect(h.startRun).toHaveBeenCalledWith(expect.objectContaining({ triggerContext: { kind: "datasetVersionEvent", scheduled: true } }));
    expect(h.saved.get("a")).toMatchObject({ lastVersionId: "v2", lastMessage: "Started." });
    const second = await schedulerTick(h.deps);
    expect(second.started).toEqual([]);
    expect(h.startRun).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the newest version is the one already seen", async () => {
    const h = harness([definition("a", { trigger: watch({ lastVersionId: "v2" }) })], { versions: { ds: { versionId: "v2", parentVersionId: "v1", writtenByPipeline: false } } });
    await schedulerTick(h.deps);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.saved.size).toBe(0);
  });

  it("does not loop on a version a pipeline itself wrote on top of the last one seen", async () => {
    const h = harness([definition("a", { trigger: watch({ lastVersionId: "v2" }) })], { versions: { ds: { versionId: "v3", parentVersionId: "v2", writtenByPipeline: true } } });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.saved.get("a")).toMatchObject({ lastVersionId: "v3" }); // remembered, so it is not "new" again
  });

  it("still runs when a pipeline's version is stacked on someone else's upload made meanwhile", async () => {
    // v2 was uploaded during a run, then the run wrote v3 on top of it: v2 is real new data.
    const h = harness([definition("a", { trigger: watch({ lastVersionId: "v1" }) })], { versions: { ds: { versionId: "v3", parentVersionId: "v2", writtenByPipeline: true } } });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual(["a"]);
  });

  it("reports a watched dataset that no longer exists instead of failing", async () => {
    const h = harness([definition("a", { trigger: watch({ lastVersionId: "v1" }) })], { versions: { ds: null } });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(result.skipped).toEqual([{ definitionId: "a", reason: "The dataset it watches no longer exists." }]);
  });

  it("keeps a new version pending while the pipeline is busy, and runs it after", async () => {
    const versions = { ds: { versionId: "v2", parentVersionId: "v1", writtenByPipeline: false } };
    const busyHarness = harness([definition("a", { trigger: watch({ lastVersionId: "v1" }) })], { versions, busy: ["a"] });
    const skipped = await schedulerTick(busyHarness.deps);
    expect(skipped.skipped[0]?.reason).toBe("A run is already in progress.");
    expect(busyHarness.saved.size).toBe(0); // lastVersionId not advanced, so it is still new

    const idleHarness = harness([definition("a", { trigger: watch({ lastVersionId: "v1" }) })], { versions });
    expect((await schedulerTick(idleHarness.deps)).started).toEqual(["a"]);
  });
});

describe("trigger labels", () => {
  it("describes an enabled schedule in words and hides a disabled or missing one", () => {
    expect(describeTrigger({ kind: "interval", everyMinutes: 60, enabled: true })).toBe("every hour");
    expect(describeTrigger({ kind: "interval", everyMinutes: 7, enabled: true })).toBe("every 7 minutes");
    expect(describeTrigger({ kind: "datasetVersion", datasetId: "ds", enabled: true })).toBe("when a dataset gets a new version");
    expect(describeTrigger({ kind: "interval", everyMinutes: 5, enabled: false })).toBeNull();
    expect(describeTrigger(undefined)).toBeNull();
  });

  it("makes the first run one interval away, not immediate", () => {
    expect(initialInterval(15, NOW)).toEqual({ kind: "interval", everyMinutes: 15, enabled: true, nextDueAt: NOW + 15 * MINUTE });
  });
});

describe("daily schedules", () => {
  // Local clock times, so the tests hold in any time zone.
  const at = (year: number, month: number, day: number, hour: number, minute = 0) => new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
  const EIGHT = 8 * 60;

  it("next occurrence is today while the time is still ahead, tomorrow once it has passed", () => {
    expect(nextDailyOccurrence(EIGHT, at(2026, 3, 10, 7, 0))).toBe(at(2026, 3, 10, 8, 0));
    expect(nextDailyOccurrence(EIGHT, at(2026, 3, 10, 9, 30))).toBe(at(2026, 3, 11, 8, 0));
    // Exactly at the time counts as passed: it never returns "now".
    expect(nextDailyOccurrence(EIGHT, at(2026, 3, 10, 8, 0))).toBe(at(2026, 3, 11, 8, 0));
    // Month and year boundaries.
    expect(nextDailyOccurrence(EIGHT, at(2026, 12, 31, 20, 0))).toBe(at(2027, 1, 1, 8, 0));
    expect(nextDailyOccurrence(23 * 60 + 59, at(2026, 2, 28, 23, 59, ))).toBe(at(2026, 3, 1, 23, 59));
  });

  it("reads and writes a clock time, refusing anything that isn't one", () => {
    expect(formatClock(8 * 60 + 5)).toBe("08:05");
    expect(formatClock(0)).toBe("00:00");
    expect(parseClock("08:05")).toBe(485);
    expect(parseClock("8:05")).toBe(485);
    expect(parseClock("23:59")).toBe(1439);
    for (const bad of ["", "24:00", "12:60", "12", "ab:cd", "12:5"]) expect(parseClock(bad)).toBeNull();
  });

  it("is described in words, and starts at the next occurrence", () => {
    expect(describeTrigger({ kind: "daily", atMinutes: EIGHT + 30, enabled: true })).toBe("every day at 08:30");
    expect(describeTrigger({ kind: "daily", atMinutes: EIGHT, enabled: false })).toBeNull();
    const now = at(2026, 3, 10, 9, 0);
    expect(initialDaily(EIGHT, now)).toEqual({ kind: "daily", atMinutes: EIGHT, enabled: true, nextDueAt: at(2026, 3, 11, 8, 0) });
  });

  it("runs when due, then waits for the same time the next day", async () => {
    const now = at(2026, 3, 10, 8, 0, ) + 20_000; // 20 s after 08:00
    const trigger: PipelineTriggerConfig = { kind: "daily", atMinutes: EIGHT, enabled: true, nextDueAt: at(2026, 3, 10, 8, 0) };
    const h = harness([definition("a", { trigger })], { now: () => now });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual(["a"]);
    expect(h.startRun).toHaveBeenCalledWith(expect.objectContaining({ triggerContext: { kind: "daily", scheduled: true } }));
    expect(h.saved.get("a")).toMatchObject({ kind: "daily", nextDueAt: at(2026, 3, 11, 8, 0), lastTriggeredAt: now, lastMessage: "Started." });
  });

  it("does not run before its time", async () => {
    const trigger: PipelineTriggerConfig = { kind: "daily", atMinutes: EIGHT, enabled: true, nextDueAt: at(2026, 3, 10, 8, 0) };
    const h = harness([definition("a", { trigger })], { now: () => at(2026, 3, 10, 7, 59) });
    await schedulerTick(h.deps);
    expect(h.startRun).not.toHaveBeenCalled();
  });

  it("runs an overdue day ONCE when the project is opened again, however many days were missed", async () => {
    const now = at(2026, 3, 15, 14, 0); // five days late
    const trigger: PipelineTriggerConfig = { kind: "daily", atMinutes: EIGHT, enabled: true, nextDueAt: at(2026, 3, 10, 8, 0) };
    const h = harness([definition("a", { trigger })], { now: () => now });
    await schedulerTick(h.deps);
    expect(h.startRun).toHaveBeenCalledTimes(1);
    expect((h.saved.get("a") as { nextDueAt: number }).nextDueAt).toBe(at(2026, 3, 16, 8, 0));
    await schedulerTick(h.deps);
    expect(h.startRun).toHaveBeenCalledTimes(1);
  });
});

describe("cron schedules", () => {
  const at = (year: number, month: number, day: number, hour: number, minute = 0) => new Date(year, month - 1, day, hour, minute, 0, 0).getTime();

  it("runs when due, then waits for the next matching time", async () => {
    // 2026-03-13 is a Friday: 08:30 on weekdays next matches Monday the 16th.
    const now = at(2026, 3, 13, 8, 30) + 10_000;
    const trigger: PipelineTriggerConfig = { kind: "cron", expression: "30 8 * * 1-5", enabled: true, nextDueAt: at(2026, 3, 13, 8, 30) };
    const h = harness([definition("a", { trigger })], { now: () => now });
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual(["a"]);
    expect(h.startRun).toHaveBeenCalledWith(expect.objectContaining({ triggerContext: { kind: "cron", scheduled: true } }));
    expect(h.saved.get("a")).toMatchObject({ kind: "cron", nextDueAt: at(2026, 3, 16, 8, 30), lastMessage: "Started." });
  });

  it("turns itself off, saying why, when its expression can't come due any more", async () => {
    const now = at(2026, 3, 13, 9, 0);
    const trigger: PipelineTriggerConfig = { kind: "cron", expression: "not a schedule", enabled: true, nextDueAt: at(2026, 3, 13, 8, 30) };
    const h = harness([definition("a", { trigger })], { now: () => now });
    await schedulerTick(h.deps);
    expect(h.saved.get("a")).toMatchObject({ enabled: false, lastMessage: expect.stringContaining("never comes due again") });
  });

  it("describes itself with its expression", () => {
    expect(describeTrigger({ kind: "cron", expression: "*/15 * * * *", enabled: true })).toBe("on schedule */15 * * * *");
    expect(initialCron("0 9 * * mon", at(2026, 3, 10, 12))).toEqual({ kind: "cron", expression: "0 9 * * mon", enabled: true, nextDueAt: at(2026, 3, 16, 9, 0) });
    expect(initialCron("  0   9  * *  mon ", at(2026, 3, 10, 12))).toMatchObject({ expression: "0 9 * * mon" }); // spacing is tidied
    expect(initialCron("nonsense", 0)).toBeNull();
  });
});

describe("what to do about times missed while nothing was running", () => {
  const MIN = 60_000;

  it("by default a missed time runs once when the project is open again", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 60, enabled: true, nextDueAt: NOW - 3 * 60 * MIN };
    const h = harness([definition("a", { trigger })]);
    expect((await schedulerTick(h.deps)).started).toEqual(["a"]);
  });

  it("with skip, a time that passed long ago doesn't run. The schedule moves to its next time", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 60, enabled: true, catchUp: "skip", nextDueAt: NOW - 3 * 60 * MIN };
    const h = harness([definition("a", { trigger })]);
    const result = await schedulerTick(h.deps);
    expect(result.started).toEqual([]);
    expect(result.skipped).toEqual([{ definitionId: "a", reason: "Its time passed while DLWAY wasn't running." }]);
    expect(h.startRun).not.toHaveBeenCalled();
    const saved = h.saved.get("a") as { nextDueAt: number; lastTriggeredAt?: number; lastMessage: string };
    expect(saved.nextDueAt).toBe(NOW + 60 * MIN);
    expect(saved.lastTriggeredAt).toBeUndefined(); // it did not run, so it isn't "last run"
    expect(saved.lastMessage).toContain("Skipped");
  });

  it("with skip, a time only a little late still runs. That is on time, not missed", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 60, enabled: true, catchUp: "skip", nextDueAt: NOW - 2 * MIN };
    const h = harness([definition("a", { trigger })]);
    expect((await schedulerTick(h.deps)).started).toEqual(["a"]);
  });

  it("with skip, the boundary is five minutes", async () => {
    const late = (ms: number): PipelineTriggerConfig => ({ kind: "daily", atMinutes: 480, enabled: true, catchUp: "skip", nextDueAt: NOW - ms });
    expect((await schedulerTick(harness([definition("a", { trigger: late(5 * MIN) })]).deps)).started).toEqual(["a"]);
    expect((await schedulerTick(harness([definition("a", { trigger: late(5 * MIN + 1) })]).deps)).started).toEqual([]);
  });

  it("applies to daily and cron schedules, never to a dataset trigger", async () => {
    const h = harness([definition("a", { trigger: { kind: "cron", expression: "0 8 * * *", enabled: true, catchUp: "skip", nextDueAt: NOW - 60 * MIN } })]);
    await schedulerTick(h.deps);
    expect(h.startRun).not.toHaveBeenCalled();
    expect((h.saved.get("a") as { nextDueAt: number }).nextDueAt).toBeGreaterThan(NOW);
  });
});

describe("parameter values for automatic runs", () => {
  it("are given to the run", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: NOW - 1, parameterValues: { seed: 7, mode: "fast" } };
    const h = harness([definition("a", { trigger })]);
    await schedulerTick(h.deps);
    expect(h.startRun).toHaveBeenCalledWith(expect.objectContaining({ parameterValues: { seed: 7, mode: "fast" } }));
    expect((h.saved.get("a") as { parameterValues: unknown }).parameterValues).toEqual({ seed: 7, mode: "fast" }); // and kept
  });

  it("are given to a dataset-triggered run too", async () => {
    const trigger: PipelineTriggerConfig = { kind: "datasetVersion", datasetId: "ds", enabled: true, lastVersionId: "v1", parameterValues: { threshold: 0.4 } };
    const h = harness([definition("a", { trigger })], { versions: { ds: { versionId: "v2", parentVersionId: "v1", writtenByPipeline: false } } });
    await schedulerTick(h.deps);
    expect(h.startRun).toHaveBeenCalledWith(expect.objectContaining({ parameterValues: { threshold: 0.4 } }));
  });

  it("that a run refuses are recorded as the reason it didn't start", async () => {
    const trigger: PipelineTriggerConfig = { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: NOW - 1, parameterValues: { gone: 1 } };
    const h = harness([definition("a", { trigger })], { startOk: false });
    await schedulerTick(h.deps);
    expect(h.saved.get("a")).toMatchObject({ lastMessage: expect.stringContaining("Could not start") });
  });
});

describe("telling whether the person changed a trigger while the scheduler was working", () => {
  const base: PipelineTriggerConfig = { kind: "interval", everyMinutes: 5, enabled: true, nextDueAt: 1 };

  it("the same setting with new bookkeeping is the same target", () => {
    expect(sameTarget(base, { ...base, nextDueAt: 999, lastTriggeredAt: 5, lastMessage: "Started." })).toBe(true);
  });

  it("a different interval, kind, disabled state, values or catch-up choice is not", () => {
    expect(sameTarget(base, { ...base, everyMinutes: 10 })).toBe(false);
    expect(sameTarget(base, { kind: "daily", atMinutes: 480, enabled: true })).toBe(false);
    expect(sameTarget({ ...base, enabled: false }, base)).toBe(false);
    expect(sameTarget(undefined, base)).toBe(false);
    expect(sameTarget({ ...base, parameterValues: { a: 1 } }, base)).toBe(false); // the person edited the values meanwhile
    expect(sameTarget(base, { ...base, parameterValues: { a: 1 } })).toBe(false);
    expect(sameTarget({ ...base, catchUp: "skip" }, base)).toBe(false);
    expect(sameTarget({ kind: "cron", expression: "0 8 * * *", enabled: true }, { kind: "cron", expression: "0 9 * * *", enabled: true })).toBe(false);
    expect(sameTarget({ kind: "cron", expression: "0 8 * * *", enabled: true }, { kind: "cron", expression: "0 8 * * *", enabled: true, nextDueAt: 5 })).toBe(true);
  });

  it("compares parameter values by content, not order", () => {
    expect(sameTarget({ ...base, parameterValues: { a: 1, b: 2 } }, { ...base, parameterValues: { b: 2, a: 1 } })).toBe(true);
  });
});
