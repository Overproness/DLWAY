// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftInputs } from "../../components/studio/PrepFlowPanel/canvas/useDraftInputs";
import { usePrepFlowStore } from "../../lib/ml/preprocessing/prepFlowStore";
import { readPrepFlowSource } from "../../hooks/use-attached-datasets-bridge";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";
import type { NodeResult } from "../../lib/ml/preprocessing/graph/types";
import type { DataSource } from "../../lib/dataHub/types";

vi.mock("../../hooks/use-attached-datasets-bridge", () => ({
  readPrepFlowSource: vi.fn(),
}));
const data = (id: string) =>
  ({
    id,
    name: id,
    addedAt: 0,
    access: "inline",
    headers: ["x"],
    rows: [[1]],
    records: [{ x: 1 }],
  }) as DataSource;
const result = (x: number) => ({
  status: "ok" as const,
  df: dfFromRecords([{ x }]),
  log: [],
});
let root: Root, container: HTMLElement, shown: (NodeResult | undefined)[];
function Harness({ ids }: { ids: string[] }) {
  const results = useDraftInputs(ids);
  useLayoutEffect(() => {
    shown = results;
  }, [results]);
  return null;
}
describe("settings input data", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(readPrepFlowSource).mockReset();
    usePrepFlowStore.setState({
      graph: null,
      nodeResults: {},
      attachedDatasetIds: [],
      availableDatasets: [data("a"), data("b")],
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  it("reads an unattached dataset without adding a source or connection", async () => {
    const loaded = result(42);
    vi.mocked(readPrepFlowSource).mockResolvedValue(loaded);
    await act(async () =>
      root.render(createElement(Harness, { ids: ["source-a"] })),
    );
    expect(shown).toEqual([loaded]);
    expect(usePrepFlowStore.getState().graph).toBeNull();
    expect(usePrepFlowStore.getState().attachedDatasetIds).toEqual([]);
    expect(usePrepFlowStore.getState().nodeResults).toEqual({});
  });
  it("ignores an older read when a different input is chosen", async () => {
    let finishA!: (value: ReturnType<typeof result>) => void,
      finishB!: (value: ReturnType<typeof result>) => void;
    vi.mocked(readPrepFlowSource).mockImplementation(
      (source) =>
        new Promise((resolve) => {
          if (source.id === "a") finishA = resolve;
          else finishB = resolve;
        }),
    );
    act(() => root.render(createElement(Harness, { ids: ["source-a"] })));
    act(() => root.render(createElement(Harness, { ids: ["source-b"] })));
    await act(async () => finishA(result(1)));
    expect(shown).toEqual([undefined]);
    const b = result(99);
    await act(async () => finishB(b));
    expect(shown).toEqual([b]);
  });
  it("uses cached workflow data immediately and preserves its result identity across unrelated edits", () => {
    const loaded = result(7);
    usePrepFlowStore.setState({ nodeResults: { "source-a": loaded } });
    act(() => root.render(createElement(Harness, { ids: ["source-a"] })));
    const before = shown;
    act(() => usePrepFlowStore.getState().setSelectedNode("another-node"));
    expect(shown).toBe(before);
    expect(readPrepFlowSource).not.toHaveBeenCalled();
    const updated = result(8);
    act(() =>
      usePrepFlowStore.setState({ nodeResults: { "source-a": updated } }),
    );
    expect(shown).toEqual([updated]);
  });
});
