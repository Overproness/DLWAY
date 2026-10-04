// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import type { EngineHandle } from "@/lib/dataHub/engine/types";

const { fit } = vi.hoisted(() => ({ fit: vi.fn() }));
vi.mock("@/lib/ml/preprocessing/pipeline", () => ({ PipelineRunner: { fitTransform: fit } }));
import { useTransformSession } from "@/lib/dataHub/transform/useTransformSession";

let root: Root | undefined;
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; fit.mockReset(); });

describe("Transform preview stability", () => {
  it("settles after a preview and does not continuously recompute unchanged data", async () => {
    const source: DataFrame = { columns: [{ name: "measurement", type: "float64", values: [5.1, 4.9] }], rowCount: 2 };
    fit.mockImplementation(async (pipeline, df) => ({ pipeline, df: { ...df }, log: [] }));
    const engine = {} as EngineHandle;
    let result: ReturnType<typeof useTransformSession>;
    function Harness() { result = useTransformSession({ recipeId: "qa", datasetId: "d", baseVersionId: "v1" }, source, '"iris"', "p", engine); return null; }
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement("div"));
    await act(async () => { root!.render(createElement(Harness)); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(result!.previewDf?.rowCount).toBe(2);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 800)); });
    const settledCalls = fit.mock.calls.length;
    expect(settledCalls).toBeLessThanOrEqual(2);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    expect(fit).toHaveBeenCalledTimes(settledCalls);
    expect(result!.isPreviewLoading).toBe(false);
  });
});
