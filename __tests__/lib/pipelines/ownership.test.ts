// lib/tabLock.ts's real Web Locks primitive is confirmed broken in this environment (a
// navigator.locks getter-only conflict pre-existing and unrelated to this work — see
// __tests__/tabLock.test.ts), so lib/project-store.ts's lock-state exports are mocked directly
// here rather than exercising the real lock. ownership.ts's own logic — token minting/caching/
// invalidation — is what's under test, not tabLock.ts itself.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetStudioDbHandle } from "../../../lib/idb/schema";

let activeProjectId: string | null = "proj-1";
let lockState: "acquiring" | "leader" | "blocked" = "leader";
const lockListeners = new Set<(state: string) => void>();

vi.mock("@/lib/project-store", () => ({
  getActiveProjectId: () => activeProjectId,
  getProjectLockState: () => lockState,
  subscribeProjectLock: (cb: (state: string) => void) => {
    lockListeners.add(cb);
    return () => lockListeners.delete(cb);
  },
}));

function fireLockChange(state: typeof lockState) {
  lockState = state;
  lockListeners.forEach((cb) => cb(state));
}

describe("lib/pipelines/runtime/ownership.ts", () => {
  beforeEach(async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
    activeProjectId = "proj-1";
    lockState = "leader";
    lockListeners.clear();
    const { resetRunOwnershipForTests } = await import("../../../lib/pipelines/runtime/ownership");
    resetRunOwnershipForTests();
  });

  it("mints a fencing token starting at 1 for a fresh project, and caches it across calls", async () => {
    const { getRunOwnerToken } = await import("../../../lib/pipelines/runtime/ownership");
    const first = await getRunOwnerToken("proj-1");
    expect(first).toEqual({ ok: true, token: 1 });
    const second = await getRunOwnerToken("proj-1");
    expect(second).toEqual({ ok: true, token: 1 }); // same leadership term — cached, not re-minted
  });

  it("mints a new, higher token after a leadership loss and regain", async () => {
    const { getRunOwnerToken, subscribeLeadershipLoss } = await import("../../../lib/pipelines/runtime/ownership");
    const first = await getRunOwnerToken("proj-1");
    expect(first).toEqual({ ok: true, token: 1 });

    let lostCount = 0;
    subscribeLeadershipLoss("proj-1", () => {
      lostCount++;
    });
    fireLockChange("blocked");
    expect(lostCount).toBe(1);

    fireLockChange("leader"); // regained, e.g. after a successful takeover
    const second = await getRunOwnerToken("proj-1");
    expect(second).toEqual({ ok: true, token: 2 });
  });

  it("fails when this tab does not hold project leadership", async () => {
    lockState = "blocked";
    const { getRunOwnerToken } = await import("../../../lib/pipelines/runtime/ownership");
    const result = await getRunOwnerToken("proj-1");
    expect(result).toEqual({ ok: false, reason: "not-leader" });
  });

  it("fails when projectId is not this tab's active project", async () => {
    activeProjectId = "some-other-project";
    const { getRunOwnerToken } = await import("../../../lib/pipelines/runtime/ownership");
    const result = await getRunOwnerToken("proj-1");
    expect(result).toEqual({ ok: false, reason: "project-not-active" });
  });
});
