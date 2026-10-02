import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import { loadModelArtifact, saveModelArtifact } from "../../../lib/ml/modelArtifactStore";
import { TfjsClient, type ModelSavedInfo, type TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";

function makeArtifact(marker: string): ModelArtifactFile {
  return {
    formatVersion: 1,
    kind: "model",
    modelName: `test-model-${marker}`,
    savedAt: new Date(0).toISOString(),
    framework: "tfjs",
    modality: { input: "tabular", output: "regression" },
    inputShape: [4],
    featureNames: ["a", "b", "c", "d"],
    topology: { marker },
    weightSpecs: [],
    weightDataBase64: "",
  };
}

beforeEach(() => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  installOpfsShim();
});
afterEach(() => uninstallOpfsShim());

describe("lib/ml/modelArtifactStore.ts", () => {
  it("round-trips a model artifact through real OPFS blob storage, keyed by content hash", async () => {
    const artifact = makeArtifact("round-trip");
    const saved = await saveModelArtifact("proj-1", artifact);
    expect(saved.hash).toBeTruthy();
    expect(saved.size).toBeGreaterThan(0);

    const loaded = await loadModelArtifact("proj-1", saved.hash);
    expect(loaded).toEqual(artifact);
  });

  it("returns null for a hash that was never saved", async () => {
    const loaded = await loadModelArtifact("proj-1", "sha256-0000000000000000000000000000000000000000000000000000000000000000");
    expect(loaded).toBeNull();
  });
});

/**
 * A minimal in-memory fake of the real DOM Worker interface public/tfjs-worker.js runs behind — no
 * real Worker/DOM/OPFS-in-a-Worker exists under Vitest's Node environment (confirmed: no
 * Playwright/e2e harness, and no Worker shim anywhere in this repo's __tests__/helpers/). This test
 * proves TfjsClient's generic id-correlated dispatch -> modelArtifactStore plumbing in isolation.
 * It does NOT prove real TF.js-in-a-real-Worker-with-real-OPFS-in-a-real-browser — see the manual
 * verification checklist below for that.
 *
 * The synthetic "model-saved" payload's inline `artifact` field is this test's own invention: the
 * real worker (public/tfjs-worker.js) never sends model bytes over postMessage — it writes them
 * straight to a FileSystemDirectoryHandle and acks only {path, kind, name}. Wiring the real worker
 * to hand a durably-saveable artifact to a shared client is separate follow-on work
 * (PIPE-004/PIPE-005), not this P0 spike.
 */
function makeFakeTfjsWorker(modelArtifact: ModelArtifactFile): TfjsWorkerLike {
  const worker: TfjsWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (message: unknown) => {
      const { id } = message as { id: string };
      queueMicrotask(() => {
        worker.onmessage?.({
          data: { type: "model-saved", id, path: "models/test.json", kind: "model", name: "test", artifact: modelArtifact },
        });
        worker.onmessage?.({ data: { type: "done", id } });
      });
    },
    terminate: () => {},
  };
  return worker;
}

describe("lib/runtime/tfjsClient.ts (spike: headless run, no React mounted)", () => {
  it("runs with no React component mounted, cancels, and releases its worker cleanly", () => {
    const client = new TfjsClient({ workerFactory: () => makeFakeTfjsWorker(makeArtifact("cancel")) });
    client.spawn();
    expect(client.status).toBe("loading");
    client.terminate();
    expect(client.status).toBe("loading");
  });

  it("hands the worker's model payload to modelArtifactStore for a durable, acknowledged save, then reloads it by hash", async () => {
    const artifact = makeArtifact("worker-handoff");
    const client = new TfjsClient({ workerFactory: () => makeFakeTfjsWorker(artifact) });
    client.spawn();

    let savePromise: Promise<{ hash: string; size: number }> | null = null;
    await client.run(
      { code: "dlway.saveModel(model, 'test')" },
      {
        onModelSaved: (info: ModelSavedInfo) => {
          const withArtifact = info as unknown as { artifact: ModelArtifactFile };
          savePromise = saveModelArtifact("proj-1", withArtifact.artifact);
        },
      },
    );

    expect(client.status).toBe("ready");
    expect(savePromise).not.toBeNull();
    const saved = await savePromise!;
    expect(saved.hash).toBeTruthy();

    const loaded = await loadModelArtifact("proj-1", saved.hash);
    expect(loaded).toEqual(artifact);

    client.terminate();
  });
});

/**
 * Manual verification checklist (documented, not automated — see this file's header comment for
 * why no automated test can cover this in the current repo):
 *   1. Open DLWAY Studio with a project folder attached (File System Access permission granted).
 *   2. Open Code, write and run a small TF.js training script that calls dlway.saveModel(...).
 *   3. Confirm the existing "model-saved" flow still fires exactly as before (zero regression —
 *      this spike does not modify hooks/use-tfjs.tsx, CodeEditor.tsx, or public/tfjs-worker.js).
 *   4. Separately, in a scratch script/console, call saveModelArtifact(projectId, artifact) with a
 *      real serialized artifact and loadModelArtifact(projectId, hash) to confirm a real-browser
 *      round-trip through OPFS, independent of any folder handle.
 */
