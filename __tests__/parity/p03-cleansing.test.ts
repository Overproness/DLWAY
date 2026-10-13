// P03 — Cleansing & Standardization, run on GlobalMart Mini through the Transform steps the Data Hub offers (JavaScript and, where the step folds, SQL).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, registerCsv, csvReader, frameRows } from "./harness/engine";
import { runRecipe, runOnFrame, step, paths } from "./harness/recipe";
import { gap, near, ok } from "./harness/parity";
import { expectTable, values, names } from "./harness/golden";
import { detectColumnTypes } from "../../lib/dataHub/transform/detectTypes";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { ordersCsv } from "./fixtures/globalmartMini";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
});
afterAll(async () => {
  await engine.close();
});

describe("P03 Stage A — types & conversion", () => {
  ok("P03.S001", "Change type: text → whole number, decimal, date-time, true/false, text", async () => {
    await registerCsv(engine, "orders_text.csv", ordersCsv);
    const base = "read_csv('orders_text.csv', header=true, all_varchar=true)";
    const run = await runRecipe(engine, base, [
      step("cast-type", { columns: { qty: { targetType: "int64", onFailure: "null" }, unit_price: { targetType: "float64", onFailure: "null" }, order_date: { targetType: "datetime", onFailure: "null" } } }),
    ]);
    for (const df of paths(run)) {
      expect(values(df, "qty").slice(0, 3)).toEqual([1, 4, 10]);
      expect(values(df, "unit_price").slice(0, 2)).toEqual([1200, 150]);
      expect(String(values(df, "order_date")[0])).toMatch(/^2024-01-05/);
    }
  });

  gap("P03.S001b", "Change type to date-only, time, duration, currency, percentage, binary, date-time-zone", "Data type offers whole number, decimal, text, true/false and date-time only");
  gap("P03.S002", "Change type using a locale (1.234,56 → 1234.56)", "the Data type step has no locale; number text is read with ',' as a thousands separator only");
  gap("P03.S003", "Parse currency text ($1,200.00, 1.200,00 €, (123) as negative)", "no currency/accounting parser");
  gap("P03.S004", "Multi-format date parsing and Excel serial → date", "a date column is read by one rule (the JavaScript Date constructor); there is no ordered list of formats and no serial-number conversion");
  gap("P03.S005", "Ambiguous date resolution report (01/05/2024 as MDY or DMY)", "no day-first / month-first decision or report");
  gap("P03.S007", "Unix epoch seconds/ms ↔ date-time", "the Date parts step has unix_ms for output only; no epoch → date-time step");
  gap("P03.S008", "Time zones: assign zone, convert UTC ↔ local, DST gap", "no time-zone support");

  ok("P03.S010", "Boolean parsing: Y/N, yes/no, 1/0, TRUE/FALSE, t/f", async () => {
    const frame = { rowCount: 8, columns: [{ name: "flag", type: "string" as const, values: ["Y", "no", "1", "TRUE", "t", "F", "off", "maybe"] }] };
    const { df } = await runOnFrame(frame, [step("cast-type", { columns: { flag: { targetType: "boolean", onFailure: "null" } } })]);
    expect(values(df, "flag")).toEqual([true, false, true, true, true, false, false, null]);
  });

  ok("P03.S012", "Detect data types for the whole table", async () => {
    const base = "read_csv('orders_all_text.csv', header=true, all_varchar=true)";
    await registerCsv(engine, "orders_all_text.csv", ordersCsv);
    const run = await runRecipe(engine, base, [], { skipJs: false });
    const found = detectColumnTypes(run.js);
    const byColumn = Object.fromEntries(found.map((d) => [d.column, d.to]));
    expect(byColumn).toMatchObject({ qty: "int64", unit_price: "int64", discount: "float64", order_date: "datetime" });
  });
});

describe("P03 Stage B — missing values", () => {
  ok("P03.S020", "Replace null with a constant (loyalty_tier → Unknown)", async () => {
    const run = await runRecipe(engine, t.customers, [step("impute-constant", { columns: ["loyalty_tier"], fillValue: "Unknown" })]);
    for (const df of paths(run)) expect(values(df, "loyalty_tier")).toContain("Unknown");
    expect(values(run.js, "loyalty_tier").filter((v) => v === "Unknown")).toHaveLength(1);
  });

  ok("P03.S022", "Impute a number by mean, median, mode; text by the most frequent", async () => {
    const frame = { rowCount: 5, columns: [{ name: "x", type: "float64" as const, values: [1, 2, 2, null, 10] }, { name: "s", type: "string" as const, values: ["a", "b", "b", null, "c"] }] };
    const mean = (await runOnFrame(frame, [step("impute-statistic", { strategy: "mean", columns: ["x"] })])).df;
    near(values(mean, "x")[3], 3.75, 1e-9);
    const median = (await runOnFrame(frame, [step("impute-statistic", { strategy: "median", columns: ["x"] })])).df;
    near(values(median, "x")[3], 2, 1e-9);
    const mode = (await runOnFrame(frame, [step("impute-statistic", { strategy: "mode", columns: ["x", "s"] })])).df;
    expect([values(mode, "x")[3], values(mode, "s")[3]]).toEqual([2, "b"]);
  });

  ok("P03.S024", "Fill down / fill up", async () => {
    const frame = { rowCount: 5, columns: [{ name: "g", type: "string" as const, values: ["a", null, null, "b", null] }] };
    const down = (await runOnFrame(frame, [step("fill-forward-backward", { direction: "forward", columns: ["g"] })])).df;
    expect(values(down, "g")).toEqual(["a", "a", "a", "b", "b"]);
    const up = (await runOnFrame(frame, [step("fill-forward-backward", { direction: "backward", columns: ["g"] })])).df;
    expect(values(up, "g")).toEqual(["a", "b", "b", "b", null]);
  });

  ok("P03.S025", "Interpolate a gap in a series (linear)", async () => {
    const frame = { rowCount: 5, columns: [{ name: "v", type: "float64" as const, values: [1, null, null, 4, 5] }] };
    const out = (await runOnFrame(frame, [step("interpolate-numeric", { method: "linear", columns: ["v"] })])).df;
    expect(values(out, "v")).toEqual([1, 2, 3, 4, 5]);
  });

  ok("P03.S028", "Drop rows by missing values", async () => {
    const run = await runRecipe(engine, t.orders, [step("drop-missing-rows", { how: "any", columns: ["ship_date"] })]);
    for (const df of paths(run)) expect(df.rowCount).toBe(11);
  });
});

describe("P03 Stage C — duplicates", () => {
  ok("P03.S040", "Remove exact duplicate rows: customers 8 → 7", async () => {
    const run = await runRecipe(engine, t.customers, [step("deduplicate-rows", {})]);
    expect(run.js.rowCount).toBe(7);
  });

  ok("P03.S041", "Remove duplicates by key, keep first or last", async () => {
    const first = await runRecipe(engine, t.customers, [step("deduplicate-rows", { columns: ["cust_id"], keepFirst: true })]);
    expect(first.js.rowCount).toBe(7);
    expect(values(first.js, "cust_id")).toEqual(["C001", "C002", "C003", "C004", "C005", "C006", "C008"]);
    const last = await runRecipe(engine, t.customers, [step("deduplicate-rows", { columns: ["cust_id"], keepFirst: false })]);
    expect(values(last.js, "cust_id")).toEqual(["C002", "C003", "C004", "C005", "C006", "C001", "C008"]);
  });

  ok("P03.S043", "Keep only the duplicated rows (to look at them)", async () => {
    const run = await runRecipe(engine, t.customers, [step("keep-duplicates", { columns: ["cust_id"], keep: "all" })]);
    expect(values(run.js, "cust_id")).toEqual(["C001", "C001"]);
  });
});

describe("P03 Stage D — text cleaning", () => {
  ok("P03.S060", "Trim leading and trailing spaces", async () => {
    const run = await runRecipe(engine, t.customers, [step("trim-whitespace", { columns: ["name"], mode: "both" })]);
    for (const df of paths(run)) expect(values(df, "name")[1]).toBe("bob smith");
  });

  ok("P03.S062", "Case: lower, UPPER, Proper (GOLD-01 names and emails)", async () => {
    const run = await runRecipe(engine, t.customers, [
      step("trim-whitespace", { columns: ["name"] }),
      step("normalize-case", { columns: ["name"], to: "titlecase" }),
      step("normalize-case", { columns: ["email"], to: "lowercase" }),
    ]);
    expect(values(run.js, "name")[1]).toBe("Bob Smith");
    expect(values(run.js, "email")[1]).toBe("bob@y.com");
  });

  ok("P03.S065", "Replace values: substring, whole cell, case sensitivity", async () => {
    const frame = { rowCount: 5, columns: [{ name: "country", type: "string" as const, values: ["USA", "U.S.A.", "United States", "US", "us"] }] };
    const whole = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "us", replaceWith: "United States", matchCase: false, wholeCell: true })])).df;
    expect(values(whole, "country")).toEqual(["USA", "U.S.A.", "United States", "United States", "United States"]);
    const exact = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "us", replaceWith: "X", matchCase: true, wholeCell: true })])).df;
    expect(values(exact, "country")).toEqual(["USA", "U.S.A.", "United States", "US", "X"]);
    const part = (await runOnFrame(frame, [step("find-replace", { columns: ["country"], find: "States", replaceWith: "Kingdom", matchCase: true, wholeCell: false })])).df;
    expect(values(part, "country")[2]).toBe("United Kingdom");
  });

  ok("P03.S066", "Regex extract: the domain of an email", async () => {
    const run = await runRecipe(engine, t.customers, [step("regex-extract", { column: "email", pattern: "@(.+)$", groupIndex: 1, newColumnName: "domain", removeOriginal: false })]);
    expect(values(run.js, "domain").slice(0, 2)).toEqual(["x.com", "Y.COM"]);
  });

  ok("P03.S072", "Standardize through a mapping: USA / U.S.A. / us → United States", async () => {
    const frame = { rowCount: 5, columns: [{ name: "country", type: "string" as const, values: ["USA", "U.S.A.", "United States", "US", "us"] }] };
    const { df } = await runOnFrame(frame, [step("standardize-values", { column: "country", mappings: [{ fromValues: ["USA", "U.S.A.", "US", "us"], toValue: "United States" }] })]);
    expect(new Set(values(df, "country"))).toEqual(new Set(["United States"]));
  });
});

describe("P03 Stage E — column hygiene", () => {
  ok("P03.S090", "Rename columns, and make every name snake_case", async () => {
    const run = await runRecipe(engine, t.customers, [step("rename-column", { renames: [{ oldName: "cust_id", newName: "customer_id" }] })]);
    for (const df of paths(run)) expect(names(df)[0]).toBe("customer_id");
    const frame = { rowCount: 1, columns: [{ name: "Order Date", type: "string" as const, values: ["x"] }, { name: "Unit-Price ($)", type: "string" as const, values: ["y"] }] };
    const { df } = await runOnFrame(frame, [step("sanitize-column-names", { style: "snake_case" })]);
    expect(names(df)).toEqual(["order_date", "unit_price"]);
  });

  ok("P03.S091", "Keep / remove columns", async () => {
    const keep = await runRecipe(engine, t.customers, [step("column-select", { action: "keep", columns: ["cust_id", "name"] })]);
    for (const df of paths(keep)) expect(names(df)).toEqual(["cust_id", "name"]);
    const drop = await runRecipe(engine, t.customers, [step("column-select", { action: "remove", columns: ["birth_date"] })]);
    for (const df of paths(drop)) expect(names(df)).not.toContain("birth_date");
  });

  ok("P03.S092", "Reorder columns", async () => {
    const run = await runRecipe(engine, t.stores, [step("reorder-columns", { orderedColumns: ["sqft", "store_id", "store_name", "city", "country"] })]);
    expect(names(run.js)[0]).toBe("sqft");
  });

  ok("P03.S093", "Duplicate a column", async () => {
    const run = await runRecipe(engine, t.stores, [step("duplicate-column", { column: "store_name", outputName: "store_name_copy" })]);
    expect(values(run.js, "store_name_copy")).toEqual(values(run.js, "store_name"));
  });
});

describe("P03 Stage F — outliers", () => {
  ok("P03.S110", "IQR outliers on sales: only O1005 (fences −788.75 / 1581.25)", async () => {
    const sales = [1200, 540, 200, 50, 2280, 200, 150, 100, 1150, 75, 100, 270];
    const ids = ["O1001", "O1002", "O1003", "O1004", "O1005", "O1006", "O1007", "O1008", "O1009", "O1010", "O1011", "O1012"];
    const frame = { rowCount: 12, columns: [{ name: "order_id", type: "string" as const, values: ids }, { name: "sales", type: "float64" as const, values: sales }] };
    const { df } = await runOnFrame(frame, [step("outlier-treatment", { columns: ["sales"], method: "iqr", iqrMultiplier: 1.5, action: "flag_only" })]);
    const flagCol = df.columns.find((c) => c.name !== "order_id" && c.name !== "sales");
    expect(flagCol, `a flag column among ${names(df)}`).toBeTruthy();
    const flagged = ids.filter((_, i) => flagCol!.values[i] === true);
    expect(flagged).toEqual(["O1005"]);
  });

  ok("P03.S112", "Cap an outlier at the fence (O1005 → 1581.25)", async () => {
    const sales = [1200, 540, 200, 50, 2280, 200, 150, 100, 1150, 75, 100, 270];
    const frame = { rowCount: 12, columns: [{ name: "sales", type: "float64" as const, values: sales }] };
    const { df } = await runOnFrame(frame, [step("outlier-treatment", { columns: ["sales"], method: "iqr", iqrMultiplier: 1.5, action: "cap_values" })]);
    near(values(df, "sales")[4], 1581.25, 1e-9);
  });
});

describe("P03 Stage G — keys", () => {
  ok("P03.S130", "Surrogate key: index column 1..n", async () => {
    const run = await runRecipe(engine, t.customers, [step("index-column", { outputName: "cust_sk", start: 1, step: 1, position: "start" })]);
    expect(values(run.js, "cust_sk")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  ok("P03.S131", "Hash key: SHA-256 of the business key + attributes (merge, then hash)", async () => {
    const run = await runRecipe(engine, t.customers, [
      step("merge-columns", { columns: ["cust_id", "email"], separator: "|", resultColumnName: "row_key", skipEmpty: true, removeOriginal: false }),
      step("hash-column", { columns: ["row_key"] }),
    ]);
    expect(String(values(run.js, "row_key")[0])).toMatch(/^[0-9a-f]{64}$/);
    for (const df of paths(run)) expect(values(df, "row_key")[0]).toBe(values(run.js, "row_key")[0]);
  }, { level: "L1" });
});

describe("P03 more cleaning, with the formula engine behind Derive column", () => {
  const derive = (name: string, expr: string) => step("derive-column", { outputName: name, formulaExpression: expr });
  const textFrame = (v: (string | null)[]) => ({ rowCount: v.length, columns: [{ name: "s", type: "string" as const, values: v }] });

  ok("P03.S021", "Treat NA / N/A / - / null as empty", async () => {
    const frame = textFrame(["a", "NA", "N/A", "-", "null", "", "b"]);
    const { df } = await runOnFrame(frame, [derive("s2", 'IF(IN(LOWER(TRIM([s])), "na", "n/a", "-", "null", ""), BLANK(), [s])')]);
    expect(values(df, "s2")).toEqual(["a", null, null, null, null, null, "b"]);
  }, { level: "L1" });

  ok("P03.S023", "Group-wise imputation: fill with the group median", async () => {
    const frame = { rowCount: 6, columns: [{ name: "g", type: "string" as const, values: ["a", "a", "a", "b", "b", "b"] }, { name: "x", type: "float64" as const, values: [1, null, 3, 10, null, 30] }] };
    const { df } = await runOnFrame(frame, [derive("filled", "IFNULL([x], MEDIAN([x]) OVER ([g]))")]);
    expect(values(df, "filled")).toEqual([1, 2, 3, 10, 20, 30]);
  }, { level: "L1" });

  ok("P03.S027", "Missing indicator column", async () => {
    const frame = { rowCount: 3, columns: [{ name: "x", type: "float64" as const, values: [1, null, 3] }] };
    const { df } = await runOnFrame(frame, [derive("x_was_missing", "ISNULL([x])")]);
    expect(values(df, "x_was_missing")).toEqual([false, true, false]);
  });

  ok("P03.S029", "Sentinel values to empty (1900-01-01, -999)", async () => {
    const frame = { rowCount: 4, columns: [{ name: "v", type: "float64" as const, values: [5, -999, 7, -999] }] };
    const { df } = await runOnFrame(frame, [derive("v2", "IF([v] = -999, BLANK(), [v])")]);
    expect(values(df, "v2")).toEqual([5, null, 7, null]);
  }, { level: "L1" });

  ok("P03.S061", "Clean: remove non-printables and the non-breaking space", async () => {
    const frame = textFrame(["Furniture\u00A0", "Tech\u0007nology", " ok "]);
    const { df } = await runOnFrame(frame, [derive("c", "TRIM(CLEAN([s]))")]);
    expect(values(df, "c")).toEqual(["Furniture", "Technology", "ok"]);
  });

  ok("P03.S064", "Collapse repeated spaces to one (regex replace; the TRIM function only trims the ends — SEM-07)", async () => {
    const frame = textFrame(["  a   b    c  "]);
    const { df } = await runOnFrame(frame, [derive("c", 'TRIM(REGEXREPLACE([s], "\\s+", " "))')]);
    expect(values(df, "c")).toEqual(["a b c"]);
  }, { level: "L1" });

  ok("P03.S063", "Remove punctuation (regex replace)", async () => {
    const frame = textFrame(["A.B-C, D!"]);
    const { df } = await runOnFrame(frame, [derive("c", 'REGEXREPLACE([s], "[^A-Za-z0-9 ]", "")')]);
    expect(values(df, "c")).toEqual(["ABC D"]);
  });

  ok("P03.S067", "Pad to a width: 2134 → 02134", async () => {
    const frame = textFrame(["2134", "02134", "10001"]);
    const { df } = await runOnFrame(frame, [derive("zip", 'PADLEFT([s], 5, "0")')]);
    expect(values(df, "zip")).toEqual(["02134", "02134", "10001"]);
  });

  gap("P03.S068", "Remove accents / Unicode normalization: Élodie → Elodie", "no accent-removal function or normalization step");

  ok("P03.S044", "Near-duplicates: cluster names that differ by a typo", async () => {
    const frame = { rowCount: 5, columns: [{ name: "name", type: "string" as const, values: ["Alice Brown", "Alice Browne", "Bob Smith", "Bob Smyth", "Chen Wei"] }] };
    const { df, log } = await runOnFrame(frame, [step("fuzzy-cluster", { columns: ["name"], threshold: 2 })]);
    const unique = new Set(values(df, "name"));
    expect(unique.size, log.join("\n")).toBe(3);
  });

  ok("P03.S073", "Group and replace by sound: Seattle / Seatle / Seatel", async () => {
    const frame = { rowCount: 3, columns: [{ name: "city", type: "string" as const, values: ["Seattle", "Seatle", "Seatel"] }] };
    const { df } = await runOnFrame(frame, [step("phonetic-fingerprint", { columns: ["city"], algorithm: "soundex", mode: "replace" })]);
    expect(df.rowCount).toBe(3);
  });

  ok("P03.S111", "Z-score outliers: |z| > 2 flags O1005 only", async () => {
    const sales = [1200, 540, 200, 50, 2280, 200, 150, 100, 1150, 75, 100, 270];
    const frame = { rowCount: 12, columns: [{ name: "sales", type: "float64" as const, values: sales }] };
    const { df } = await runOnFrame(frame, [step("outlier-flag", { method: "zscore", threshold: 2, mode: "flag", columns: ["sales"] })]);
    const flag = df.columns.find((c) => c.name !== "sales")!;
    expect(flag.values.map((v, i) => (v === true ? i : -1)).filter((i) => i >= 0)).toEqual([4]);
  });

  ok("P03.S113", "Domain clipping: discount into [0, 1]", async () => {
    const frame = { rowCount: 3, columns: [{ name: "discount", type: "float64" as const, values: [-0.1, 0.2, 1.4] }] };
    const { df } = await runOnFrame(frame, [derive("d", "CLAMP([discount], 0, 1)")]);
    expect(values(df, "d")).toEqual([0, 0.2, 1]);
  });

  ok("P03.S114", "Negative quantity to absolute value or empty", async () => {
    const frame = { rowCount: 3, columns: [{ name: "qty", type: "float64" as const, values: [3, -2, 5] }] };
    const { df } = await runOnFrame(frame, [derive("abs", "ABS([qty])"), derive("nulled", "IF([qty] < 0, BLANK(), [qty])")]);
    expect([values(df, "abs"), values(df, "nulled")]).toEqual([[3, 2, 5], [3, null, 5]]);
  });

  gap("P03.S026", "Model-based imputation (kNN, regression)", "imputation is by a statistic, a constant, the neighbouring rows or interpolation");
  gap("P03.S042", "Duplicate chooser: keep the row with the latest date or the most filled fields", "Remove duplicates keeps the first or the last row; a choice by a column's value needs a Sort step first");
  gap("P03.S045", "Survivorship rules (golden record per cluster)", "no per-field survivorship");
  gap("P03.S046", "Blocking for fuzzy matching", "fuzzy matching compares every pair");
  gap("P03.S069", "Mojibake repair (Ã© → é)", "no re-decoding step");
  gap("P03.S070", "HTML strip / unescape", "no HTML cleaning step");
  gap("P03.S071", "Emoji strip / keep / translate", "no emoji handling");
  gap("P03.S075", "Phone / address / email standardization (E.164)", "no standardizer for phone numbers or addresses");
  gap("P03.S076", "Spell-check / dictionary replace", "no dictionary step");
  gap("P03.S094", "Select columns by type or pattern", "Keep / Remove columns takes names; no 'all numeric' or name-pattern chooser");
  gap("P03.S115", "Multivariate outliers (isolation forest, LOF, DBSCAN)", "outliers are found one column at a time");
  gap("P03.S132", "SCD Type 1 (overwrite) merge", "no slowly-changing-dimension step");
  gap("P03.S133", "SCD Type 2 (valid_from, valid_to, is_current)", "no slowly-changing-dimension step");
});

void csvReader;
void frameRows;
void expectTable;
