import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, vi } from "vitest";
import type { SemanticModel } from "../../../lib/dataHub/erd/semanticModel";

async function freshModule() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../../../lib/dataHub/erd/semanticModel");
}

describe("lib/dataHub/erd/semanticModel.ts", () => {
  describe("loadSemanticModel/saveSemanticModel", () => {
    it("returns an empty model for a project with none saved yet", async () => {
      const mod = await freshModule();
      expect(await mod.loadSemanticModel("proj-1")).toEqual({
        datasetIds: [],
        relationships: [],
        measures: [],
        fieldFormats: [],
        positions: {},
        updatedAt: expect.any(Number),
      });
    });

    it("round-trips a saved model", async () => {
      const mod = await freshModule();
      const model = mod.addTableToModel(await mod.loadSemanticModel("proj-1"), "ds-1", { x: 10, y: 20 });
      await mod.saveSemanticModel("proj-1", model);
      const reloaded = await mod.loadSemanticModel("proj-1");
      expect(reloaded.datasetIds).toEqual(["ds-1"]);
      expect(reloaded.positions).toEqual({ "ds-1": { x: 10, y: 20 } });
    });

    it("scopes models per project", async () => {
      const mod = await freshModule();
      await mod.saveSemanticModel("proj-1", mod.addTableToModel(await mod.loadSemanticModel("proj-1"), "ds-1", { x: 0, y: 0 }));
      expect((await mod.loadSemanticModel("proj-2")).datasetIds).toEqual([]);
    });
  });

  describe("addTableToModel/removeTableFromModel", () => {
    it("is idempotent, adding an already-present table doesn't duplicate it", async () => {
      const mod = await freshModule();
      const model = mod.addTableToModel(mod.addTableToModel({ datasetIds: [], relationships: [], positions: {}, updatedAt: 0 }, "ds-1", { x: 0, y: 0 }), "ds-1", { x: 99, y: 99 });
      expect(model.datasetIds).toEqual(["ds-1"]);
      expect(model.positions["ds-1"]).toEqual({ x: 0, y: 0 }); // first position wins, not silently overwritten
    });

    it("removes a table AND every relationship touching it", async () => {
      const mod = await freshModule();
      let model: SemanticModel = { datasetIds: ["a", "b", "c"], relationships: [], positions: { a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, c: { x: 2, y: 2 } }, updatedAt: 0 };
      model = mod.addRelationship(model, {
        id: "r1",
        left: { datasetId: "a", column: "id" },
        right: { datasetId: "b", column: "a_id" },
        cardinality: "one-to-many",
      });
      model = mod.addRelationship(model, {
        id: "r2",
        left: { datasetId: "b", column: "id" },
        right: { datasetId: "c", column: "b_id" },
        cardinality: "one-to-many",
      });
      model = mod.setFieldFormat(model, "a", "amount", "currency");
      model = mod.setFieldFormat(model, "b", "rate", "percent");
      const next = mod.removeTableFromModel(model, "b");
      expect(next.datasetIds).toEqual(["a", "c"]);
      expect(next.relationships).toEqual([]); // both relationships touched "b"
      expect(next.positions).toEqual({ a: { x: 0, y: 0 }, c: { x: 2, y: 2 } });
      expect(next.fieldFormats).toEqual([{ datasetId: "a", column: "amount", format: "currency" }]); // b's own format is gone too
    });

    it("leaves an unrelated relationship intact when removing a different table", async () => {
      const mod = await freshModule();
      let model: SemanticModel = { datasetIds: ["a", "b", "c"], relationships: [], positions: {}, updatedAt: 0 };
      model = mod.addRelationship(model, {
        id: "r1",
        left: { datasetId: "a", column: "id" },
        right: { datasetId: "b", column: "a_id" },
        cardinality: "one-to-many",
      });
      const next = mod.removeTableFromModel(model, "c");
      expect(next.relationships).toHaveLength(1);
    });
  });

  describe("relationship mutators", () => {
    it("addRelationship/removeRelationship", async () => {
      const mod = await freshModule();
      const rel = { id: "r1", left: { datasetId: "a", column: "id" }, right: { datasetId: "b", column: "a_id" }, cardinality: "one-to-many" as const };
      let model = mod.addRelationship({ datasetIds: [], relationships: [], positions: {}, updatedAt: 0 }, rel);
      expect(model.relationships).toEqual([rel]);
      model = mod.removeRelationship(model, "r1");
      expect(model.relationships).toEqual([]);
    });

    it("updateRelationshipCardinality changes only the targeted relationship", async () => {
      const mod = await freshModule();
      const relA = { id: "r1", left: { datasetId: "a", column: "id" }, right: { datasetId: "b", column: "a_id" }, cardinality: "one-to-many" as const };
      const relB = { id: "r2", left: { datasetId: "a", column: "id2" }, right: { datasetId: "c", column: "a_id2" }, cardinality: "one-to-many" as const };
      let model = mod.addRelationship(mod.addRelationship({ datasetIds: [], relationships: [], positions: {}, updatedAt: 0 }, relA), relB);
      model = mod.updateRelationshipCardinality(model, "r1", "many-to-many");
      expect(model.relationships.find((r) => r.id === "r1")!.cardinality).toBe("many-to-many");
      expect(model.relationships.find((r) => r.id === "r2")!.cardinality).toBe("one-to-many");
    });

    it("acceptSuggestedRelationship clears the suggested flag without touching anything else", async () => {
      const mod = await freshModule();
      const rel = { id: "r1", left: { datasetId: "a", column: "id" }, right: { datasetId: "b", column: "a_id" }, cardinality: "one-to-many" as const, suggested: true };
      let model = mod.addRelationship({ datasetIds: [], relationships: [], positions: {}, updatedAt: 0 }, rel);
      model = mod.acceptSuggestedRelationship(model, "r1");
      expect(model.relationships[0].suggested).toBeUndefined();
      expect(model.relationships[0].cardinality).toBe("one-to-many");
    });
  });

  describe("updateTablePosition", () => {
    it("updates only the targeted table's position", async () => {
      const mod = await freshModule();
      const model = { datasetIds: ["a", "b"], relationships: [], positions: { a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }, updatedAt: 0 };
      const next = mod.updateTablePosition(model, "a", { x: 50, y: 60 });
      expect(next.positions).toEqual({ a: { x: 50, y: 60 }, b: { x: 1, y: 1 } });
    });
  });

  describe("newRelationshipId", () => {
    it("produces distinct ids", async () => {
      const mod = await freshModule();
      expect(mod.newRelationshipId()).not.toBe(mod.newRelationshipId());
    });
  });

  describe("measure mutators", () => {
    it("addMeasure/updateMeasure/removeMeasure", async () => {
      const mod = await freshModule();
      const base: SemanticModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 };
      let model = mod.addMeasure(base, { id: "m1", name: "Revenue", formula: "SUM(orders.amount)" });
      expect(model.measures).toEqual([{ id: "m1", name: "Revenue", formula: "SUM(orders.amount)" }]);
      model = mod.updateMeasure(model, "m1", { formula: "SUM(orders.amount) * 2" });
      expect(model.measures![0].formula).toBe("SUM(orders.amount) * 2");
      expect(model.measures![0].name).toBe("Revenue"); // untouched field survives a partial patch
      model = mod.removeMeasure(model, "m1");
      expect(model.measures).toEqual([]);
    });

    it("addMeasure/updateMeasure/removeMeasure work on a model with no measures field at all (a pre-measures saved model)", async () => {
      const mod = await freshModule();
      const legacyModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 } as SemanticModel;
      const withMeasure = mod.addMeasure(legacyModel, { id: "m1", name: "Count", formula: "COUNT(orders)" });
      expect(withMeasure.measures).toEqual([{ id: "m1", name: "Count", formula: "COUNT(orders)" }]);
      expect(mod.updateMeasure(legacyModel, "m1", { name: "x" }).measures).toEqual([]);
      expect(mod.removeMeasure(legacyModel, "m1").measures).toEqual([]);
    });
  });

  describe("newMeasureId", () => {
    it("produces distinct ids", async () => {
      const mod = await freshModule();
      expect(mod.newMeasureId()).not.toBe(mod.newMeasureId());
    });
  });

  describe("field format mutators", () => {
    it("setFieldFormat adds a new entry and clearFieldFormat removes it", async () => {
      const mod = await freshModule();
      const base: SemanticModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 };
      let model = mod.setFieldFormat(base, "orders", "amount", "currency");
      expect(model.fieldFormats).toEqual([{ datasetId: "orders", column: "amount", format: "currency" }]);
      model = mod.clearFieldFormat(model, "orders", "amount");
      expect(model.fieldFormats).toEqual([]);
    });

    it("setFieldFormat replaces an existing entry for the same {table, column} rather than duplicating it", async () => {
      const mod = await freshModule();
      const base: SemanticModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 };
      let model = mod.setFieldFormat(base, "orders", "amount", "currency");
      model = mod.setFieldFormat(model, "orders", "amount", "number");
      expect(model.fieldFormats).toEqual([{ datasetId: "orders", column: "amount", format: "number" }]);
    });

    it("setFieldFormat/clearFieldFormat only ever touch the exact {table, column} pair they're given", async () => {
      const mod = await freshModule();
      let model: SemanticModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 };
      model = mod.setFieldFormat(model, "orders", "amount", "currency");
      model = mod.setFieldFormat(model, "orders", "tax_rate", "percent");
      model = mod.setFieldFormat(model, "customers", "amount", "number"); // same column name, different table
      model = mod.clearFieldFormat(model, "orders", "amount");
      expect(model.fieldFormats).toEqual([
        { datasetId: "orders", column: "tax_rate", format: "percent" },
        { datasetId: "customers", column: "amount", format: "number" },
      ]);
    });

    it("stores an explicit 'none' rather than treating it as equivalent to clearing", async () => {
      const mod = await freshModule();
      const base: SemanticModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 };
      const model = mod.setFieldFormat(base, "orders", "amount", "none");
      expect(model.fieldFormats).toEqual([{ datasetId: "orders", column: "amount", format: "none" }]);
    });

    it("works on a model with no fieldFormats field at all (a pre-field-format saved model)", async () => {
      const mod = await freshModule();
      const legacyModel = { datasetIds: [], relationships: [], positions: {}, updatedAt: 0 } as SemanticModel;
      expect(mod.setFieldFormat(legacyModel, "orders", "amount", "currency").fieldFormats).toEqual([
        { datasetId: "orders", column: "amount", format: "currency" },
      ]);
      expect(mod.clearFieldFormat(legacyModel, "orders", "amount").fieldFormats).toEqual([]);
    });
  });
});
