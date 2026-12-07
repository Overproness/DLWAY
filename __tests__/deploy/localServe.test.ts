// The website cannot open a port: its seam for "Serve on This Computer" says no, and the desktop app's override (src/studio/desktop/overrides/lib/deploy/localServe.ts) says yes.

import { describe, expect, it } from "vitest";
import { canServeLocally, serveProjectFile, stopServing } from "@/lib/deploy/localServe";

describe("serving a model on this computer, on the website", () => {
  it("is not offered, and refuses with a sentence if asked", async () => {
    expect(canServeLocally()).toBe(false);
    await expect(serveProjectFile("dlway/runs/run_1/model.onnx")).rejects.toThrow("Only the desktop app can serve a model on this computer.");
    await expect(stopServing("any")).resolves.toBeUndefined();
  });
});
