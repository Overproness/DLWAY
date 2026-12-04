// @vitest-environment jsdom
// The shape check the Model Builder starts with its check before training holds TensorFlow.js. Cancelling it must hand
// TensorFlow.js back before a training run asks for it, or "Train anyway" is refused.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useShapeCheck, type ShapeCheck } from "../../components/studio/builder/useShapeCheck";
import type { TfjsBuildRunner } from "../../components/studio/builder/shapes/verify";
import type { ModelGraph } from "../../components/studio/builder/types";
import { acquireTfjsForPipeline, currentHolders, resetTfjsLeaseForTests, tryAcquireTfjs } from "../../lib/runtime/tfjsLease";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const graph = {
  nodes: [
    { id: "in", type: "input", config: { shape: "4" }, x: 0, y: 0 },
    { id: "d", type: "dense", config: { units: 1, activation: "sigmoid" }, x: 0, y: 100 },
    { id: "out", type: "output", config: {}, x: 0, y: 200 },
  ],
  connections: [
    { id: "a", fromNode: "in", fromPort: "output", toNode: "d", toPort: "input" },
    { id: "b", fromNode: "d", fromPort: "output", toNode: "out", toPort: "input" },
  ],
} as unknown as ModelGraph;

/** Holds the lease the way the real worker runner does, until it is cancelled. */
const stuck: TfjsBuildRunner = async (_code, _onOutput, signal) => {
  const lease = await acquireTfjsForPipeline({ label: "a shape check", signal });
  try {
    await new Promise<void>((_, reject) => signal!.addEventListener("abort", () => reject(new Error("Cancelled."))));
  } finally {
    lease.release();
  }
};

let hook: ShapeCheck;
let root: Root;

function Probe() {
  // eslint-disable-next-line react-hooks/globals -- a test harness has to hand the hook's return value out
  hook = useShapeCheck(graph, null, stuck);
  return null;
}

beforeEach(() => {
  resetTfjsLeaseForTests();
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root.unmount());
  resetTfjsLeaseForTests();
});

describe("useShapeCheck.cancel", () => {
  it("gives TensorFlow.js back so a run can start", async () => {
    await act(async () => hook.check());
    expect(currentHolders()).toEqual([{ user: "pipeline", label: "a shape check" }]);
    expect(tryAcquireTfjs("interactive", "train").ok).toBe(false);

    await act(async () => hook.cancel());

    expect(currentHolders()).toEqual([]);
    expect(tryAcquireTfjs("interactive", "train").ok).toBe(true);
    expect(hook.running).toBe(false);
    expect(hook.result).toBeNull();
  });

  it("does nothing when no check is under way", async () => {
    await act(async () => hook.cancel());
    expect(currentHolders()).toEqual([]);
  });
});
