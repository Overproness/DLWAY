import { describe, it, expect } from "vitest";
import {
  generateJsonExport,
  generateSqlDdl,
  generatePanderaSchema,
  generatePydanticModels,
  type ModelExportConfig,
  type ExportTable,
} from "../../../lib/dataHub/erd/modelExport";
import type { Relationship } from "../../../lib/dataHub/erd/semanticModel";

const customers: ExportTable = {
  datasetId: "d1",
  datasetName: "customers",
  columns: [
    { name: "customer_id", type: "int64" },
    { name: "name", type: "string" },
    { name: "signup_at", type: "datetime" },
  ],
};

const orders: ExportTable = {
  datasetId: "d2",
  datasetName: "orders",
  columns: [
    { name: "order_id", type: "int64" },
    { name: "customer_id", type: "int64" },
    { name: "amount", type: "float64" },
  ],
};

const rel: Relationship = {
  id: "r1",
  left: { datasetId: "d1", column: "customer_id" },
  right: { datasetId: "d2", column: "customer_id" },
  cardinality: "one-to-many",
};

function config(tables: ExportTable[], relationships: Relationship[] = [rel]): ModelExportConfig {
  return { tables, relationships };
}

describe("generateJsonExport", () => {
  it("produces valid JSON with resolved table names and constraint-derived nullability", () => {
    const customersWithConstraint: ExportTable = {
      ...customers,
      constraints: [{ id: "c1", kind: "not-null", column: "customer_id" }],
    };
    const json = generateJsonExport(config([customersWithConstraint, orders]));
    const parsed = JSON.parse(json);
    expect(parsed.tables).toHaveLength(2);
    const customerIdCol = parsed.tables[0].columns.find((c: { name: string }) => c.name === "customer_id");
    expect(customerIdCol.nullable).toBe(false);
    const nameCol = parsed.tables[0].columns.find((c: { name: string }) => c.name === "name");
    expect(nameCol.nullable).toBe(true);
    expect(parsed.relationships).toEqual([
      { left: { table: "customers", column: "customer_id" }, right: { table: "orders", column: "customer_id" }, cardinality: "one-to-many", suggested: false },
    ]);
  });

  it("includes min/max on a column with a saved range constraint", () => {
    const ordersWithRange: ExportTable = {
      ...orders,
      constraints: [{ id: "c1", kind: "range", column: "amount", min: 0, max: 10000 }],
    };
    const parsed = JSON.parse(generateJsonExport(config([customers, ordersWithRange])));
    const amountCol = parsed.tables[1].columns.find((c: { name: string }) => c.name === "amount");
    expect(amountCol.min).toBe(0);
    expect(amountCol.max).toBe(10000);
  });
});

describe("generateSqlDdl", () => {
  it("emits CREATE TABLE with correct types and a NOT NULL modifier from a saved constraint", () => {
    const customersWithConstraint: ExportTable = {
      ...customers,
      constraints: [{ id: "c1", kind: "not-null", column: "customer_id" }],
    };
    const sql = generateSqlDdl(config([customersWithConstraint, orders]));
    expect(sql).toContain('CREATE TABLE "customers" (');
    expect(sql).toContain('"customer_id" BIGINT NOT NULL');
    expect(sql).toContain('"name" VARCHAR');
    expect(sql).toContain('"signup_at" TIMESTAMP');
    expect(sql).toContain('"amount" DOUBLE');
  });

  it("emits an inline FOREIGN KEY table constraint on the 'many' (right) table, referencing the 'one' (left) table", () => {
    const sql = generateSqlDdl(config([customers, orders]));
    expect(sql).toContain('FOREIGN KEY ("customer_id") REFERENCES "customers"("customer_id")');
    expect(sql).not.toContain("ALTER TABLE");
  });

  it("auto-adds UNIQUE on a referenced ('left') column with no explicit unique constraint, since SQL requires one for a FOREIGN KEY target", () => {
    const sql = generateSqlDdl(config([customers, orders]));
    expect(sql).toContain('"customer_id" BIGINT UNIQUE');
  });

  it("doesn't duplicate UNIQUE when the referenced column already has an explicit Schema Editor unique constraint", () => {
    const customersWithUnique: ExportTable = { ...customers, constraints: [{ id: "c1", kind: "unique", column: "customer_id" }] };
    const sql = generateSqlDdl(config([customersWithUnique, orders]));
    expect(sql).toContain('"customer_id" BIGINT UNIQUE');
    expect(sql).not.toContain("UNIQUE UNIQUE");
  });

  it("doesn't add UNIQUE to a column never referenced by any emitted FK", () => {
    const sql = generateSqlDdl(config([customers, orders]));
    expect(sql).not.toMatch(/"name" VARCHAR UNIQUE/);
    expect(sql).not.toMatch(/"amount" DOUBLE UNIQUE/);
  });

  it("creates the 'one' (referenced) table before the 'many' (referencing) table, regardless of input order", () => {
    // orders (the "many" side) listed FIRST in the input — the DDL must still create customers
    // before orders, since orders' inline FK constraint references customers.
    const sql = generateSqlDdl(config([orders, customers]));
    expect(sql.indexOf('CREATE TABLE "customers"')).toBeLessThan(sql.indexOf('CREATE TABLE "orders"'));
  });

  it("emits a comment, not a FOREIGN KEY, for a many-to-many relationship", () => {
    const m2m: Relationship = { ...rel, cardinality: "many-to-many" };
    const sql = generateSqlDdl(config([customers, orders], [m2m]));
    expect(sql).not.toContain("FOREIGN KEY");
    expect(sql).toContain("many-to-many, no single FK direction");
  });

  it("defers a relationship to a disclosing comment when its 'one' side can't be placed before its 'many' side (a cycle)", () => {
    // Two relationships pointing at each other's tables -> no valid topological order exists.
    const cyclic: Relationship[] = [
      { id: "r1", left: { datasetId: "d1", column: "customer_id" }, right: { datasetId: "d2", column: "customer_id" }, cardinality: "one-to-many" },
      { id: "r2", left: { datasetId: "d2", column: "order_id" }, right: { datasetId: "d1", column: "last_order_id" }, cardinality: "one-to-many" },
    ];
    const customersWithFk: ExportTable = { ...customers, columns: [...customers.columns, { name: "last_order_id", type: "int64" }] };
    const sql = generateSqlDdl(config([customersWithFk, orders], cyclic));
    // At most one of the two can be a real inline FK (whichever table ends up created second);
    // the other must be disclosed as a comment, never silently dropped. Matches only a real
    // inline constraint LINE (indented "FOREIGN KEY ("), not the phrase inside the disclosing
    // comment itself, which also contains the words "FOREIGN KEY".
    const realFkCount = (sql.match(/^\s+FOREIGN KEY \(/gm) ?? []).length;
    const commentCount = (sql.match(/not emitted as a FOREIGN KEY/g) ?? []).length;
    expect(realFkCount + commentCount).toBe(2);
    expect(commentCount).toBeGreaterThanOrEqual(1);
  });
});

describe("generatePanderaSchema", () => {
  it("emits a DataFrameSchema per table with correct dtypes", () => {
    const py = generatePanderaSchema(config([customers, orders]));
    expect(py).toContain("import pandera.pandas as pa");
    expect(py).toContain("customers_schema = pa.DataFrameSchema({");
    expect(py).toContain('"customer_id": pa.Column("int64", nullable=True),');
    expect(py).toContain('"signup_at": pa.Column("datetime64[ns]", nullable=True),');
  });

  it("sets nullable=False for a not-null constrained column", () => {
    const withConstraint: ExportTable = { ...customers, constraints: [{ id: "c1", kind: "not-null", column: "customer_id" }] };
    const py = generatePanderaSchema(config([withConstraint]));
    expect(py).toContain('"customer_id": pa.Column("int64", nullable=False),');
  });

  it("adds a real Check.in_range for a min+max range constraint", () => {
    const withRange: ExportTable = { ...orders, constraints: [{ id: "c1", kind: "range", column: "amount", min: 0, max: 10000 }] };
    const py = generatePanderaSchema(config([withRange]));
    expect(py).toContain('checks=[pa.Check.in_range(0, 10000)]');
  });

  it("uses Check.ge / Check.le for a one-sided range constraint", () => {
    const geOnly: ExportTable = { ...orders, constraints: [{ id: "c1", kind: "range", column: "amount", min: 0 }] };
    expect(generatePanderaSchema(config([geOnly]))).toContain("checks=[pa.Check.ge(0)]");
    const leOnly: ExportTable = { ...orders, constraints: [{ id: "c1", kind: "range", column: "amount", max: 100 }] };
    expect(generatePanderaSchema(config([leOnly]))).toContain("checks=[pa.Check.le(100)]");
  });

  it("does not emit anything for a unique constraint (deliberately unmapped)", () => {
    const withUnique: ExportTable = { ...customers, constraints: [{ id: "c1", kind: "unique", column: "customer_id" }] };
    const py = generatePanderaSchema(config([withUnique]));
    expect(py).not.toContain("unique");
  });
});

describe("generatePydanticModels", () => {
  it("emits a BaseModel per table with correct types, Optional by default", () => {
    const py = generatePydanticModels(config([customers, orders]));
    expect(py).toContain("class Customers(BaseModel):");
    expect(py).toContain("class Orders(BaseModel):");
    expect(py).toContain("customer_id: Optional[int] = Field(default=None)");
    expect(py).toContain("name: Optional[str] = Field(default=None)");
    expect(py).toContain("signup_at: Optional[datetime] = Field(default=None)");
  });

  it("drops Optional for a not-null constrained column", () => {
    const withConstraint: ExportTable = { ...customers, constraints: [{ id: "c1", kind: "not-null", column: "customer_id" }] };
    const py = generatePydanticModels(config([withConstraint]));
    expect(py).toContain("customer_id: int\n");
  });

  it("adds Field(ge=..., le=...) for a range constraint, combined with a default when nullable", () => {
    const withRange: ExportTable = { ...orders, constraints: [{ id: "c1", kind: "range", column: "amount", min: 0, max: 10000 }] };
    const py = generatePydanticModels(config([withRange]));
    expect(py).toContain("amount: Optional[float] = Field(default=None, ge=0, le=10000)");
  });

  it("sanitizes a non-identifier column name into a valid Python field name", () => {
    const weird: ExportTable = { datasetId: "d3", datasetName: "weird table!", columns: [{ name: "customer id", type: "string" }] };
    const py = generatePydanticModels(config([weird]));
    expect(py).toContain("class WeirdTable(BaseModel):");
    expect(py).toContain("customer_id: Optional[str] = Field(default=None)");
  });
});
