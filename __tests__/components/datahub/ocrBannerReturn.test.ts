// @vitest-environment jsdom
// "Read with OCR" on a picture says "You can leave this dataset; it keeps going". Clicked in a browser: leaving and coming back after it finished
// showed the offer again, with no word of the result, and a second click made a second text dataset. The banner now remembers, while the page is
// open, the job it started for each dataset; a run from before the page was loaded is still not announced.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DatasetVersion } from "../../../lib/dataHub/model/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const enqueued: string[] = [];
vi.mock("@/lib/dataHub/documentOcr", () => ({
  ocrOffer: async () => ({ kind: "pictures", count: 1 }),
  enqueueDatasetOcr: (_projectId: string, datasetId: string) => {
    const id = `job-${enqueued.length + 1}`;
    enqueued.push(id);
    void import("@/lib/jobs/jobStore").then(({ useJobStore }) =>
      useJobStore.setState((s) => ({ jobs: { ...s.jobs, [id]: job(id, datasetId, "running") } })),
    );
    return { id };
  },
}));
vi.mock("@/lib/dataHub/store/datasetStore", () => ({ useDatasetStore: { getState: () => ({ datasets: { ds1: { name: "page.png" }, ds2: { name: "old.png" } } }) } }));

import { useJobStore } from "../../../lib/jobs/jobStore";
import { DatasetOcrBanner } from "../../../components/studio/datahub/DatasetOcrBanner";

const job = (id: string, datasetId: string, state: string, resultRefs?: unknown) =>
  ({ id, projectId: "p", kind: "ocr", state, input: { module: "datahub", datasetId }, progress: { done: 0, total: 1 }, createdAt: 1, updatedAt: 1, ...(resultRefs ? { resultRefs } : {}) }) as never;
const version = { id: "v1" } as DatasetVersion;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  useJobStore.setState({ jobs: {}, jobOrder: [] } as never);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const text = () => container.textContent ?? "";
const settle = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const mount = async (datasetId: string) => { await act(async () => root.render(createElement(DatasetOcrBanner, { projectId: "p", datasetId, version }))); await settle(); };

it("shows how a run started here went after leaving the dataset and coming back", async () => {
  await mount("ds1");
  const read = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Read with OCR");
  expect(read).toBeTruthy();
  await act(async () => read!.click());
  await settle();
  expect(text()).toMatch(/Reading with OCR on this device/);

  await act(async () => root.render(createElement("div")));
  act(() => useJobStore.setState((s) => ({ jobs: { ...s.jobs, [enqueued[0]]: job(enqueued[0], "ds1", "done", { kind: "pictures", read: 1, meanConfidence: 90, newDatasetName: "page (text).csv" }) } })));
  await mount("ds1");
  expect(text()).toContain("Read 1 picture (mean confidence 90%) into the new dataset “page (text).csv”.");
  expect(Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Read with OCR")).toBe(false);
});

it("does not announce a run that was not started on this page", async () => {
  act(() => useJobStore.setState({ jobs: { old: job("old", "ds2", "done", { kind: "pictures", read: 1, meanConfidence: 70, newDatasetName: "old (text).csv" }) } } as never));
  await mount("ds2");
  expect(text()).not.toContain("old (text).csv");
  expect(Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Read with OCR")).toBe(true);
});
