import { describe, it, expect } from "vitest";
import { compileJoinSql, compileUnionSql } from "../../../lib/dataHub/transform/compileMultiInputSql";

describe("compileJoinSql", () => {
  const keyPairs = [{ left: "id", right: "user_id" }];
  // No collisions between these two column sets — every strategy should produce the identical,
  // unsuffixed projection since resolveColumnName only ever kicks in on a real name clash.
  const leftColumns = ["id", "name"];
  const rightColumns = ["user_id", "email"];

  it("builds an inner join with an aliased ON clause and no suffixing when nothing collides", () => {
    const sql = compileJoinSql({
      leftSql: "left_q", rightSql: "right_q", keyPairs, joinType: "inner",
      leftColumns, rightColumns, columnConflictResolution: "suffix_both", manualRenames: {},
    });
    expect(sql).toBe(
      'SELECT _l."id" AS "id", _l."name" AS "name", _r."user_id" AS "user_id", _r."email" AS "email" ' +
      'FROM (left_q) AS _l INNER JOIN (right_q) AS _r ON _l."id" = _r."user_id" AND _l."id" <> \'\'',
    );
  });

  it("builds left/right/outer joins with the matching SQL keyword", () => {
    const base = { leftSql: "l", rightSql: "r", keyPairs, leftColumns, rightColumns, columnConflictResolution: "suffix_both" as const, manualRenames: {} };
    expect(compileJoinSql({ ...base, joinType: "left" })).toContain("LEFT JOIN");
    expect(compileJoinSql({ ...base, joinType: "right" })).toContain("RIGHT JOIN");
    expect(compileJoinSql({ ...base, joinType: "outer" })).toContain("FULL OUTER JOIN");
  });

  it("ANDs multiple key pairs together", () => {
    const sql = compileJoinSql({
      leftSql: "l", rightSql: "r", joinType: "inner",
      keyPairs: [{ left: "a", right: "x" }, { left: "b", right: "y" }],
      leftColumns: ["a", "b"], rightColumns: ["x", "y"],
      columnConflictResolution: "suffix_both", manualRenames: {},
    });
    expect(sql).toContain('_l."a" = _r."x" AND _l."a" <> \'\' AND _l."b" = _r."y" AND _l."b" <> \'\'');
  });

  it("returns null for an empty key pair list", () => {
    expect(compileJoinSql({
      leftSql: "l", rightSql: "r", keyPairs: [], joinType: "inner",
      leftColumns, rightColumns, columnConflictResolution: "suffix_both", manualRenames: {},
    })).toBeNull();
  });

  describe("column-conflict resolution, mirrors join.ts's resolveColumnName exactly", () => {
    // Both sides share "id" (the join key itself) and "note" (an unrelated collision) — a
    // realistic shape, since join keys very often share a name across both tables.
    const colliding = {
      leftSql: "l", rightSql: "r", joinType: "inner" as const,
      keyPairs: [{ left: "id", right: "id" }],
      leftColumns: ["id", "note", "amount"],
      rightColumns: ["id", "note", "status"],
    };

    it("suffix_both renames both colliding columns, leaves non-colliding ones alone", () => {
      const sql = compileJoinSql({ ...colliding, columnConflictResolution: "suffix_both", manualRenames: {} });
      expect(sql).toBe(
        'SELECT _l."id" AS "id_left", _l."note" AS "note_left", _l."amount" AS "amount", ' +
        '_r."id" AS "id_right", _r."note" AS "note_right", _r."status" AS "status" ' +
        'FROM (l) AS _l INNER JOIN (r) AS _r ON _l."id" = _r."id" AND _l."id" <> \'\'',
      );
    });

    it("prefer_left keeps the left column's bare name and drops the colliding right column", () => {
      const sql = compileJoinSql({ ...colliding, columnConflictResolution: "prefer_left", manualRenames: {} });
      expect(sql).toBe(
        'SELECT _l."id" AS "id", _l."note" AS "note", _l."amount" AS "amount", _r."status" AS "status" ' +
        'FROM (l) AS _l INNER JOIN (r) AS _r ON _l."id" = _r."id" AND _l."id" <> \'\'',
      );
    });

    it("prefer_right keeps the right column's bare name and drops the colliding left column", () => {
      const sql = compileJoinSql({ ...colliding, columnConflictResolution: "prefer_right", manualRenames: {} });
      expect(sql).toBe(
        'SELECT _l."amount" AS "amount", _r."id" AS "id", _r."note" AS "note", _r."status" AS "status" ' +
        'FROM (l) AS _l INNER JOIN (r) AS _r ON _l."id" = _r."id" AND _l."id" <> \'\'',
      );
    });

    it("manual uses the override name when one is set for a generated suffix key, falling back to the suffix otherwise", () => {
      const sql = compileJoinSql({
        ...colliding,
        columnConflictResolution: "manual",
        manualRenames: { id_left: "left_id" }, // note_left/note_right left unset — fall back to suffix
      });
      expect(sql).toBe(
        'SELECT _l."id" AS "left_id", _l."note" AS "note_left", _l."amount" AS "amount", ' +
        '_r."id" AS "id_right", _r."note" AS "note_right", _r."status" AS "status" ' +
        'FROM (l) AS _l INNER JOIN (r) AS _r ON _l."id" = _r."id" AND _l."id" <> \'\'',
      );
    });
  });

  describe("anti-joins", () => {
    const opts = {
      leftSql: "l", rightSql: "r",
      keyPairs: [{ left: "id", right: "id" }],
      leftColumns: ["id", "name"],
      rightColumns: ["id", "status"],
      columnConflictResolution: "suffix_both" as const,
      manualRenames: {},
    };

    it("anti_left projects real left columns plus NULL for every (conflict-resolved) right column", () => {
      const sql = compileJoinSql({ ...opts, joinType: "anti_left" });
      expect(sql).toBe(
        'SELECT _l."id" AS "id_left", _l."name" AS "name", NULL AS "id_right", NULL AS "status" ' +
        'FROM (l) AS _l WHERE NOT EXISTS (SELECT 1 FROM (r) AS _r WHERE _l."id" = _r."id" AND _l."id" <> \'\')',
      );
    });

    it("anti_right projects real right columns plus NULL for every (conflict-resolved) left column", () => {
      const sql = compileJoinSql({ ...opts, joinType: "anti_right" });
      expect(sql).toBe(
        'SELECT NULL AS "id_left", NULL AS "name", _r."id" AS "id_right", _r."status" AS "status" ' +
        'FROM (r) AS _r WHERE NOT EXISTS (SELECT 1 FROM (l) AS _l WHERE _l."id" = _r."id" AND _l."id" <> \'\')',
      );
    });

    it("anti_left with prefer_left drops the right-side NULL columns that would have collided", () => {
      const sql = compileJoinSql({ ...opts, joinType: "anti_left", columnConflictResolution: "prefer_left" });
      // "id" collides -> right's copy is dropped entirely (not even as NULL); "status" is untouched.
      expect(sql).toBe(
        'SELECT _l."id" AS "id", _l."name" AS "name", NULL AS "status" ' +
        'FROM (l) AS _l WHERE NOT EXISTS (SELECT 1 FROM (r) AS _r WHERE _l."id" = _r."id" AND _l."id" <> \'\')',
      );
    });
  });
});

describe("compileUnionSql", () => {
  it("by_name uses DuckDB's native UNION ALL BY NAME", () => {
    const sql = compileUnionSql({
      inputSql: ["a_q", "b_q"], columnAlignment: "by_name", schemaMismatchStrategy: "fill_null",
      inputColumns: [["a", "b"], ["a", "b"]],
    });
    expect(sql).toBe("(a_q) UNION ALL BY NAME (b_q)");
  });

  it("by_position uses plain UNION ALL", () => {
    const sql = compileUnionSql({
      inputSql: ["a_q", "b_q"], columnAlignment: "by_position", schemaMismatchStrategy: "fill_null",
      inputColumns: [["a", "b"], ["a", "b"]],
    });
    expect(sql).toBe("(a_q) UNION ALL (b_q)");
  });

  it("supports more than two inputs", () => {
    const sql = compileUnionSql({
      inputSql: ["a", "b", "c"], columnAlignment: "by_name", schemaMismatchStrategy: "fill_null",
      inputColumns: [["x"], ["x"], ["x"]],
    });
    expect(sql).toBe("(a) UNION ALL BY NAME (b) UNION ALL BY NAME (c)");
  });

  it("returns null for fewer than 2 inputs", () => {
    expect(compileUnionSql({ inputSql: ["only"], columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", inputColumns: [["x"]] })).toBeNull();
    expect(compileUnionSql({ inputSql: [], columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", inputColumns: [] })).toBeNull();
  });

  describe('schemaMismatchStrategy: "error"', () => {
    it("by_name folds normally when every input has exactly the same column set", () => {
      const sql = compileUnionSql({
        inputSql: ["a", "b"], columnAlignment: "by_name", schemaMismatchStrategy: "error",
        inputColumns: [["x", "y"], ["y", "x"]], // same set, different order — still a match
      });
      expect(sql).toBe("(a) UNION ALL BY NAME (b)");
    });

    it("by_name refuses to fold when an input is missing a column another input has", () => {
      const sql = compileUnionSql({
        inputSql: ["a", "b"], columnAlignment: "by_name", schemaMismatchStrategy: "error",
        inputColumns: [["x", "y"], ["x"]], // second input is missing "y"
      });
      expect(sql).toBeNull();
    });

    it("by_position folds normally when every input has the same column count", () => {
      const sql = compileUnionSql({
        inputSql: ["a", "b"], columnAlignment: "by_position", schemaMismatchStrategy: "error",
        inputColumns: [["x", "y"], ["p", "q"]],
      });
      expect(sql).toBe("(a) UNION ALL (b)");
    });

    it("by_position refuses to fold when column counts differ", () => {
      const sql = compileUnionSql({
        inputSql: ["a", "b"], columnAlignment: "by_position", schemaMismatchStrategy: "error",
        inputColumns: [["x", "y"], ["p"]],
      });
      expect(sql).toBeNull();
    });
  });
});
