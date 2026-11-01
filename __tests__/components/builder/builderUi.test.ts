// @vitest-environment jsdom
// The Model Builder's new pieces rendered for real against the real project store: the model switcher,
// the dataset-version picker, and the Runs tab with its queue.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { DEFAULT_TRAINING } from "../../../components/studio/builder/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom's Blob cannot stream, which browsers' can and the model store relies on; Node's can.
Object.assign(globalThis, { Blob: NodeBlob, File: NodeFile });
// Popovers measure their trigger; jsdom has no layout engine to do it with.
class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;

let root: Root;
let container: HTMLDivElement;

function artifact(name: string): ModelArtifactFile {
  return {
    formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
    modality: { input: "tabular", output: "classification" }, inputShape: [2],
    featureNames: ["a", "b"], classNames: ["x", "y"], topology: {}, weightSpecs: [], weightDataBase64: "",
  };
}

const node = (id: string, type: string) => ({ id, type, x: 0, y: 0, config: {} });

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "One");
  projectStore.ensureProject("proj-2", "Two");
  projectStore.setActiveProjectId("proj-1");
  const designs = await import("../../../lib/ml/modelDesigns");
  const saving = await import("../../../lib/ml/modelSaving");
  const runContext = await import("../../../lib/ml/runContext");
  const queue = await import("../../../lib/studio/trainingQueue");
  return { projectStore, designs, saving, runContext, queue };
}

async function mount(element: () => Promise<ReturnType<typeof createElement>>) {
  const tree = await element();
  await act(async () => {
    root.render(tree);
  });
}

const text = () => document.body.textContent ?? "";
const button = (label: RegExp | string) =>
  Array.from(document.body.querySelectorAll("button")).find((candidate) => (typeof label === "string" ? candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label : label.test(candidate.getAttribute("aria-label") ?? candidate.textContent ?? ""))) as HTMLButtonElement | undefined;
async function click(target: HTMLElement | undefined) {
  expect(target, "the element to click").toBeTruthy();
  await act(async () => {
    target!.click();
  });
}

beforeEach(() => {
  installOpfsShim();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  uninstallOpfsShim();
});

describe("DesignMenu, the project's models", () => {
  async function setup() {
    const env = await freshEnv();
    const alpha = env.designs.saveModelGraph("proj-1", null, { graph: { nodes: [node("a", "input"), node("b", "dense")] as never, connections: [] }, training: { ...DEFAULT_TRAINING, modelName: "alpha" }, gridSnap: true }, { activate: true })!;
    const beta = env.designs.createModelDesign("proj-1", { name: "beta" })!;
    env.designs.openModelDesignById("proj-1", alpha.id);
    return { ...env, alpha, beta };
  }
  const render = (locked = false) => async () => {
    const { DesignMenu } = await import("../../../components/studio/builder/DesignMenu");
    return createElement(DesignMenu, { locked });
  };

  it("names the open model, lists every model with its layers and runs, and opens another", async () => {
    const { projectStore, beta } = await setup();
    await mount(render());
    expect(button(/Model: alpha/)).toBeTruthy();

    await click(button(/Model: alpha/));
    expect(text()).toContain("Models in this project");
    expect(text()).toContain("2 layers");
    expect(text()).toContain("beta");

    await click(button((/^beta/ as unknown) as RegExp) ?? Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent?.startsWith("beta")));
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(beta.id);
  });

  it("starts a new, empty model and opens it", async () => {
    const { projectStore } = await setup();
    await mount(render());
    await click(button(/Model: alpha/));
    await click(button("New model"));
    const open = projectStore.getActiveProject()!;
    expect(open.assets[open.active.modelGraphId!].name).toBe("Untitled model");
    expect(((open.assets[open.active.modelGraphId!].metadata.graph) as { nodes: unknown[] }).nodes).toEqual([]);
  });

  it("asks before deleting, then deletes only that model", async () => {
    const { projectStore, alpha, beta } = await setup();
    await mount(render());
    await click(button(/Model: alpha/));
    await click(button("Delete beta"));
    expect(text()).toContain("Delete “beta”?");
    expect(projectStore.getAsset(beta.id, "proj-1")).not.toBeNull(); // not yet
    await click(button("Delete"));
    expect(projectStore.getAsset(beta.id, "proj-1")).toBeNull();
    expect(projectStore.getAsset(alpha.id, "proj-1")).not.toBeNull();
  });

  it("copies a model without touching the original", async () => {
    const { projectStore, alpha } = await setup();
    await mount(render());
    await click(button(/Model: alpha/));
    await click(button("Copy alpha"));
    const names = Object.values(projectStore.getActiveProject()!.assets).filter((a) => a.type === "modelGraph").map((a) => a.name).sort();
    expect(names).toEqual(["alpha", "alpha copy", "beta"]);
    expect(projectStore.getAsset(alpha.id, "proj-1")!.name).toBe("alpha");
  });

  it("will not switch, add or delete while a run holds the canvas", async () => {
    const { projectStore, alpha, beta } = await setup();
    await mount(render(true));
    await click(button(/Model: alpha/));
    expect(text()).toContain("cannot be switched while this one trains");
    await click(button("New model"));
    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent?.startsWith("beta")));
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(alpha.id);
    expect(projectStore.getAsset(beta.id, "proj-1")).not.toBeNull();
    expect(Object.values(projectStore.getActiveProject()!.assets).filter((a) => a.type === "modelGraph")).toHaveLength(2);
  });
});

describe("VersionMenu, which version of the dataset to train on", () => {
  const choices = [
    { id: "dsv_2", versionNumber: 2, createdAt: Date.UTC(2026, 5, 2), createdBy: "transform" as const, rows: 150, columns: 5, current: true, pinned: false },
    { id: "dsv_1", versionNumber: 1, createdAt: Date.UTC(2026, 5, 1), createdBy: "import" as const, rows: 100, columns: 5, label: "first import", current: false, pinned: true },
  ];
  const render = (props: Partial<{ selectedId: string | null; loading: boolean; unreadable: boolean; onChange: (id: string) => void }> = {}) => async () => {
    const { VersionMenu } = await import("../../../components/studio/builder/DatasetMenu");
    return createElement(VersionMenu, { choices, selectedId: "dsv_2", loading: false, unreadable: false, onChange: () => {}, ...props });
  };

  it("shows the version in use, every version with its facts, and reports the one picked", async () => {
    await freshEnv();
    const picked: string[] = [];
    await mount(render({ onChange: (id) => picked.push(id) }));
    expect(button(/Dataset version: v2/)).toBeTruthy();

    await click(button(/Dataset version/));
    expect(text()).toContain("exactly the version you pick");
    expect(text()).toContain("first import");
    expect(text()).toContain("100 rows");
    expect(text()).toContain("current");
    expect(text()).toContain("pinned");

    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent?.startsWith("v1")));
    expect(picked).toEqual(["dsv_1"]);
  });

  it("says when the chosen version is not the current one, and when it cannot be read", async () => {
    await freshEnv();
    await mount(render({ selectedId: "dsv_1", unreadable: true }));
    expect(button(/Dataset version: v1/)!.textContent).toContain("not current");
    await click(button(/Dataset version/));
    expect(text()).toContain("could not be read");
  });

  it("draws nothing for a dataset with no versions", async () => {
    await freshEnv();
    await mount(async () => {
      const { VersionMenu } = await import("../../../components/studio/builder/DatasetMenu");
      return createElement(VersionMenu, { choices: [], selectedId: null, loading: false, unreadable: false, onChange: () => {} });
    });
    expect(container.innerHTML).toBe("");
  });
});

describe("RunsPane, the runs a project has kept and the ones waiting", () => {
  async function setup() {
    const env = await freshEnv();
    const { projectStore, designs, saving, runContext } = env;
    const dataset = projectStore.upsertAsset({ type: "dataset", name: "iris.csv", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
    const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "iris.csv, v1", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 1 } }, "proj-1")!;
    const v2 = projectStore.upsertAsset({ id: "dsv_2", type: "datasetVersion", name: "iris.csv, v2", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 2 } }, "proj-1")!;
    const graph = designs.saveModelGraph("proj-1", null, { graph: { nodes: [node("o", "output")] as never, connections: [] }, training: { ...DEFAULT_TRAINING, modelName: "iris-net" }, gridSnap: true }, { activate: true })!;
    const train = (version: typeof v1, epochs: number, name: string) =>
      saving.keepTrainedModel(artifact(name), {
        filename: "generated_model.js",
        datasetName: "iris.csv",
        run: { runId: 1, startedAt: Date.now() - 2000, epochs: Array.from({ length: epochs }, (_, i) => ({ epoch: i + 1, totalEpochs: epochs, loss: 1 / (i + 1), accuracy: 0.5 + i * 0.1 })) },
        context: runContext.builderRunContext({ modelGraphId: graph.id, design: { nodes: [node("o", "output")], connections: [], training: { ...DEFAULT_TRAINING, modelName: name } }, datasetId: dataset.id, datasetName: "iris.csv", datasetVersionId: version.id, datasetVersionNumber: Number(version.metadata.versionNumber) })!,
      });
    return { ...env, dataset, v1, v2, graph, train };
  }
  const render = (canEdit = true) => async () => {
    const { RunsPane } = await import("../../../components/studio/builder/RunsPane");
    return createElement(RunsPane, { height: 300, canEdit });
  };

  it("says what an empty project has to look forward to", async () => {
    await freshEnv();
    await mount(render());
    expect(text()).toContain("No runs kept yet");
  });

  it("lists the kept runs with the dataset version each read, and shows the selected one's details", async () => {
    const { v1, v2, train } = await setup();
    await train(v1, 2, "iris-net-v1");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await train(v2, 4, "iris-net");
    await mount(render());

    expect(text()).toContain("2 kept runs");
    expect(text()).toContain("iris.csv · v1");
    expect(text()).toContain("iris.csv · v2");
    // The newest is selected: 4 epochs, kept in this browser.
    expect(text()).toContain("4 / 4");

    await click(Array.from(document.body.querySelectorAll("li button")).find((b) => b.textContent?.includes("v1")) as HTMLElement);
    expect(text()).toContain("2 / 2");
  });

  it("offers to restore the design a run used once the model it came from is gone", async () => {
    const { projectStore, designs, graph, v1, train } = await setup();
    await train(v1, 2, "iris-net");
    designs.deleteModelDesign("proj-1", graph.id);
    await mount(render());
    await click(button("Restore the design it used"));
    const restored = Object.values(projectStore.getActiveProject()!.assets).filter((a) => a.type === "modelGraph");
    expect(restored).toHaveLength(1);
    expect(restored[0].name).toContain("iris-net");
  });

  it("disables opening and restoring models while a run holds the canvas", async () => {
    const { v1, train } = await setup();
    await train(v1, 2, "iris-net");
    await mount(render(false));
    expect(button(/Open model/)!.disabled).toBe(true);
  });

  it("shows the queue above the runs, takes a waiting entry out, and says what is waiting in other projects", async () => {
    const { queue, graph, dataset, v1 } = await setup();
    // A run is going somewhere, so these two wait.
    const runConsole = await import("../../../lib/studio/runConsole");
    runConsole.beginRun("tfjs", "node busy.js", "proj-1");
    const entry = (projectId: string, label: string) => ({
      projectId, label, modelName: label, modelGraphId: graph.id, design: { nodes: [], connections: [], training: {} }, datasetId: dataset.id, datasetName: "iris.csv", versionId: v1.id, versionNumber: 1, currentVersionNumber: 2,
    });
    const here = queue.enqueueTraining(entry("proj-1", "second on v1"));
    queue.enqueueTraining(entry("proj-2", "third elsewhere"));
    await mount(render());

    expect(text()).toContain("second on v1");
    expect(text()).not.toContain("third elsewhere");
    expect(text()).toContain("1 waiting");
    expect(text()).toContain("1 in other projects");

    await click(button("Take second on v1 out of the queue"));
    expect(queue.getTrainingQueue().some((e) => e.id === here.id)).toBe(false);
    expect(text()).not.toContain("second on v1");
  });

  it("says where a run read from the project folder ran, what it ran on and how it ended", async () => {
    const { projectStore } = await setup();
    const base = { kind: "train", epochsCompleted: 4, totalEpochs: 10, metrics: { loss: 0.3 }, history: [{ epoch: 1, loss: 1 }, { epoch: 2, loss: 0.5 }] };
    projectStore.upsertAsset({ type: "trainingRun", name: "gpu run", status: "ready", module: "modelBuilder", inputs: [], metadata: { ...base, modelName: "gpu-net", ranAt: Date.now(), runtime: "native-pytorch", seed: 7, hardware: { device: "cuda", name: "NVIDIA GeForce RTX 3050 Laptop GPU", memoryGB: 6, cuda: "13.2" }, runner: { app: "desktop", version: "1" }, portableRunPath: "dlway/runs/run_a" } }, "proj-1");
    projectStore.upsertAsset({ type: "trainingRun", name: "broken run", status: "failed", module: "modelBuilder", inputs: [], metadata: { ...base, modelName: "broken-net", ranAt: Date.now() - 5000, runtime: "native-pytorch", hardware: { device: "cpu" }, runner: { app: "runner", version: "1" }, runStatus: "failed", runError: { code: "OUT_OF_MEMORY", message: "CUDA out of memory" }, modelNote: "the run failed (OUT_OF_MEMORY)" } }, "proj-1");
    await mount(render());

    // The newest is selected: its place, in words, and the card that says what it ran on.
    expect(text()).toContain("RTX 3050 Laptop GPU · Desktop");
    expect(text()).toContain("CUDA");
    const badge = Array.from(document.body.querySelectorAll("span[title]")).find((el) => el.textContent === "RTX 3050 Laptop GPU · Desktop");
    expect(badge?.getAttribute("title")).toBe("Trained with PyTorch · NVIDIA GeForce RTX 3050 Laptop GPU, 6 GB · CUDA 13.2 · seed 7 · dlway/runs/run_a");
    // The failed run is marked in the list, and says why it has no model when it is selected.
    expect(text()).toContain("failed");
    await click(Array.from(document.body.querySelectorAll("li button")).find((b) => b.textContent?.includes("broken-net")) as HTMLElement);
    expect(text()).toContain("This run failed (OUT_OF_MEMORY): CUDA out of memory");
    expect(text()).toContain("CPU · Python runner");
    expect(document.body.textContent).not.toContain("Deploy");
  });

  it("looks in the project folder when it opens, and again when asked, and lists the runs that are not finished", async () => {
    await setup();
    const asked: { projectId: string; prompt: boolean }[] = [];
    vi.doMock("../../../lib/portable/importRuns", async () => {
      const folders = await import("../../../lib/portable/runFolders");
      return {
        checkForNewRuns: async (projectId: string, options: { prompt: boolean }) => {
          asked.push({ projectId, prompt: options.prompt });
          const waiting = [
            { state: "running", id: "run_going", path: "dlway/runs/run_going", progress: { epoch: 3, totalEpochs: 10, updatedAt: Date.now() } },
            { state: "incomplete", id: "run_dead", path: "dlway/runs/run_dead", progress: { epoch: 4, totalEpochs: 10, updatedAt: 1 }, hasCheckpoint: true },
            { state: "prepared", id: "run_new", path: "dlway/runs/run_new" },
            { state: "invalid", id: "run_bad", path: "dlway/runs/run_bad", reason: "run.json is not valid JSON" },
          ];
          folders.setRunFolders(projectId, { checking: false, checkedAt: Date.now(), waiting: waiting as never, message: null });
          return { ok: true, imported: [], waiting, known: 0 };
        },
      };
    });
    await mount(render());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Opening the tab looks quietly (a browser only asks for permission inside a click).
    expect(asked).toEqual([{ projectId: "proj-1", prompt: false }]);
    expect(text()).toContain("4 runs not finished");
    expect(text()).toContain("run_going");
    expect(text()).toContain("in progress elsewhere");
    expect(text()).toContain("epoch 3 of 10");
    expect(text()).toContain("incomplete");
    expect(text()).toContain("its checkpoint is kept");
    expect(text()).toContain("not started");
    expect(text()).toContain("run.json is not valid JSON");

    await click(button(/Check for new runs/));
    expect(asked[asked.length - 1]).toEqual({ projectId: "proj-1", prompt: true });
    vi.doUnmock("../../../lib/portable/importRuns");
  });

  it("says a run was added once, though the tab looks again when the person comes back and the answer still lists it", async () => {
    await setup();
    const toasts: string[] = [];
    vi.doMock("sonner", () => ({ toast: Object.assign(() => {}, { success: (message: string) => toasts.push(message), error: () => {}, message: () => {}, info: () => {} }) }));
    let looks = 0;
    vi.doMock("../../../lib/portable/importRuns", () => {
      // Two looks that share one in-flight answer both report what it imported, as the real one does.
      const answer = { ok: true, imported: [{ runId: "run_x", name: "gpu-net", hasModel: true, note: null, status: "completed" }], waiting: [], known: 0 };
      return { checkForNewRuns: async () => { looks++; return answer; } };
    });
    await mount(render());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(looks).toBe(1);
    // Back in the browser a minute later: the tab looks again, and is given the same answer.
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    clock.mockRestore();
    expect(looks).toBe(2);
    expect(toasts).toEqual(["Added 1 run from the project folder."]);
    vi.doUnmock("sonner");
    vi.doUnmock("../../../lib/portable/importRuns");
  });

  it("removes a run that came from the project folder after a second click, and remembers it so it is not added again", async () => {
    const { projectStore } = await setup();
    projectStore.upsertAsset({ type: "trainingRun", name: "gpu run", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", modelName: "gpu-net", ranAt: Date.now(), epochsCompleted: 2, totalEpochs: 2, history: [{ epoch: 1, loss: 1 }], runtime: "native-pytorch", hardware: { device: "cpu" }, portableRunId: "run_a", portableRunPath: "dlway/runs/run_a" } }, "proj-1");
    await mount(render());
    expect(text()).toContain("gpu-net");

    // One click asks; Keep puts it back; the second click removes.
    await click(button("Remove"));
    expect(button("Remove it")).toBeTruthy();
    await click(button("Keep"));
    expect(button("Remove it")).toBeUndefined();
    expect(projectStore.getProjectAssets("proj-1").filter((a) => a.type === "trainingRun")).toHaveLength(1);
    await click(button("Remove"));
    await click(button("Remove it"));
    expect(projectStore.getProjectAssets("proj-1").filter((a) => a.type === "trainingRun")).toHaveLength(0);
    expect(text()).toContain("No runs kept yet");
    const { dismissedRunIds } = await import("../../../lib/portable/dismissed");
    expect([...dismissedRunIds("proj-1")]).toEqual(["run_a"]);
  });

  it("offers no Remove for a run trained here, whose only home is the Studio", async () => {
    const { v1, train } = await setup();
    await train(v1, 2, "iris-net");
    await mount(render());
    expect(button("Remove")).toBeUndefined();
  });

  it("says how many removed runs are still in the folder, and brings them back on request", async () => {
    await setup();
    const { dismissRun, dismissedRunIds } = await import("../../../lib/portable/dismissed");
    dismissRun("proj-1", "run_a");
    dismissRun("proj-1", "run_b");
    let asked: boolean[] = [];
    vi.doMock("../../../lib/portable/importRuns", async () => {
      const folders = await import("../../../lib/portable/runFolders");
      return {
        checkForNewRuns: async (projectId: string, options: { prompt: boolean }) => {
          asked = [...asked, options.prompt];
          folders.setRunFolders(projectId, { checking: false, checkedAt: Date.now(), waiting: [], dismissed: dismissedRunIds(projectId).size, message: null });
          return { ok: true, imported: [], waiting: [], known: 0, dismissed: dismissedRunIds(projectId).size };
        },
      };
    });
    await mount(render());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(text()).toContain("2 runs you removed are still in the project folder.");
    await click(button(/bring them back/));
    expect(dismissedRunIds("proj-1").size).toBe(0);
    expect(asked).toEqual([false, true]);
    expect(text()).not.toContain("you removed");
    vi.doUnmock("../../../lib/portable/importRuns");
  });

  it("shows the reason when the project's dlway.json cannot be read", async () => {
    await setup();
    vi.doMock("../../../lib/portable/importRuns", async () => {
      const folders = await import("../../../lib/portable/runFolders");
      return {
        checkForNewRuns: async (projectId: string) => {
          folders.setRunFolders(projectId, { checking: false, checkedAt: Date.now(), waiting: [], message: "dlway.json is in the project folder, but it is not valid JSON, so it was left alone." });
          return { ok: false, reason: "x", quiet: false };
        },
      };
    });
    await mount(render());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(document.body.querySelector("[role=status]")?.textContent).toContain("not valid JSON");
    vi.doUnmock("../../../lib/portable/importRuns");
  });

  it("asks for a project when none is open", async () => {
    const { projectStore } = await freshEnv();
    projectStore.setActiveProjectId(null);
    await mount(render());
    expect(text()).toContain("Open a project");
  });
});
