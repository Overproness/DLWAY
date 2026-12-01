// Handing a lab's steps to PrepFlow: they land on the canvas as a chain from the dataset's Source, and run to the same result the lab showed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { addStepsToFlow } from "../../lib/ml/preprocessing/addStepsToFlow";
import { usePrepFlowStore } from "../../lib/ml/preprocessing/prepFlowStore";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { NodeResult } from "../../lib/ml/preprocessing/graph/types";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { getTransformsForSurface } from "../../lib/ml/preprocessing/surfaces";
import { labPrepFlowSteps, type LabConfig } from "../../lib/signal/labCode";
import { pictureColumnOf, prepFlowStepFor } from "../../lib/vision/prepflowMap";
import type { VisionStep } from "../../lib/vision/pipeline";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const FS = 200;
const N = 800;
function recording(): DataFrame {
  const session: string[] = [];
  const t: number[] = [];
  const ch: number[] = [];
  for (let i = 0; i < N; i++) {
    session.push("s1");
    t.push(i / FS);
    // A 5 Hz signal worth keeping and 50 Hz mains hum to remove.
    ch.push(Math.sin(2 * Math.PI * 5 * (i / FS)) + 0.8 * Math.sin(2 * Math.PI * 50 * (i / FS)));
  }
  return {
    rowCount: N,
    columns: [
      { name: "session", type: "string", values: session },
      { name: "t", type: "float64", values: t },
      { name: "ch1", type: "float64", values: ch },
    ],
  } as unknown as DataFrame;
}

const config: LabConfig = {
  session: "s1",
  channel: "ch1",
  sampleRateHz: FS,
  notch: { frequencyHz: 50, quality: 30 },
  filter: { kind: "lowpass", order: 4, cutoffHz: 20, lowCutoffHz: 5, highCutoffHz: 40, zeroPhase: true },
  smooth: null,
  spectrum: { method: "amplitude", segmentSamples: 256 },
};

beforeEach(() => {
  usePrepFlowStore.setState({ graph: null, attachedDatasetIds: [], nodeResults: {}, selectedNodeId: null, graphPast: [], graphFuture: [] });
});

describe("addStepsToFlow", () => {
  it("attaches the dataset and chains the steps from its Source, each configured", () => {
    const steps = labPrepFlowSteps(config);
    const added = addStepsToFlow({ datasetId: "d1", datasetName: "Rig run", steps });
    expect(added.refused).toEqual([]);
    expect(added.nodeIds).toHaveLength(steps.length);
    expect(added.sourceNodeId).toBe("source-d1");

    const { graph, attachedDatasetIds } = usePrepFlowStore.getState();
    expect(attachedDatasetIds).toEqual(["d1"]);
    expect(graph!.nodes.map((n) => n.id)).toEqual(["source-d1", ...added.nodeIds]);
    // source -> step 1 -> step 2 ... in the order given.
    expect(graph!.edges.map((e) => [e.source, e.target])).toEqual(added.nodeIds.map((id, i) => [i === 0 ? "source-d1" : added.nodeIds[i - 1], id]));
    for (const [i, id] of added.nodeIds.entries()) {
      const node = graph!.nodes.find((n) => n.id === id)!;
      expect(node.data.kind === "step" && node.data.transformId).toBe(steps[i].transformId);
      expect(node.data.kind === "step" && node.data.params).toEqual(steps[i].params);
      expect(node.data.kind === "step" && node.data.status).toBe("configured");
    }
  });

  it("adds a second set as a new branch and leaves what was there alone", () => {
    const first = addStepsToFlow({ datasetId: "d1", datasetName: "Rig run", steps: labPrepFlowSteps(config) });
    const second = addStepsToFlow({ datasetId: "d1", datasetName: "Rig run", steps: labPrepFlowSteps({ ...config, notch: null }) });
    const { graph, attachedDatasetIds } = usePrepFlowStore.getState();
    expect(attachedDatasetIds).toEqual(["d1"]);
    expect(graph!.nodes.filter((n) => n.data.kind === "source")).toHaveLength(1);
    expect(graph!.nodes).toHaveLength(1 + first.nodeIds.length + second.nodeIds.length);
    // The second chain starts at the same Source.
    expect(graph!.edges.filter((e) => e.source === "source-d1")).toHaveLength(2);
  });

  it("starts a loose chain when there is no dataset, and refuses a step that does not exist", () => {
    const added = addStepsToFlow({ steps: [{ transformId: "signal-notch", params: {} }, { transformId: "no-such-step", params: {} }, { transformId: "signal-smooth", params: {} }] });
    expect(added.sourceNodeId).toBeNull();
    expect(added.nodeIds).toHaveLength(2);
    expect(added.refused).toHaveLength(1);
    const { graph } = usePrepFlowStore.getState();
    expect(graph!.edges.map((e) => [e.source, e.target])).toEqual([[added.nodeIds[0], added.nodeIds[1]]]);
  });

  it("gives the result the lab showed: the hum is gone, the signal is kept", async () => {
    const added = addStepsToFlow({ datasetId: "d1", datasetName: "Rig run", steps: labPrepFlowSteps(config) });
    const { graph } = usePrepFlowStore.getState();
    const onNodeResult = vi.fn();
    const df = recording();
    await runGraph(graph!.nodes, graph!.edges, { "source-d1": { status: "ok", df, log: [] } as NodeResult }, { onNodeResult, onNodeStatus: vi.fn() }, []);
    const last = onNodeResult.mock.calls.find((c) => c[0] === added.nodeIds[added.nodeIds.length - 1])?.[1] as Extract<NodeResult, { status: "ok" }> | undefined;
    expect(last?.status).toBe("ok");
    const freq = last!.df.columns.find((c) => c.name === "frequency_hz")!.values as number[];
    const amp = last!.df.columns.find((c) => c.name === "amplitude")!.values as number[];
    const near = (hz: number) => {
      let best = 0;
      for (let i = 0; i < freq.length; i++) if (Math.abs(freq[i] - hz) < Math.abs(freq[best] - hz)) best = i;
      return amp[best];
    };
    expect(near(5)).toBeGreaterThan(0.8);
    expect(near(50)).toBeLessThan(0.05);
  });

  it("only ever names steps that exist, for both labs", () => {
    for (const step of labPrepFlowSteps(config)) expect(getTransform(step.transformId), step.transformId).toBeDefined();
    const stack: VisionStep[] = [
      { op: "grayscale" },
      { op: "gaussian_blur", size: 5, sigma: 0 },
      { op: "canny", low: 50, high: 150, l2: false, auto: false },
      { op: "threshold", mode: "otsu", value: 128 },
    ] as VisionStep[];
    for (const step of stack) expect(getTransform(prepFlowStepFor(step).transformId), step.op).toBeDefined();
  });
});

describe("the picture column", () => {
  it("is the column named for pictures, else a folder's media reference column, else none", () => {
    expect(pictureColumnOf(["id", "Image", "label"])).toBe("Image");
    expect(pictureColumnOf(["sample_id", "media_ref", "file_name", "label"])).toBe("media_ref");
    expect(pictureColumnOf(["image", "media_ref"])).toBe("image");
    expect(pictureColumnOf(["x", "y"])).toBeNull();
    expect(pictureColumnOf([])).toBeNull();
  });
});

describe("what the Copilot is told about", () => {
  it("lists every signal and image step among PrepFlow's operations, so it can add them to a flow", () => {
    const ids = new Set(getTransformsForSurface("prepflow").map((t) => t.id));
    for (const id of ["signal-notch", "signal-filter", "signal-smooth", "signal-spectrum", "signal-window-features", "image-edges", "image-blur", "image-threshold", "image-contrast", "image-morphology", "image-color-mask", "image-measure"]) expect(ids.has(id), id).toBe(true);
    // And they are not offered in the Data Hub's table-shaping window.
    const hub = new Set(getTransformsForSurface("dataHub").map((t) => t.id));
    expect(hub.has("signal-filter")).toBe(false);
  });
});
