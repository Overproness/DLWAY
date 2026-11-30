import { describe, expect, it } from "vitest";
import { hasGuardedJobs } from "@/components/studio/useJobLeaveGuard";

describe("leaving the tab while work is running", () => {
  it("asks while an import is running or waiting", () => {
    expect(hasGuardedJobs({ a: { kind: "import", state: "running" } })).toBe(true);
    expect(hasGuardedJobs({ a: { kind: "export", state: "queued" } })).toBe(true);
  });

  it("doesn't ask for finished work or for housekeeping", () => {
    expect(hasGuardedJobs({})).toBe(false);
    expect(hasGuardedJobs({ a: { kind: "import", state: "done" }, b: { kind: "import", state: "failed" } })).toBe(false);
    expect(hasGuardedJobs({ a: { kind: "gc", state: "running" }, b: { kind: "profile", state: "running" } })).toBe(false);
  });
});

describe("a held download", () => {
  it("does not ask before leaving: it is held again, with its parts", () => {
    expect(hasGuardedJobs({ a: { kind: "import", state: "queued", pause: "paused" } })).toBe(false);
    expect(hasGuardedJobs({ a: { kind: "import", state: "queued", pause: "paused" }, b: { kind: "import", state: "queued" } })).toBe(true);
  });
});
