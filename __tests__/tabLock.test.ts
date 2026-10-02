import { describe, it, expect, afterEach } from "vitest";
import { installWebLocksShim, uninstallWebLocksShim } from "./helpers/webLocksShim";
import { acquireProjectLock, type ProjectLockHandle } from "../lib/tabLock";

function waitFor(handle: ProjectLockHandle, predicate: (s: string) => boolean, timeoutMs = 1000): Promise<void> {
  if (predicate(handle.getState())) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(new Error(`Timed out waiting for lock state; last state was "${handle.getState()}"`));
    }, timeoutMs);
    const unsub = handle.subscribe((state) => {
      if (predicate(state)) {
        clearTimeout(timer);
        unsub();
        resolve();
      }
    });
  });
}

describe("lib/tabLock.ts", () => {
  const handles: ProjectLockHandle[] = [];

  afterEach(() => {
    handles.forEach((h) => h.release());
    handles.length = 0;
    uninstallWebLocksShim();
  });

  function track(handle: ProjectLockHandle): ProjectLockHandle {
    handles.push(handle);
    return handle;
  }

  it("the first tab to acquire a project's lock becomes leader", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    expect(a.getState()).toBe("leader");
  });

  it("a second tab opening the same project is blocked", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");

    const b = track(acquireProjectLock("proj-1"));
    await waitFor(b, (s) => s === "blocked");
    expect(b.getState()).toBe("blocked");
    expect(a.getState()).toBe("leader"); // unaffected by the second tab merely opening
  });

  it("different project ids don't contend with each other", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    const b = track(acquireProjectLock("proj-2"));
    await waitFor(a, (s) => s === "leader");
    await waitFor(b, (s) => s === "leader");
    expect(a.getState()).toBe("leader");
    expect(b.getState()).toBe("leader");
  });

  it("requestTakeover() makes the blocked tab leader and demotes the old leader to blocked", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    const b = track(acquireProjectLock("proj-1"));
    await waitFor(b, (s) => s === "blocked");

    b.requestTakeover();
    await waitFor(b, (s) => s === "leader");
    await waitFor(a, (s) => s === "blocked");

    expect(b.getState()).toBe("leader");
    expect(a.getState()).toBe("blocked");
  });

  it("releasing the leader lets a queued takeover request through without a second click", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    const b = track(acquireProjectLock("proj-1"));
    await waitFor(b, (s) => s === "blocked");

    b.requestTakeover(); // queues behind a's hold
    a.release(); // a leaves the project entirely (not just a takeover) — should still unblock b
    await waitFor(b, (s) => s === "leader");
    expect(b.getState()).toBe("leader");
  });

  it("a blocked tab is promoted automatically when the holder releases, with no requestTakeover() call at all", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    const b = track(acquireProjectLock("proj-1"));
    await waitFor(b, (s) => s === "blocked");

    a.release(); // simulates the holder tab closing or switching to a different project
    await waitFor(b, (s) => s === "leader"); // no b.requestTakeover() anywhere in this test
    expect(b.getState()).toBe("leader");
  });

  it("supports leadership ping-ponging back and forth across repeated takeovers", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    const b = track(acquireProjectLock("proj-1"));
    await waitFor(b, (s) => s === "blocked");

    b.requestTakeover();
    await waitFor(b, (s) => s === "leader");
    await waitFor(a, (s) => s === "blocked");

    a.requestTakeover();
    await waitFor(a, (s) => s === "leader");
    await waitFor(b, (s) => s === "blocked");
  });

  it("release() while still queued (never granted) doesn't leave a dangling queue entry", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    const b = track(acquireProjectLock("proj-1"));
    await waitFor(b, (s) => s === "blocked");

    b.release(); // b gives up entirely while still queued behind a
    const c = track(acquireProjectLock("proj-1"));
    await waitFor(c, (s) => s === "blocked"); // a is still leader, unaffected by b's abandoned queue entry

    a.release();
    await waitFor(c, (s) => s === "leader"); // c's own queue entry still promotes it — b's abort didn't corrupt the queue
  });

  it("degrades to always-leader when the Web Locks API is unavailable", async () => {
    // Deliberately do NOT install the shim — simulates a browser without navigator.locks.
    const a = track(acquireProjectLock("proj-1"));
    const b = track(acquireProjectLock("proj-1"));
    expect(a.getState()).toBe("leader");
    expect(b.getState()).toBe("leader"); // both — matches the previously-unguarded behavior
  });

  it("release() is idempotent and unsubscribes listeners", async () => {
    installWebLocksShim();
    const a = track(acquireProjectLock("proj-1"));
    await waitFor(a, (s) => s === "leader");
    let calls = 0;
    a.subscribe(() => { calls++; });
    a.release();
    a.release(); // must not throw
    expect(calls).toBe(0); // released without transitioning through a visible intermediate state
  });
});
