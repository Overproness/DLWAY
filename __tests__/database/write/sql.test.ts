// The statements a write sends, for each engine: identifiers quoted, every value a parameter, chunked to what the engine accepts.

import { describe, it, expect } from "vitest";
import { chunk, deleteAllStatement, existingKeysStatement, insertStatement, keyRowsPerCheck, qualifiedName, quoteIdent, rowsPerStatement, upsertStatement } from "../../../lib/database/write/sql";

const target = { schema: "sales", name: "orders" };
const rows = [
  [1, "a", null],
  [2, "b", true],
];

describe("quoting", () => {
  it("quotes identifiers for each engine and doubles the quote character inside a name", () => {
    expect(quoteIdent("postgres", 'we"ird')).toBe('"we""ird"');
    expect(quoteIdent("mysql", "we`ird")).toBe("`we``ird`");
    expect(quoteIdent("mssql", "we]ird")).toBe("[we]]ird]");
    expect(qualifiedName("postgres", target)).toBe('"sales"."orders"');
    expect(qualifiedName("mysql", target)).toBe("`sales`.`orders`");
    expect(qualifiedName("mssql", { name: "t" })).toBe("[t]");
  });

  it("a hostile name can't break out of its quotes", () => {
    const statement = insertStatement("postgres", { schema: "s", name: 'x"; DROP TABLE users; --' }, ["a"], [[1]]);
    expect(statement.sql).toBe('INSERT INTO "s"."x""; DROP TABLE users; --" ("a") VALUES ($1)');
  });
});

describe("insertStatement", () => {
  it("puts every value in a parameter, numbered the engine's way", () => {
    const pg = insertStatement("postgres", target, ["id", "name", "note"], rows);
    expect(pg.sql).toBe('INSERT INTO "sales"."orders" ("id", "name", "note") VALUES ($1, $2, $3), ($4, $5, $6)');
    expect(pg.params).toEqual([1, "a", null, 2, "b", true]);
    expect(insertStatement("mysql", target, ["id", "name", "note"], rows).sql).toBe("INSERT INTO `sales`.`orders` (`id`, `name`, `note`) VALUES (?, ?, ?), (?, ?, ?)");
    expect(insertStatement("mssql", target, ["id", "name", "note"], rows).sql).toBe("INSERT INTO [sales].[orders] ([id], [name], [note]) VALUES (@p1, @p2, @p3), (@p4, @p5, @p6)");
  });

  it("never pastes a value into the text, however it looks", () => {
    const evil = "'; DELETE FROM orders; --";
    const statement = insertStatement("mysql", target, ["name"], [[evil]]);
    expect(statement.sql).not.toContain("DELETE");
    expect(statement.params).toEqual([evil]);
  });
});

describe("upsertStatement", () => {
  it("Postgres: ON CONFLICT on the key, updating the other columns", () => {
    expect(upsertStatement("postgres", target, ["id", "name"], ["id"], [[1, "a"]]).sql).toBe(
      'INSERT INTO "sales"."orders" ("id", "name") VALUES ($1, $2) ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name"',
    );
  });

  it("Postgres: with only key columns there is nothing to update, so a row that is there is left alone", () => {
    expect(upsertStatement("postgres", target, ["id"], ["id"], [[1]]).sql).toMatch(/ON CONFLICT \("id"\) DO NOTHING$/);
  });

  it("MySQL: ON DUPLICATE KEY UPDATE, and a harmless self-assignment when only keys are written", () => {
    expect(upsertStatement("mysql", target, ["id", "name"], ["id"], [[1, "a"]]).sql).toBe("INSERT INTO `sales`.`orders` (`id`, `name`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`)");
    expect(upsertStatement("mysql", target, ["id"], ["id"], [[1]]).sql).toMatch(/ON DUPLICATE KEY UPDATE `id` = `id`$/);
  });

  it("SQL Server: MERGE with HOLDLOCK on every key column", () => {
    const merge = upsertStatement("mssql", target, ["a", "b", "v"], ["a", "b"], [[1, 2, "x"]]).sql;
    expect(merge).toBe(
      "MERGE INTO [sales].[orders] WITH (HOLDLOCK) AS target USING (VALUES (@p1, @p2, @p3)) AS source ([a], [b], [v]) ON target.[a] = source.[a] AND target.[b] = source.[b] WHEN MATCHED THEN UPDATE SET target.[v] = source.[v] WHEN NOT MATCHED THEN INSERT ([a], [b], [v]) VALUES (source.[a], source.[b], source.[v]);",
    );
    expect(upsertStatement("mssql", target, ["a"], ["a"], [[1]]).sql).not.toContain("WHEN MATCHED");
  });
});

describe("the rest", () => {
  it("deletes every row with DELETE, which every engine can roll back (TRUNCATE can't be on MySQL)", () => {
    expect(deleteAllStatement("mysql", target)).toEqual({ sql: "DELETE FROM `sales`.`orders`", params: [] });
  });

  it("counts existing keys with an OR chain of parameters", () => {
    const statement = existingKeysStatement(
      "postgres",
      target,
      ["a", "b"],
      [
        [1, 2],
        [3, 4],
      ],
    );
    expect(statement.sql).toBe('SELECT COUNT(*) AS n FROM "sales"."orders" WHERE ("a" = $1 AND "b" = $2) OR ("a" = $3 AND "b" = $4)');
    expect(statement.params).toEqual([1, 2, 3, 4]);
  });

  it("keeps each statement within the engine's parameter limit", () => {
    expect(rowsPerStatement("mssql", 10)).toBe(200); // 2,000 parameters / 10 columns, under SQL Server's 2,100
    expect(rowsPerStatement("mssql", 1)).toBe(1000); // and its 1,000-row VALUES limit
    expect(rowsPerStatement("postgres", 100)).toBe(600);
    expect(rowsPerStatement("postgres", 100_000)).toBe(1); // a very wide table still goes one row at a time
    expect(keyRowsPerCheck("mssql", 2)).toBe(200);
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
