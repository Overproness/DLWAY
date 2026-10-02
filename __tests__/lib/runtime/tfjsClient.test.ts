import { describe, it, expect } from "vitest";
import { TfjsClient, type TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";

type Reply = Record<string, unknown>;

/** An in-memory stand-in for /tfjs-worker.js: `onRun` decides what a "run" message is answered with. */
function fakeWorker(onRun: (message: Record<string, unknown>) => Reply[], opts: { ready?: boolean } = {}): TfjsWorkerLike & { posted: Record<string, unknown>[]; terminated: boolean } {
  const worker = {
    posted: [] as Record<string, unknown>[],
    terminated: false,
    onmessage: null as TfjsWorkerLike["onmessage"],
    onerror: null as TfjsWorkerLike["onerror"],
    postMessage(message: unknown) {
      const m = message as Record<string, unknown>;
      worker.posted.push(m);
      queueMicrotask(() => {
        for (const reply of onRun(m)) worker.onmessage?.({ data: { id: m.id, ...reply } });
      });
    },
    terminate() {
      worker.terminated = true;
    },
  };
  if (opts.ready !== false) queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
  return worker;
}

describe("lib/runtime/tfjsClient.ts", () => {
  it("waitUntilReady resolves once the worker reports ready", async () => {
    const client = new TfjsClient({ workerFactory: () => fakeWorker(() => []) });
    client.spawn();
    await client.waitUntilReady();
    expect(client.status).toBe("ready");
    client.terminate();
  });

  it("waitUntilReady rejects when the worker fails to initialize", async () => {
    const worker = fakeWorker(() => [], { ready: false });
    const client = new TfjsClient({ workerFactory: () => worker });
    client.spawn();
    const ready = client.waitUntilReady();
    worker.onmessage?.({ data: { type: "init-error" } });
    await expect(ready).rejects.toThrow(/failed to initialize/);
  });

  it("passes the payload and the artifact-capture flag to the worker, and delivers captured models and metrics", async () => {
    const worker = fakeWorker(() => [
      { type: "metrics", metrics: { kind: "epoch", epoch: 1, totalEpochs: 2 } },
      { type: "model-artifact", name: "m", artifact: { marker: 1 } },
      { type: "done" },
    ]);
    const client = new TfjsClient({ workerFactory: () => worker });
    client.spawn();
    await client.waitUntilReady();

    const metrics: unknown[] = [];
    const artifacts: unknown[] = [];
    await client.run(
      { code: "x", payload: { rows: [1, 2] }, captureModelArtifacts: true },
      { onMetrics: (m) => metrics.push(m), onModelArtifact: (a) => artifacts.push(a) },
    );

    expect(worker.posted[0]).toMatchObject({ type: "run", code: "x", payload: { rows: [1, 2] }, captureModelArtifacts: true });
    expect(metrics).toEqual([{ kind: "epoch", epoch: 1, totalEpochs: 2 }]);
    expect(artifacts).toEqual([{ name: "m", artifact: { marker: 1 } }]);
    client.terminate();
  });

  it("rejects a run whose script reported a run-error, after the worker says done", async () => {
    const worker = fakeWorker(() => [
      { type: "output", text: "ReferenceError: x is not defined", level: "error" },
      { type: "run-error", text: "ReferenceError: x is not defined" },
      { type: "done" },
    ]);
    const client = new TfjsClient({ workerFactory: () => worker });
    client.spawn();
    await client.waitUntilReady();

    await expect(client.run({ code: "x" })).rejects.toThrow("ReferenceError: x is not defined");
    expect(client.status).toBe("ready"); // the worker itself is fine
    client.terminate();
  });

  it("terminate() rejects a run that is still in flight instead of leaving it waiting", async () => {
    const worker = fakeWorker(() => []); // never answers "done"
    const client = new TfjsClient({ workerFactory: () => worker });
    client.spawn();
    await client.waitUntilReady();

    const run = client.run({ code: "while(true){}" });
    client.terminate();

    await expect(run).rejects.toThrow(/terminated/);
    expect(worker.terminated).toBe(true);
  });

  it("terminate() also rejects a waiter that never saw the worker become ready", async () => {
    const client = new TfjsClient({ workerFactory: () => fakeWorker(() => [], { ready: false }) });
    client.spawn();
    const ready = client.waitUntilReady();
    client.terminate();
    await expect(ready).rejects.toThrow(/terminated/);
  });
});
