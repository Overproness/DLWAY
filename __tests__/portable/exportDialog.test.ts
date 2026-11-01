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

  it("explains what stops it: no model, no dataset, a model that is browser-only, a dataset that does not fit", async () => {
    await mount({ design: null, designNote: "Draw a model first." });
    expect(body()).toContain("Draw a model first.");
    expect(button(/Write to the project folder/)).toBeUndefined();

    await mount({ dataset: null, datasetNote: "Pick a dataset." });
    expect(body()).toContain("No dataset to train on");
    expect(body()).toContain("Pick a dataset.");

    const lstm = withNode(graph, { id: "lstm1", type: "lstm", config: {} }, ["n1"]);
    await mount({ design: { ...design, graph: lstm } });
    expect(body()).toContain("This model cannot be exported yet");
    expect(body()).toContain("Recurrent layers are not in the portable subset");

    await mount({ dataset: tabular(5, ["a", "b", "a", "b"]) });
    expect(body()).toContain("do not fit together");
    expect(body()).toContain("Input is [3], but table feeds 5 feature columns");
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
