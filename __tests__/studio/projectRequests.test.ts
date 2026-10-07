// A project asked for from the Projects view waits for the Code editor to take it, whether or not
// the editor was mounted when it was asked for.

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

async function fresh() {
  vi.resetModules();
  return import("../../lib/studio/projectRequests");
}

describe("projectRequests.ts", () => {
  beforeEach(() => vi.useRealTimers());

  it("keeps a request made with nobody listening, and hands it over once", async () => {
    const requests = await fresh();
    requests.requestProject({ kind: "new", template: "empty", projectName: "mine" });
    const taken = requests.takeProjectRequest();
    expect(taken?.request).toEqual({ kind: "new", template: "empty", projectName: "mine" });
    expect(requests.takeProjectRequest()).toBeNull();
    taken?.done();
  });

  it("tells a mounted editor straight away", async () => {
    const requests = await fresh();
    const heard = vi.fn();
    window.addEventListener(requests.PROJECT_REQUEST_EVENT, heard);
    requests.requestProject({ kind: "open", projectId: "p1" });
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(requests.PROJECT_REQUEST_EVENT, heard);
  });

  it("the latest request is the one carried out", async () => {
    const requests = await fresh();
    requests.requestProject({ kind: "open", projectId: "p1" });
    requests.requestProject({ kind: "open", projectId: "p2" });
    expect(requests.takeProjectRequest()?.request).toEqual({ kind: "open", projectId: "p2" });
  });

  it("drops a request nobody takes, so nothing waits on it for ever", async () => {
    vi.useFakeTimers();
    const requests = await fresh();
    requests.requestProject({ kind: "open", projectId: "p1" });
    vi.advanceTimersByTime(31_000);
    expect(requests.takeProjectRequest()).toBeNull();
  });
});
