import { describe, expect, it, vi } from "vitest";
import { scoreFolderModel } from "@/lib/ml/scoreFolderModel";

const artifact = { savedAt: "2026-11-24T10:00:00.000Z", modelName: "my-model" } as never;
const base = {
  folder: {} as never,
  path: "models/my-model.json",
  projectId: "p1",
  name: "my-model",
  records: [{ a: 1 }],
  headers: ["a"],
  inputs: ["graph-1"],
  modelInputs: ["run-1"],
  targetColumn: "species",
  metadata: { modelGraphId: "graph-1" },
};

describe("scoring a model that a run saved in the project folder", () => {
  it("reads the file back, registers it once, and scores that copy on the rows the run used", async () => {
    const read = vi.fn(async () => artifact);
    const register = vi.fn(async () => ({ asset: { id: "asset-9" } }) as never);
    const record = vi.fn(async () => ({ ok: true, message: "3 rows scored on train, validation and test.", evaluations: [] }));
    const result = await scoreFolderModel(base, { read, register, record });
    expect(read).toHaveBeenCalledWith(base.folder, "models/my-model.json");
    // The file does not say what it predicts, so the run says: that is what lets the model be scored.
    expect(register).toHaveBeenCalledWith("p1", { path: "models/my-model.json", savedAt: "2026-11-24T10:00:00.000Z" }, artifact, { inputs: ["run-1"], metadata: { modelGraphId: "graph-1", targetColumn: "species" } });
    expect(record).toHaveBeenCalledWith({ projectId: "p1", modelAssetId: "asset-9", artifact, records: base.records, headers: base.headers, inputs: ["graph-1"] });
    expect(result.ok).toBe(true);
    expect(result.message).toContain('Scored "my-model"');
    expect(result.message).toContain("Errors tab");
  });

  it("says why a model was not scored, in the run log's own words", async () => {
    const register = vi.fn(async () => ({ asset: { id: "asset-9" } }) as never);
    const notScored = await scoreFolderModel(base, { read: async () => artifact, register, record: async () => ({ ok: false, message: "The model does not record what it predicts, so it cannot be scored.", evaluations: [] }) });
    expect(notScored).toEqual({ ok: false, message: '"my-model" was not scored: The model does not record what it predicts, so it cannot be scored.' });

    const unreadable = await scoreFolderModel(base, { read: async () => null, register, record: vi.fn() });
    expect(unreadable.ok).toBe(false);
    expect(unreadable.message).toContain("could not be read back");

    const notKept = await scoreFolderModel(base, { read: async () => artifact, register: async () => null as never, record: vi.fn() });
    expect(notKept.message).toContain("could not be kept in this browser");
  });

  it("never throws: a failure while scoring is a line in the log", async () => {
    const result = await scoreFolderModel(base, {
      read: async () => artifact,
      register: async () => {
        throw new Error("storage is full");
      },
      record: vi.fn(),
    });
    expect(result).toEqual({ ok: false, message: '"my-model" was not scored: storage is full' });
  });
});
