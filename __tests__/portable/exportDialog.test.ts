// @vitest-environment jsdom
// The "Export portable project" dialog, driven in a DOM with an in-memory project folder: what stops an export and says why, a first write, and the
// decision it asks for when a file was edited since.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { ExportPortableDialog } from "@/components/studio/portable/ExportPortableDialog";
import type { ExportDesign } from "@/lib/portable/export";
import { setProjectFolderAccessForTests } from "@/lib/pipelines/portability/projectFolder";
import { chain, classificationHead, tabular, withNode } from "./graphs";

const launched: string[] = [];
let launchResult: "answered" | "no-answer" = "answered";
vi.mock("@/lib/portable/desktop", async (original) => ({
  ...(await original<object>()),
  launchDesktop: async (url: string) => {
    launched.push(url);
    return launchResult;
  },
}));
vi.mock("@/lib/project-store", async (original) => ({ ...(await original<object>()), getActiveProject: () => ({ id: "proj_1", name: "Demo project" }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom's `Uint8Array` is not Node's, so a TextEncoder's output would fail the `instanceof Uint8Array` the folder service checks (a browser has one realm).
const NodeEncoder = globalThis.TextEncoder;
globalThis.TextEncoder = class extends NodeEncoder {
  encode(input?: string) {
    return Uint8Array.from(super.encode(input));
  }
} as typeof TextEncoder;

const graph = withNode(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
const design: ExportDesign = { id: "mg_1", name: "Demo model", graph, training: { epochs: 2 } };
const dataset = tabular(3, ["a", "b", "a", "b", "a", "b", "a", "b"]);

let host: HTMLElement;
let root: Root;
const body = () => document.body.textContent ?? "";
const button = (text: RegExp) => [...document.body.querySelectorAll("button")].find((b) => text.test(b.textContent ?? ""));
const settle = async () => act(async () => void (await new Promise((r) => setTimeout(r, 120))));
const mount = async (props: Partial<Parameters<typeof ExportPortableDialog>[0]> = {}) =>
  act(async () => root.render(createElement(ExportPortableDialog, { open: true, onOpenChange: () => {}, design, dataset, ...props })));

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  (window as unknown as { showDirectoryPicker: () => void }).showDirectoryPicker = () => {};
});
afterEach(async () => {
  launched.length = 0;
  launchResult = "answered";
  await act(async () => root.unmount());
  host.remove();
  setProjectFolderAccessForTests(null);
});

describe("the export dialog", () => {
  it("says what it will export, and offers the folder and the zip", async () => {
    await mount();
    expect(body()).toContain("Demo model");
    expect(body()).toContain("8 rows");
    expect(button(/Write to the project folder/)).toBeDefined();
    expect(button(/Download a zip/)).toBeDefined();
  });

  it("offers every format in one list, and adds a script to the project as text files with its data as CSV", async () => {
    const added: Record<string, string>[] = [];
    const onChanges = (event: Event) => added.push((event as CustomEvent<{ files: Record<string, string> }>).detail.files);
    window.addEventListener("studio:applyFileChanges", onChanges);
    await mount({ intent: "code" });
    for (const label of ["PyTorch script", "Notebook", "Keras / scikit-learn", "Portable project"]) expect(body()).toContain(label);
    // No run of this design was trained, so there is no model to export and no weights to include.
    expect(body()).not.toContain("Trained model");
    expect(body()).not.toContain("Trained weights");
    expect(button(/Write to the project folder/)).toBeUndefined();
    expect(button(/^\s*Download$/)).toBeDefined();
    await act(async () => button(/Add to the project/)!.click());
    for (let i = 0; i < 20 && added.length === 0; i++) await settle();
    window.removeEventListener("studio:applyFileChanges", onChanges);
    expect(Object.keys(added[0] ?? {}).sort()).toEqual(["export/demo-model/README.md", "export/demo-model/data.csv", "export/demo-model/demo_model_train.py", "export/demo-model/requirements.txt"]);
    expect(added[0]["export/demo-model/demo_model_train.py"]).toContain('"data.csv"');
    expect(added[0]["export/demo-model/data.csv"].split(/\r?\n/)[0]).toContain("__split");
  });

  it("still offers the Keras script for a design the portable format does not carry", async () => {
    const lstm = withNode(graph, { id: "lstm1", type: "conv1d", config: {} }, ["n1"]);
    await mount({ intent: "code", design: { ...design, graph: lstm } });
    expect(body()).toContain("Keras / scikit-learn");
    expect(body()).not.toContain("PyTorch script");
    expect(button(/^\s*Download$/)).toBeDefined();
  });

  it("explains what stops it: no model, no dataset, a model that is browser-only, a dataset that does not fit", async () => {
    await mount({ design: null, designNote: "Draw a model first." });
    expect(body()).toContain("Draw a model first.");
    expect(button(/Write to the project folder/)).toBeUndefined();

    await mount({ dataset: null, datasetNote: "Pick a dataset." });
    expect(body()).toContain("No dataset to train on");
    expect(body()).toContain("Pick a dataset.");

    const lstm = withNode(graph, { id: "lstm1", type: "conv1d", config: {} }, ["n1"]);
    await mount({ design: { ...design, graph: lstm } });
    expect(body()).toContain("This model cannot be exported yet");
    expect(body()).toContain("This kind of convolution is not in the portable subset");

    await mount({ dataset: tabular(5, ["a", "b", "a", "b"]) });
    expect(body()).toContain("do not fit together");
    expect(body()).toContain("Input is [3] (3 numbers), but table feeds 5 feature columns");
  });

  it("writes into the project folder and shows the commands that start a run", async () => {
    const folder = new FakeDirectory();
    setProjectFolderAccessForTests(async () => ({ ok: true, root: folder as unknown as FileSystemDirectoryHandle }));
    await mount();
    await act(async () => button(/Write to the project folder/)!.click());
    await settle();
    expect(body()).toMatch(/Wrote \d+ files? \(.*\) to the project folder/);
    expect(body()).toContain("self_check.py --design dlway/designs/demo-model");
    expect(body()).toContain("train.py --run dlway/runs/run_");
    const index = JSON.parse(await (await folder.getFileHandle("dlway.json")).getFile().then((f) => f.text()));
    expect(index).toMatchObject({ id: "proj_1", name: "Demo project", revision: 1, designs: [{ id: "mg_1", slug: "demo-model" }] });
  });

  it("asks what to do with a file that was edited since, and never overwrites it unasked", async () => {
    const folder = new FakeDirectory();
    setProjectFolderAccessForTests(async () => ({ ok: true, root: folder as unknown as FileSystemDirectoryHandle }));
    await mount();
    await act(async () => button(/Write to the project folder/)!.click());
    await settle();
    expect(body()).toMatch(/Wrote \d+ files?/);

    const pytorch = await (await (await (await folder.getDirectoryHandle("dlway")).getDirectoryHandle("designs")).getDirectoryHandle("demo-model")).getDirectoryHandle("pytorch");
    const model = await pytorch.getFileHandle("model.py");
    const writable = await model.createWritable();
    await writable.write("# my edit\n");
    await writable.close();

    // Open the dialog again (a fresh export of the same design).
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    await act(async () => button(/Write to the project folder/)!.click());
    await settle();
    expect(body()).toContain("Some files were changed since they were written");
    expect(body()).toContain("dlway/designs/demo-model/pytorch/model.py");
    expect(body()).toContain("Edited since it was written.");
    // Nothing has been written over it yet.
    expect(await (await pytorch.getFileHandle("model.py")).getFile().then((f) => f.text())).toBe("# my edit\n");

    await act(async () => button(/^Replace$/)!.click());
    await act(async () => button(/Write the project/)!.click());
    await settle();
    expect(body()).toMatch(/Wrote \d+ files?/);
    expect(await (await pytorch.getFileHandle("model.py")).getFile().then((f) => f.text())).toContain("class Model(nn.Module)");
  });

  it("reports a folder it cannot reach instead of failing quietly", async () => {
    setProjectFolderAccessForTests(async () => ({ ok: false, reason: "Permission to write to the project folder was not given." }));
    await mount();
    await act(async () => button(/Write to the project folder/)!.click());
    await settle();
    expect(body()).toContain("The export did not finish");
    expect(body()).toContain("Permission to write to the project folder was not given.");
  });
});

describe("the dialog as Open in Desktop (Scale to GPU)", () => {
  it("writes the project with a run waiting, opens the link with the ids, and offers the GPU commands", async () => {
    const folder = new FakeDirectory();
    setProjectFolderAccessForTests(async () => ({ ok: true, root: folder as unknown as FileSystemDirectoryHandle }));
    await mount({ intent: "desktop" });
    expect(body()).toContain("Open in DLWAY Desktop");
    expect(body()).not.toContain("Also prepare a run");
    await act(async () => button(/Write and open Desktop/)!.click());
    await settle();
    expect(body()).toMatch(/Wrote \d+ files?/);
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatch(/^dlway:\/\/open\?project=proj_1&run=run_/);
    expect(body()).toContain("DLWAY Desktop was asked to open");
    expect(body()).toMatch(/train\.py --run dlway\/runs\/run_\w+ --device cuda/);
    const index = JSON.parse(await (await folder.getFileHandle("dlway.json")).getFile().then((f) => f.text()));
    expect(launched[0]).toContain(`project=${index.id}`);
  });

  it("says nothing answered, keeps the commands, and tries again on request", async () => {
    launchResult = "no-answer";
    setProjectFolderAccessForTests(async () => ({ ok: true, root: new FakeDirectory() as unknown as FileSystemDirectoryHandle }));
    await mount({ intent: "desktop" });
    await act(async () => button(/Write and open Desktop/)!.click());
    await settle();
    expect(body()).toContain("DLWAY Desktop didn't open");
    expect(body()).toContain("--device cuda");
    await act(async () => button(/Try again/)!.click());
    await settle();
    expect(launched).toHaveLength(2);
  });

  it("stops before writing anything for a design that is browser only", async () => {
    const lstm = withNode(graph, { id: "lstm1", type: "conv1d", config: {} }, ["n1"]);
    await mount({ intent: "desktop", design: { ...design, graph: lstm } });
    expect(body()).toContain("This model cannot be exported yet");
    expect(button(/Write and open Desktop/)).toBeUndefined();
    expect(launched).toHaveLength(0);
  });
});
