import { describe, it, expect, vi } from "vitest";
import {
  looksLikeKeyName,
  findNameMatchCandidates,
  detectRelationshipSuggestions,
  type TableColumns,
} from "../../../lib/dataHub/erd/detectRelations";
import type { Relationship } from "../../../lib/dataHub/erd/semanticModel";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

function makeEngine(responses: unknown[][][]): EngineHandle {
  let call = 0;
  const query = vi.fn(async (): Promise<EngineQueryResult> => {
    const rows = responses[call++] ?? [[0, 0, 0, 0]];
    return { columns: [], rowCount: rows.length, rows };
  });
  return {
    query,
    queryArrow: vi.fn(),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => new Uint8Array()),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
}

describe("looksLikeKeyName", () => {
  it("matches id/key/uuid/guid suffixes", () => {
    expect(looksLikeKeyName("customer_id")).toBe(true);
    expect(looksLikeKeyName("id")).toBe(true);
    expect(looksLikeKeyName("api_key")).toBe(true);
    expect(looksLikeKeyName("session_uuid")).toBe(true);
    expect(looksLikeKeyName("name")).toBe(false);
    expect(looksLikeKeyName("amount")).toBe(false);
  });
});

describe("findNameMatchCandidates", () => {
  const customers: TableColumns = { datasetId: "d1", datasetName: "customers", columns: ["customer_id", "name"] };
  const orders: TableColumns = { datasetId: "d2", datasetName: "orders", columns: ["order_id", "customer_id", "amount"] };

  it("matches an exact key-shaped column name shared by both tables", () => {
    const candidates = findNameMatchCandidates([customers, orders]);
    expect(candidates).toContainEqual({ datasetIdA: "d1", colA: "customer_id", datasetIdB: "d2", colB: "customer_id" });
  });

  it("matches the '<table>_id' convention against a bare 'id' column", () => {
    const customersWithBareId: TableColumns = { datasetId: "d1", datasetName: "customers", columns: ["id", "name"] };
    const candidates = findNameMatchCandidates([customersWithBareId, orders]);
    expect(candidates).toContainEqual({ datasetIdA: "d1", colA: "id", datasetIdB: "d2", colB: "customer_id" });
  });

  it("does not match two bare 'id' columns against each other (too generic)", () => {
    const a: TableColumns = { datasetId: "d1", datasetName: "widgets", columns: ["id", "x"] };
    const b: TableColumns = { datasetId: "d2", datasetName: "gadgets", columns: ["id", "y"] };
    expect(findNameMatchCandidates([a, b])).toEqual([]);
  });

  it("produces no candidates when nothing looks related", () => {
    const products: TableColumns = { datasetId: "d1", datasetName: "products", columns: ["name", "price"] };
    const reviews: TableColumns = { datasetId: "d2", datasetName: "reviews", columns: ["text", "rating"] };
    expect(findNameMatchCandidates([products, reviews])).toEqual([]);
  });

  it("never matches a table against itself and checks each pair once", () => {
    const candidates = findNameMatchCandidates([customers, orders]);
    // Exactly one candidate from this fixture (customer_id exact match); no duplicates from
    // checking the pair in both directions.
    expect(candidates).toHaveLength(1);
  });
});

describe("detectRelationshipSuggestions", () => {
  const customers: TableColumns = { datasetId: "d1", datasetName: "customers", columns: ["customer_id", "name"] };
  const orders: TableColumns = { datasetId: "d2", datasetName: "orders", columns: ["order_id", "customer_id", "amount"] };
  const tableSql = { d1: "customers_t", d2: "orders_t" };

  it("suggests a real relationship when containment clears the threshold, with correct direction", async () => {
    // customers: 3 rows, 3 distinct customer_id -> uniqueRatio 1.0 (a real key: "one" side).
    // orders: 10 rows, 3 distinct customer_id (each customer placed several orders) -> uniqueRatio
    // 0.3 ("many" side). All 3 of orders' distinct customer_ids are real customers (b_in_a=3 of 3)
    // -> containment 1.0, clears the threshold -> customers is left(one), orders is right(many).
    const engine = makeEngine([[[3, 3, 10, 3, 3, 3]]]);
    const result = await detectRelationshipSuggestions(engine, [customers, orders], tableSql, []);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      left: { datasetId: "d1", column: "customer_id" },
      right: { datasetId: "d2", column: "customer_id" },
      cardinality: "one-to-many",
      suggested: true,
    });
  });

  it("drops a candidate whose containment never clears the threshold", async () => {
    // Same uniqueness shape as above (customers is the "one" side), but only 1 of orders' 3
    // distinct customer_ids is a real customer -> containment 1/3, well below the threshold.
    const engine = makeEngine([[[3, 3, 10, 3, 3, 1]]]);
    const result = await detectRelationshipSuggestions(engine, [customers, orders], tableSql, []);
    expect(result).toEqual([]);
  });

  it("drops an ambiguous candidate where both sides have equal uniqueness (a genuine 1:1 shape)", async () => {
    // 3 rows and 3 distinct values on both sides -> uniqueRatio 1.0 = 1.0, no basis to pick a
    // direction; the candidate is dropped rather than guessed.
    const engine = makeEngine([[[3, 3, 3, 3, 3, 3]]]);
    const result = await detectRelationshipSuggestions(engine, [customers, orders], tableSql, []);
    expect(result).toEqual([]);
  });

  it("skips a candidate that already has an equivalent relationship", async () => {
    const engine = makeEngine([[[3, 3, 10, 3, 3, 3]]]);
    const existing: Relationship[] = [
      {
        id: "r1",
        left: { datasetId: "d1", column: "customer_id" },
        right: { datasetId: "d2", column: "customer_id" },
        cardinality: "one-to-many",
      },
    ];
    const result = await detectRelationshipSuggestions(engine, [customers, orders], tableSql, existing);
    expect(result).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("caps the number of real queries issued at MAX_SUGGESTION_CANDIDATES", async () => {
    // Build 10 tables, each pair sharing one exact key-shaped column name -> 45 name-match
    // candidates (10 choose 2), well above the 30-candidate cap.
    const tables: TableColumns[] = Array.from({ length: 10 }, (_, i) => ({
      datasetId: `d${i}`,
      datasetName: `table${i}`,
      columns: ["shared_key", `col${i}`],
    }));
    const sqlByDataset = Object.fromEntries(tables.map((t) => [t.datasetId, `${t.datasetId}_t`]));
    const engine = makeEngine(Array.from({ length: 45 }, () => [[0, 0, 0, 0, 0, 0]])); // no real overlap either way
    await detectRelationshipSuggestions(engine, tables, sqlByDataset, []);
    expect((engine.query as ReturnType<typeof vi.fn>).mock.calls.length).toBeLessThanOrEqual(30);
  });

  it("skips a candidate whose table isn't in tableSqlByDatasetId", async () => {
    const engine = makeEngine([]);
    const result = await detectRelationshipSuggestions(engine, [customers, orders], { d1: "customers_t" }, []);
    expect(result).toEqual([]);
    expect(engine.query).not.toHaveBeenCalled();
  });
});
