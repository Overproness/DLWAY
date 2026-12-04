// A PrepFlow card is never put on top of another one, and a required choice is not described as something that fills itself in.
import { beforeEach, describe, expect, it } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { usePrepFlowStore } from "../../lib/ml/preprocessing/prepFlowStore";
import { overlapsNode, spotAfter } from "../../lib/ml/preprocessing/graph/graphUtils";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { fieldGuide, NODE_DEFINITIONS } from "../../lib/ml/preprocessing/nodePresentation";
import type { DataSource } from "../../lib/dataHub/types";

const dataset = {
  id: "d",
  name: "Table",
  addedAt: 0,
  access: "inline",
  headers: ["x"],
  rows: [[1]],
  records: [{ x: 1 }],
} as DataSource;

const nodeById = (id: string) => usePrepFlowStore.getState().graph!.nodes.find((n) => n.id === id)!;
const sitsAlone = (id: string) =>
  !overlapsNode(usePrepFlowStore.getState().graph!.nodes.filter((n) => n.id !== id), nodeById(id).position);

describe("where PrepFlow puts a step", () => {
  beforeEach(() => {
    usePrepFlowStore.setState({ graph: null, graphPast: [], graphFuture: [], attachedDatasetIds: [], nodeResults: {}, availableDatasets: [dataset], focusRequest: null });
  });

  it("puts a second step after the same node below the first, not on it", () => {
    const store = usePrepFlowStore.getState();
    const first = store.insertStep("count-rows")!;
    const a = store.insertStep("count-rows", first)!;
    const b = store.insertStep("count-rows", first)!;
    expect(nodeById(b).position).not.toEqual(nodeById(a).position);
    expect(sitsAlone(b)).toBe(true);
  });

  it("moves a step to the right of a new input it would otherwise sit on or behind", () => {
    const store = usePrepFlowStore.getState();
    const first = store.insertStep("count-rows")!;
    const a = store.insertStep("count-rows", first)!;
    const b = store.insertStep("count-rows", first)!;
    expect(store.configureNode(b, { outputColumn: "count" }, { nodeIds: [a] })).toBe(true);
    expect(nodeById(b).position.x).toBeGreaterThan(nodeById(a).position.x + 242);
    expect(sitsAlone(b)).toBe(true);
  });

  it("leaves a step where it is when its input does not change", () => {
    const store = usePrepFlowStore.getState();
    const first = store.insertStep("count-rows")!;
    const a = store.insertStep("count-rows", first)!;
    const before = nodeById(a).position;
    expect(store.configureNode(a, { outputColumn: "count" }, { nodeIds: [first] })).toBe(true);
    expect(nodeById(a).position).toEqual(before);
  });

  it("puts a dataset added after the steps, such as a saved result, clear of them", () => {
    const store = usePrepFlowStore.getState();
    store.attachDataset("d", "Table");
    const first = store.insertStep("count-rows", "source-d")!;
    store.insertStep("count-rows", first);
    store.attachDataset("saved", "Saved result");
    expect(sitsAlone("source-saved")).toBe(true);
  });

  it("spotAfter steps down past every card in the way", () => {
    const at = (x: number, y: number) => ({ id: `${x}-${y}`, type: "step", position: { x, y }, data: { kind: "step" as const, transformId: "count-rows", params: {}, enabled: true, status: "not_configured" as const } });
    expect(spotAfter([at(290, 0), at(290, 190)], { x: 0, y: 0 })).toEqual({ x: 290, y: 380 });
  });
});

describe("the help under a setting with a default", () => {
  const transform = requireTransform("one-hot-encode");
  const node = NODE_DEFINITIONS[transform.id];

  it("does not say a required choice fills itself in", () => {
    const help = fieldGuide("handleUnknown", transform.paramsSchema.properties.handleUnknown, node).help;
    expect(help).toContain("Usual choice: all-zeros.");
    expect(help).not.toContain("When left unchanged");
  });

  it("still says what an optional setting does when left alone", () => {
    expect(fieldGuide("dropFirst", transform.paramsSchema.properties.dropFirst, node).help).toContain("When left unchanged: false.");
  });
});
