// @vitest-environment jsdom
// A script in the Code editor's worker that asks the page for a page of a table (`dlway.pull`, as the Model Builder's whole-table training does, lib/ml/wholeTableRun.ts) is answered
// by the run's own `onPull`: the answer's arrays are moved to the worker, a failure reaches the script as an error, and a run with no handler is told so.

import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTFJS } from "../../hooks/use-tfjs";
import { resetTfjsLeaseForTests } from "../../lib/runtime/tfjsLease";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: { data: Record<string, unknown> }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  posted: { message: Record<string, unknown>; transfer?: Transferable[] }[] = [];
  constructor(public url: string) {
    FakeWorker.instances.push(this);
  }
  postMessage(message: Record<string, unknown>, transfer?: Transferable[]) {
    this.posted.push({ message, transfer });
  }
  terminate() {}
  emit(data: Record<string, unknown>) {
    this.onmessage?.({ data });
  }
}

let hook: ReturnType<typeof useTFJS>;
let root: Root | null = null;

function Probe() {
  // eslint-disable-next-line react-hooks/globals -- a test harness has to hand the hook's return value out
  hook = useTFJS();
  return null;
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

beforeEach(() => {
  resetTfjsLeaseForTests();
  FakeWorker.instances = [];
  vi.stubGlobal("Worker", FakeWorker);
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  resetTfjsLeaseForTests();
});

const answers = (worker: FakeWorker) => worker.posted.filter((entry) => entry.message.type === "pull-result");

describe("dlway.pull in the Code editor's worker", () => {
  it("answers a page request from the run's handler, moving the arrays", async () => {
    const worker = FakeWorker.instances[0];
    const page = { rows: 2, features: new Float32Array([1, 2, 3, 4]) };
    const onPull = vi.fn(async () => ({ value: page, transfer: [page.features.buffer] }));
    let id = "";
    act(() => void (id = hook.runCode("code", { onOutput: vi.fn(), onError: vi.fn(), onDone: vi.fn(), onPull })));
    worker.emit({ type: "pull", id, requestId: 7, request: { kind: "page", split: "train", offset: 0, limit: 2 } });
    await settle();
    expect(onPull).toHaveBeenCalledWith({ kind: "page", split: "train", offset: 0, limit: 2 });
    const [reply] = answers(worker);
    expect(reply.message).toMatchObject({ type: "pull-result", requestId: 7, value: page });
    expect(reply.transfer).toEqual([page.features.buffer]);
  });

  it("tells the script when the handler fails, or when the run has none", async () => {
    const worker = FakeWorker.instances[0];
    let failing = "";
    act(() => void (failing = hook.runCode("code", { onOutput: vi.fn(), onError: vi.fn(), onDone: vi.fn(), onPull: async () => Promise.reject(new Error("the table is gone")) })));
    worker.emit({ type: "pull", id: failing, requestId: 1, request: {} });
    await settle();
    expect(answers(worker)[0].message).toMatchObject({ requestId: 1, error: "the table is gone" });

    act(() => worker.emit({ type: "done", id: failing }));
    let bare = "";
    act(() => void (bare = hook.runCode("code", { onOutput: vi.fn(), onError: vi.fn(), onDone: vi.fn() })));
    worker.emit({ type: "pull", id: bare, requestId: 2, request: {} });
    await settle();
    expect(answers(worker)[1].message).toMatchObject({ requestId: 2, error: "This run has nothing to answer a pull." });
  });
});
