// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useNodePreview,
  useInputProfiles,
} from "../../components/studio/PrepFlowPanel/canvas/useNodeInspection";
import {
  dfFromRecords,
  type DataFrame,
} from "../../lib/ml/preprocessing/types";
import {
  inspectInput,
  type InspectionResponse,
} from "../../lib/ml/preprocessing/nodeInspection";

class MockWorker {
  static instances: MockWorker[] = [];
  onmessage: ((event: { data: InspectionResponse }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    MockWorker.instances.push(this);
  }
  emit(data: InspectionResponse) {
    this.onmessage?.({ data });
  }
}
let root: Root, container: HTMLDivElement;
let preview: ReturnType<typeof useNodePreview>;
function Preview({
  revision,
  inputs,
}: {
  revision: string;
  inputs: DataFrame[];
}) {
  const state = useNodePreview(revision, inputs);
  useLayoutEffect(() => {
    preview = state;
  }, [state]);
  return createElement("div", null, state.result ? "result" : "empty");
}
describe("isolated preview jobs", () => {
  beforeEach(() => {
    MockWorker.instances = [];
    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  it("only runs on request, and moves only buffers it made itself (the page's data stays whole)", () => {
    const inputs = [dfFromRecords([{ x: 1 }, { x: null }])];
    act(() => root.render(createElement(Preview, { revision: "a", inputs })));
    expect(MockWorker.instances).toHaveLength(0);
    act(() =>
      preview.run({
        type: "preview",
        inputs,
        transformId: "impute-statistic",
        params: { columnStrategies: { x: "median" } },
      }),
    );
    expect(MockWorker.instances).toHaveLength(1);
    const [message, transfer] = MockWorker.instances[0].postMessage.mock.calls[0] as [{ inputs: unknown[] }, Transferable[]];
    // the inputs are sent packed (lib/ml/preprocessing/packFrame.ts), with typed arrays made for the purpose
    expect(message.inputs[0]).toMatchObject({ packed: true });
    expect(transfer.every((t) => t instanceof ArrayBuffer)).toBe(true);
    expect(inputs[0].columns[0].values).toEqual([1, null]);
  });
  it("cancels a job and ignores a result arriving after cancellation", () => {
    const inputs = [dfFromRecords([{ x: 1 }])];
    act(() => root.render(createElement(Preview, { revision: "a", inputs })));
    act(() =>
      preview.run({
        type: "preview",
        inputs,
        transformId: "count-rows",
        params: {},
      }),
    );
    const worker = MockWorker.instances[0];
    act(() => preview.cancel());
    act(() =>
      worker.emit({ type: "preview", result: { df: inputs[0], log: [] } }),
    );
    expect(worker.terminate).toHaveBeenCalled();
    expect(preview.result).toBeUndefined();
  });
  it("keeps the last result marked stale when the draft or equally sized input changes", () => {
    const inputs = [dfFromRecords([{ x: 1 }])];
    act(() => root.render(createElement(Preview, { revision: "a", inputs })));
    act(() =>
      preview.run({
        type: "preview",
        inputs,
        transformId: "count-rows",
        params: {},
      }),
    );
    act(() =>
      MockWorker.instances[0].emit({
        type: "preview",
        result: { df: inputs[0], log: [] },
      }),
    );
    expect(preview.stale).toBe(false);
    act(() => root.render(createElement(Preview, { revision: "b", inputs })));
    expect(preview.stale).toBe(true);
    const newInputs = [dfFromRecords([{ x: 999 }])];
    act(() =>
      root.render(createElement(Preview, { revision: "a", inputs: newInputs })),
    );
    expect(preview.stale).toBe(true);
  });
  it("terminates a pending job when the editor unmounts", () => {
    const inputs = [dfFromRecords([{ x: 1 }])];
    act(() => root.render(createElement(Preview, { revision: "a", inputs })));
    act(() =>
      preview.run({
        type: "preview",
        inputs,
        transformId: "count-rows",
        params: {},
      }),
    );
    const worker = MockWorker.instances[0];
    act(() => root.render(createElement("div")));
    expect(worker.terminate).toHaveBeenCalled();
  });
  it("caches exact profiles by input identity and recalculates changed values", () => {
    let profiles: ReturnType<typeof useInputProfiles>;
    function Profile({ inputs }: { inputs: DataFrame[] }) {
      const state = useInputProfiles(inputs);
      useLayoutEffect(() => {
        profiles = state;
      }, [state]);
      return createElement("div");
    }
    const input = dfFromRecords([{ x: 1 }, { x: 3 }]),
      inputs = [input];
    act(() => root.render(createElement(Profile, { inputs })));
    act(() =>
      MockWorker.instances[0].emit({
        type: "profiles",
        profiles: [inspectInput(input)],
      }),
    );
    expect(profiles!.profiles[0].fills.x.mean).toBe(2);
    act(() => root.render(createElement("div")));
    act(() => root.render(createElement(Profile, { inputs })));
    expect(MockWorker.instances).toHaveLength(1);
    const changed = dfFromRecords([{ x: 100 }, { x: 300 }]);
    act(() => root.render(createElement(Profile, { inputs: [changed] })));
    expect(MockWorker.instances).toHaveLength(2);
    expect(profiles!.profiles).toEqual([]);
    act(() =>
      MockWorker.instances[1].emit({
        type: "profiles",
        profiles: [inspectInput(changed)],
      }),
    );
    expect(profiles!.profiles[0].fills.x.mean).toBe(200);
  });
});
