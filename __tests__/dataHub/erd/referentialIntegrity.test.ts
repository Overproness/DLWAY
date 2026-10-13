import { describe, it, expect, vi } from "vitest";
import { checkReferentialIntegrity } from "../../../lib/dataHub/erd/referentialIntegrity";
import type { Relationship } from "../../../lib/dataHub/erd/semanticModel";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

/** `responses` is consumed one entry per real query.query() call, in order — needed now that
 *  one-to-one issues two real queries (forward, then reverse) that must be able to return
 *  different counts. A single-entry array still works for the one-query cases, reused on every
 *  call. */
function makeEngine(...responses: unknown[][][]): EngineHandle {
  let call = 0;
  const query = vi.fn(async (): Promise<EngineQueryResult> => {
    const rows = responses[Math.min(call, responses.length - 1)];
    call++;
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

const oneToMany: Relationship = {
  id: "r1",
  left: { datasetId: "customers", column: "customer_id" },
  right: { datasetId: "orders", column: "customer_id" },
  cardinality: "one-to-many",
};

describe("checkReferentialIntegrity", () => {
  it("reports a real orphan count via one query for one-to-many", async () => {
    const engine = makeEngine([[4]]);
    const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", oneToMany);
    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ relationshipId: "r1", orphanCount: 4, reverseOrphanCount: null });
  });

  it("checks the many side (right) against the one side (left), not the reverse", async () => {
    const engine = makeEngine([[0]]);
    await checkReferentialIntegrity(engine, "customers_t", "orders_t", oneToMany);
    const sql = (engine.query as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(sql).toContain("FROM (SELECT * FROM orders_t) r");
    expect(sql).toContain('SELECT "customer_id" FROM (SELECT * FROM customers_t)');
  });

  it("reports zero orphans cleanly", async () => {
    const engine = makeEngine([[0]]);
    const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", oneToMany);
    expect(result.orphanCount).toBe(0);
  });

  it("never runs a reverse check for one-to-many, a 'one' row with nothing referencing it is expected, not broken", async () => {
    const engine = makeEngine([[0]]);
    const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", oneToMany);
    expect(engine.query).toHaveBeenCalledTimes(1); // only the forward direction, ever
    expect(result.reverseOrphanCount).toBeNull();
  });

  it("skips many-to-many entirely, no FK direction to check, and no query issued", async () => {
    const engine = makeEngine([[999]]); // would be wrong if this ever got read
    const rel: Relationship = { ...oneToMany, cardinality: "many-to-many" };
    const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", rel);
    expect(engine.query).not.toHaveBeenCalled();
    expect(result).toEqual({ relationshipId: "r1", orphanCount: null, reverseOrphanCount: null });
  });

  describe("one-to-one, a genuine bidirectional check", () => {
    it("checks the forward direction (right not in left) the same as one-to-many", async () => {
      const engine = makeEngine([[2]], [[0]]);
      const rel: Relationship = { ...oneToMany, cardinality: "one-to-one" };
      const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", rel);
      expect(result.orphanCount).toBe(2);
    });

    it("also runs a real second query for the reverse direction (left not in right)", async () => {
      const engine = makeEngine([[2]], [[5]]);
      const rel: Relationship = { ...oneToMany, cardinality: "one-to-one" };
      const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", rel);
      expect(engine.query).toHaveBeenCalledTimes(2);
      expect(result.orphanCount).toBe(2);
      expect(result.reverseOrphanCount).toBe(5); // a genuinely DIFFERENT number from orphanCount, proving it's a real second check, not a copy
    });

    it("the reverse query checks left (customers) against right (orders), the mirror of the forward query", async () => {
      const engine = makeEngine([[0]], [[0]]);
      const rel: Relationship = { ...oneToMany, cardinality: "one-to-one" };
      await checkReferentialIntegrity(engine, "customers_t", "orders_t", rel);
      const calls = (engine.query as ReturnType<typeof vi.fn>).mock.calls;
      const forwardSql = calls[0][0] as string;
      const reverseSql = calls[1][0] as string;
      expect(forwardSql).toContain("FROM (SELECT * FROM orders_t) r"); // forward: orders (many/right) checked against customers (one/left)
      expect(forwardSql).toContain("SELECT \"customer_id\" FROM (SELECT * FROM customers_t)");
      expect(reverseSql).toContain("FROM (SELECT * FROM customers_t) r"); // reverse: customers (left) checked against orders (right)
      expect(reverseSql).toContain("SELECT \"customer_id\" FROM (SELECT * FROM orders_t)");
    });

    it("reports zero orphans in both directions cleanly for a genuinely clean 1:1 relationship", async () => {
      const engine = makeEngine([[0]], [[0]]);
      const rel: Relationship = { ...oneToMany, cardinality: "one-to-one" };
      const result = await checkReferentialIntegrity(engine, "customers_t", "orders_t", rel);
      expect(result).toEqual({ relationshipId: "r1", orphanCount: 0, reverseOrphanCount: 0 });
    });
  });
});
