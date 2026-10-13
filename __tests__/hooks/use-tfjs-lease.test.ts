// @vitest-environment jsdom
// The Code editor / Fine-Tune hook (hooks/use-tfjs.tsx) takes the shared TF.js lease around each run, so it
// never trains alongside a pipeline step — and always hands the lease back, however the run ends.

import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTFJS } from "../../hooks/use-tfjs";
import { currentHolders, resetTfjsLeaseForTests, tryAcquireTfjs } from "../../lib/runtime/tfjsLease";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: { data: Record<string, unknown> }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  posted: Record<string, unknown>[] = [];
  terminated = false;
  constructor(public url: string) {
    FakeWorker.instances.push(this);
  }
  postMessage(message: Record<string, unknown>) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: Record<string, unknown>) {
    this.onmessage?.({ data });
  }
}

type Hook = ReturnType<typeof useTFJS>;
let hook: Hook;
let root: Root | null = null;
let container: HTMLElement;

function Probe() {
  // eslint-disable-next-line react-hooks/globals -- a test harness has to hand the hook's return value out
  hook = useTFJS();
  return null;
}

function mount() {
  container = document.createElement("div");
  root = createRoot(container);
  act(() => root!.render(createElement(Probe)));
}

function unmount() {
  act(() => root?.unmount());
  root = null;
}

function callbacks() {
  return { onOutput: vi.fn(), onError: vi.fn(), onDone: vi.fn() };
}

beforeEach(() => {
  resetTfjsLeaseForTests();
  FakeWorker.instances = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  if (root) unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetTfjsLeaseForTests();
});

describe("running code in the Code editor / Fine-Tune while pipelines use TensorFlow.js", () => {
  it("takes the lease for a run and gives it back when the run is done", () => {
    mount();
    const cb = callbacks();
    const id = hook.runCode("1+1", cb);
    expect(id).toBe("1");
    expect(FakeWorker.instances[0].posted.some((m) => m.type === "run")).toBe(true);
    expect(currentHolders()).toHaveLength(1);
    expect(currentHolders()[0].user).toBe("interactive");

    act(() => FakeWorker.instances[0].emit({ type: "done", id }));
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(currentHolders()).toEqual([]);
  });

  it("refuses to start while a pipeline step is using TensorFlow.js, and says so", () => {
    const pipeline = tryAcquireTfjs("pipeline", "Train model");
    if (!pipeline.ok) throw new Error("expected a lease");
    mount();
    const cb = callbacks();
    const id = hook.runCode("1+1", cb);

    expect(id).toBe("");
    expect(FakeWorker.instances[0].posted.filter((m) => m.type === "run")).toEqual([]); // nothing was sent to the worker
    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onError.mock.calls[0][0]).toContain("A pipeline (Train model) is using TensorFlow.js right now");
    expect(cb.onDone).toHaveBeenCalledTimes(1); // the run ends, so the editor is not left "running"
    expect(currentHolders()).toEqual([{ user: "pipeline", label: "Train model" }]); // the pipeline's lease is untouched

    pipeline.release();
    const again = callbacks();
    expect(hook.runCode("1+1", again)).not.toBe("");
    expect(again.onError).not.toHaveBeenCalled();
  });

  it("lets a pipeline step wait for it, and be served, while a run is in flight", async () => {
    const { acquireTfjsForPipeline } = await import("../../lib/runtime/tfjsLease");
    mount();
    const cb = callbacks();
    const id = hook.runCode("1+1", cb);
    let served = false;
    const waiting = acquireTfjsForPipeline({ label: "step" }).then((lease) => {
      served = true;
      return lease;
    });
    await Promise.resolve();
    expect(served).toBe(false);

    act(() => FakeWorker.instances[0].emit({ type: "done", id }));
    (await waiting).release();
    expect(served).toBe(true);
  });

  it("gives the lease back when the run is stopped", () => {
    mount();
    const cb = callbacks();
    hook.runCode("while(true){}", cb);
    expect(currentHolders()).toHaveLength(1);

    act(() => hook.stop());
    expect(cb.onError).toHaveBeenCalledWith("Stopped by user.");
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(currentHolders()).toEqual([]);
    expect(FakeWorker.instances).toHaveLength(2); // a fresh worker replaced the killed one
    expect(FakeWorker.instances[0].terminated).toBe(true);
  });

  it("gives the lease back when the worker crashes", () => {
    mount();
    hook.runCode("1+1", callbacks());
    expect(currentHolders()).toHaveLength(1);
    act(() => FakeWorker.instances[0].onerror?.(new Error("boom")));
    expect(currentHolders()).toEqual([]);
  });

  it("gives the lease back when the page using it goes away", () => {
    mount();
    hook.runCode("1+1", callbacks());
    expect(currentHolders()).toHaveLength(1);
    unmount();
    expect(currentHolders()).toEqual([]);
    expect(FakeWorker.instances[0].terminated).toBe(true);
  });

  it("two runs in the editor and Fine-Tune share it, and each releases only its own", () => {
    mount();
    const a = callbacks();
    const b = callbacks();
    const idA = hook.runCode("a", a);
    const idB = hook.runCode("b", b);
    expect(currentHolders()).toHaveLength(2);
    act(() => FakeWorker.instances[0].emit({ type: "done", id: idA }));
    expect(currentHolders()).toHaveLength(1);
    act(() => FakeWorker.instances[0].emit({ type: "done", id: idB }));
    expect(currentHolders()).toEqual([]);
  });
});
