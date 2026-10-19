// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePreprocessingWorker } from "../../hooks/use-preprocessing-worker";
import {
  dfFromRecords,
  serializeDataFrame,
} from "../../lib/ml/preprocessing/types";
import type { WorkerResponse } from "../../lib/ml/preprocessing/workerProtocol";

class MockWorker {
  static all: MockWorker[] = [];
  onmessage?: (event: { data: WorkerResponse }) => void;
  onerror?: (event: { message: string }) => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    MockWorker.all.push(this);
  }
  emit(data: WorkerResponse) {
    this.onmessage?.({ data });
  }
}
let root: Root,
  container: HTMLElement,
  worker: ReturnType<typeof usePreprocessingWorker>;
function Harness({ lazy = true }: { lazy?: boolean }) {
  const state = usePreprocessingWorker({ lazy });
  useLayoutEffect(() => {
    worker = state;
  }, [state]);
  return null;
}
describe("processing engine lifecycle", () => {
  beforeEach(() => {
    MockWorker.all = [];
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
  it("opens a lazy workspace without starting the heavy processing engine", () => {
    act(() => root.render(createElement(Harness)));
    expect(MockWorker.all).toHaveLength(0);
  });
  it("waits for readiness and executes the first requested operation without falling back to the main thread", async () => {
    act(() => root.render(createElement(Harness)));
    const input = dfFromRecords([{ x: 1 }, { x: 2 }]);
    const pending = worker.runTransformStep("smote", input, {});
    expect(MockWorker.all).toHaveLength(1);
    const engine = MockWorker.all[0];
    expect(engine.postMessage).not.toHaveBeenCalled();
    await act(async () => {
      engine.emit({ type: "ready" });
      await Promise.resolve();
    });
    expect(engine.postMessage).toHaveBeenCalledOnce();
    const message = engine.postMessage.mock.calls[0][0];
    const data = {
      dataFrame: serializeDataFrame(input),
      diagnostics: ["done"],
    };
    await act(async () => {
      engine.emit({ type: "transform-step-result", id: message.id, data });
      await pending;
    });
    expect(await pending).toEqual(data);
    expect(input.columns[0].values).toEqual([1, 2]);
  });
  it("reports startup failure and allows another request to start a new engine", async () => {
    act(() => root.render(createElement(Harness)));
    const input = dfFromRecords([{ x: 1 }]);
    const pending = worker.runTransformStep("smote", input, {});
    const rejected = expect(pending).rejects.toThrow(
      "Worker error: unavailable",
    );
    act(() => MockWorker.all[0].onerror?.({ message: "unavailable" }));
    await rejected;
    const retry = worker.runTransformStep("smote", input, {});
    expect(MockWorker.all).toHaveLength(2);
    const closing = expect(retry).rejects.toThrow("closed");
    act(() => root.render(createElement("div")));
    await closing;
  });
  it("preserves eager startup for existing consumers", () => {
    act(() => root.render(createElement(Harness, { lazy: false })));
    expect(MockWorker.all).toHaveLength(1);
  });
});
