// @vitest-environment jsdom
// The settings form of the Save to bucket step, rendered for real. It embeds the Save files form for the format settings; the bucket step has no project folder, and opening the form
// once crashed the Studio on that (found in the browser, 29 Nov 2026).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("the Save to bucket form", () => {
  it("opens with the step's default settings, shows the bucket's own fields and not a project folder, and says a file already saved is not sent again", async () => {
    const [{ SaveToBucketForm }, { DEFAULT_SAVE_TO_BUCKET_CONFIG }] = await Promise.all([
      import("../../../components/studio/pipelines/editor/config/SaveToBucketForm"),
      import("../../../lib/pipelines/adapters/saveToBucketAdapter"),
    ]);
    const update = vi.fn();
    const config = { ...DEFAULT_SAVE_TO_BUCKET_CONFIG, projectId: "p1", connectionId: "" };
    await act(async () => root.render(createElement(SaveToBucketForm, { config: config as never, connectedPorts: [], update })));
    expect(document.getElementById("bucket-connection")).toBeTruthy();
    expect((document.getElementById("bucket-folder") as HTMLInputElement).value).toBe("pipeline-output");
    expect(document.getElementById("save-folder")).toBeNull();
    expect(document.body.textContent).toContain("not sent again");
    expect(document.body.textContent).not.toContain("Give a folder inside the project folder");
  });
});
