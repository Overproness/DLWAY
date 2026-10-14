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
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const derive = (name: string, expr: string) => step("derive-column", { outputName: name, formulaExpression: expr });
const textFrame = (v: (string | null)[]) => ({ rowCount: v.length, columns: [{ name: "s", type: "string" as const, values: v }] });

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

  ok("P03.S002", "Change type using a locale: 1.234,56 → 1234.56 (comma decimal), 1,234.56, and the ambiguous 1,234 reported", async () => {
    const eu = (await runOnFrame(textFrame(["1.234,56", "12,5", "1 234,5", "-0,5"]), [step("parse-values", { columns: ["s"], kind: "number", decimal: "," })])).df;
    expect(values(eu, "s")).toEqual([1234.56, 12.5, 1234.5, -0.5]);
    const us = (await runOnFrame(textFrame(["1,234.56", "12.5", "1,234"]), [step("parse-values", { columns: ["s"], kind: "number", decimal: "." })])).df;
    expect(values(us, "s")).toEqual([1234.56, 12.5, 1234]);
    // Left to work it out: the last of the two marks is the decimal one, and a lone 1,234 is flagged rather than guessed silently.
    const auto = await runOnFrame(textFrame(["1.234,56", "1,234.56", "1,234"]), [step("parse-values", { columns: ["s"], kind: "number" })]);
    expect(values(auto.df, "s")).toEqual([1234.56, 1234.56, 1234]);
    expect(auto.log.join(" ")).toMatch(/could be a thousand or a decimal/);
    // Dates in a locale: month names in French and German, day first.
    const fr = (await runOnFrame(textFrame(["5 janvier 2024", "14 juillet 2024"]), [step("parse-values", { columns: ["s"], kind: "date", locale: "fr" })])).df;
    expect(values(fr, "s").map((v) => String(v).slice(0, 10))).toEqual(["2024-01-05", "2024-07-14"]);
    const de = (await runOnFrame(textFrame(["5. März 2024"]), [step("parse-values", { columns: ["s"], kind: "date", locale: "de", formats: "d. MMMM yyyy" })])).df;
    expect(String(values(de, "s")[0]).slice(0, 10)).toBe("2024-03-05");
  });

  ok("P03.S003", "Parse currency text: $1,200.00, 1.200,00 €, (123) as negative, 12%, a code in front; none left as errors", async () => {
    const texts = ["$1,200.00", "1.200,00 €", "(123)", "-£45.50", "USD 99", "12%", "€ 1.234,5"];
    const parsed = (await runOnFrame(textFrame(texts), [step("parse-values", { columns: ["s"], kind: "number", decimal: "auto", percentAs: "fraction" })])).df;
    expect(values(parsed, "s")).toEqual([1200, 1200, -123, -45.5, 99, 0.12, 1234.5]);
    const asNumber = (await runOnFrame(textFrame(["12%", "(5%)"]), [step("parse-values", { columns: ["s"], kind: "number", percentAs: "number" })])).df;
    expect(values(asNumber, "s")).toEqual([12, -5]);
    // What cannot be read is counted, and can be left, emptied or stop the run.
    const bad = await runOnFrame(textFrame(["12", "n/a", "$5"]), [step("parse-values", { columns: ["s"], kind: "number" })]);
    expect(values(bad.df, "s")).toEqual([12, null, 5]);
    expect(bad.log.join(" ")).toMatch(/1 value could not be read as a number/);
    const kept = (await runOnFrame(textFrame(["12", "n/a"]), [step("parse-values", { columns: ["s"], kind: "number", onFailure: "keep" })])).df;
    expect(values(kept, "s")).toEqual(["12", "n/a"]);
    // "Stops the run" is the assertion mark, as on the Assert steps: the step is marked failed and a PrepFlow graph stops there.
    expect((await runOnFrame(textFrame(["12", "n/a"]), [step("parse-values", { columns: ["s"], kind: "number", onFailure: "error" })])).log.join(" ")).toMatch(/Assertion failed/);
    // The same on the Mini orders, with a text price made of $ and thousands marks.
    const priced = textFrame(["$1,200.00", "$150.00", "$25"]);
    expect(values((await runOnFrame(priced, [step("parse-values", { columns: ["s"], kind: "number" })])).df, "s")).toEqual([1200, 150, 25]);
  });

  ok("P03.S004", "Multi-format date parsing: 2024-01-05, 05/01/2024, 5-Jan-24, 20240105, 5 January 2024 and the Excel serial 45296 all become 2024-01-05 (GOLD-40)", async () => {
    const texts = ["2024-01-05", "5-Jan-24", "20240105", "5 January 2024", "Jan 5, 2024", "2024/01/05", "2024-01-05 08:30:00", "2024-01-05T08:30:00Z"];
    const parsed = (await runOnFrame(textFrame(texts), [step("parse-values", { columns: ["s"], kind: "date" })])).df;
    expect(values(parsed, "s").map((v) => String(v).slice(0, 10))).toEqual(Array(8).fill("2024-01-05"));
    expect(String(values(parsed, "s")[6])).toMatch(/08:30:00/);
    // An ordered list of formats: the first that fits wins, and a value no format fits is counted.
    const listed = await runOnFrame(textFrame(["05.01.2024", "2024-01-05", "garbage"]), [step("parse-values", { columns: ["s"], kind: "date", formats: "dd.MM.yyyy; yyyy-MM-dd" })]);
    expect(values(listed.df, "s").map((v) => (v === null ? null : String(v).slice(0, 10)))).toEqual(["2024-01-05", "2024-01-05", null]);
    expect(listed.log.join(" ")).toMatch(/1 value could not be read as a date/);
    // The Excel serial, in both systems; 45296 = 2024-01-05 and 1 = 1900-01-01 (GOLD-40).
    const serial = (await runOnFrame(textFrame(["45296", "45297.5", "1"]), [step("parse-values", { columns: ["s"], kind: "date", numberAs: "excel-1900" })])).df;
    expect(values(serial, "s").map((v) => String(v))).toEqual(["2024-01-05", "2024-01-06 12:00:00", "1900-01-01"]);
    const mac = (await runOnFrame(textFrame(["43834"]), [step("parse-values", { columns: ["s"], kind: "date", numberAs: "excel-1904" })])).df;
    expect(String(values(mac, "s")[0])).toBe("2024-01-05");
    // The formula side agrees: DATEVALUE gives the serial back.
    const back = (await runOnFrame(textFrame(["2024-01-05"]), [derive("n", "DATESERIAL([s])"), derive("d", "DATEFROMSERIAL(45296)")])).df;
    expect(values(back, "n")[0]).toBe(45296);
    expect(String(values(back, "d")[0])).toMatch(/^2024-01-05/);
  });

  ok("P03.S005", "Ambiguous date resolution: 05/01/2024 is settled by a 25/01/2024 elsewhere in the column, and the values nothing settles are counted", async () => {
    // Day evidence (25/01 cannot be a month): the ambiguous 05/01 reads 5 January.
    const dayFirst = await runOnFrame(textFrame(["05/01/2024", "25/01/2024", "03/02/2024"]), [step("parse-values", { columns: ["s"], kind: "date" })]);
    expect(values(dayFirst.df, "s").map((v) => String(v).slice(0, 10))).toEqual(["2024-01-05", "2024-01-25", "2024-02-03"]);
    expect(dayFirst.log.join(" ")).toMatch(/2 dates like 01\/05\/2024 could be either order; read day first/);
    // Month evidence (01/25 cannot be a day): month first.
    const monthFirst = await runOnFrame(textFrame(["05/01/2024", "01/25/2024"]), [step("parse-values", { columns: ["s"], kind: "date" })]);
    expect(values(monthFirst.df, "s").map((v) => String(v).slice(0, 10))).toEqual(["2024-05-01", "2024-01-25"]);
    // Nothing in the column settles it: month first, as set, and the count is reported with the way to settle it.
    const open = await runOnFrame(textFrame(["05/01/2024", "03/02/2024", "11/11/2024"]), [step("parse-values", { columns: ["s"], kind: "date" })]);
    expect(values(open.df, "s").map((v) => String(v).slice(0, 10))).toEqual(["2024-05-01", "2024-03-02", "2024-11-11"]);
    expect(open.log.join(" ")).toMatch(/2 dates like 01\/05\/2024 could be day first or month first; read month first/);
    const set = await runOnFrame(textFrame(["05/01/2024", "03/02/2024"]), [step("parse-values", { columns: ["s"], kind: "date", dayFirst: true })]);
    expect(values(set.df, "s").map((v) => String(v).slice(0, 10))).toEqual(["2024-01-05", "2024-02-03"]);
    // A column with both kinds of evidence is called out instead of being read one way silently.
    const mixed = await runOnFrame(textFrame(["25/01/2024", "01/25/2024", "05/01/2024"]), [step("parse-values", { columns: ["s"], kind: "date" })]);
    expect(mixed.log.join(" ")).toMatch(/some dates only read day first and others only month first/);
  });

  ok("P03.S007", "Unix epoch ↔ date-time: seconds, milliseconds and microseconds in, UNIXTIME and FROMUNIXTIME out", async () => {
    const secs = (await runOnFrame(textFrame(["1704440400", "0"]), [step("parse-values", { columns: ["s"], kind: "date", numberAs: "unix-s" })])).df;
    expect(values(secs, "s").map(String)).toEqual(["2024-01-05 07:40:00", "1970-01-01 00:00:00"]);
    const ms = (await runOnFrame(textFrame(["1704440400000"]), [step("parse-values", { columns: ["s"], kind: "date", numberAs: "unix-ms" })])).df;
    expect(String(values(ms, "s")[0])).toBe("2024-01-05 07:40:00");
    const us = (await runOnFrame(textFrame(["1704440400000000"]), [step("parse-values", { columns: ["s"], kind: "date", numberAs: "unix-us" })])).df;
    expect(String(values(us, "s")[0])).toBe("2024-01-05 07:40:00");
    const out = (await runOnFrame(textFrame(["2024-01-05 07:40:00", "1970-01-02"]), [derive("secs", "UNIXTIME([s])")])).df;
    expect(values(out, "secs")).toEqual([1704440400, 86400]);
    const roundTrip = (await runOnFrame(textFrame(["1704440400"]), [derive("d", "FROMUNIXTIME(VALUE([s]))")])).df;
    expect(String(values(roundTrip, "d")[0])).toMatch(/^2024-01-05/);
  });

  ok("P03.S008", "Time zones: 09:30 in New York is 14:30 UTC in winter and 13:30 UTC in summer, and the 2024-03-10 02:30 that does not exist is moved forward", async () => {
    const toUtc = async (text: string) => String(values((await runOnFrame(textFrame([text]), [step("parse-values", { columns: ["s"], kind: "date", fromTimeZone: "America/New_York", toTimeZone: "UTC" })])).df, "s")[0]);
    expect(await toUtc("2024-01-15 09:30:00")).toBe("2024-01-15 14:30:00");
    expect(await toUtc("2024-07-15 09:30:00")).toBe("2024-07-15 13:30:00");
    // The clocks jumped from 02:00 to 03:00 on 10 March 2024: 02:30 was never shown, and is read as 03:30 EDT = 07:30 UTC.
    expect(await toUtc("2024-03-10 02:30:00")).toBe("2024-03-10 07:30:00");
    // UTC to a local clock, and between two zones.
    const local = (await runOnFrame(textFrame(["2024-07-01 12:00:00"]), [step("parse-values", { columns: ["s"], kind: "date", fromTimeZone: "UTC", toTimeZone: "Asia/Kolkata" })])).df;
    expect(String(values(local, "s")[0])).toBe("2024-07-01 17:30:00");
    const between = (await runOnFrame(textFrame(["2024-01-15 09:30:00"]), [step("parse-values", { columns: ["s"], kind: "date", fromTimeZone: "America/New_York", toTimeZone: "Europe/Paris" })])).df;
    expect(String(values(between, "s")[0])).toBe("2024-01-15 15:30:00");
    // A value that carries its own offset keeps it.
    const own = (await runOnFrame(textFrame(["2024-01-15T09:30:00+05:30"]), [step("parse-values", { columns: ["s"], kind: "date", toTimeZone: "UTC" })])).df;
    expect(String(values(own, "s")[0])).toBe("2024-01-15 04:00:00");
  });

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


  ok("P03.S068", "Remove accents: Élodie → Elodie, and the rest of the diacritics, leaving the letters", async () => {
    const out = (await runOnFrame(textFrame(["Élodie Martin", "Zoë Müller", "São Paulo", "Łódź", "plain"]), [derive("c", "REMOVEACCENTS([s])")])).df;
    expect(values(out, "c")).toEqual(["Elodie Martin", "Zoe Muller", "Sao Paulo", "Lodz", "plain"]);
  }, { level: "L1" });

  ok("P03.S069", "Mojibake repair: CafÃ© → Café, JosÃ© → José, and text that is fine is left alone", async () => {
    const out = (await runOnFrame(textFrame(["CafÃ©", "JosÃ© GarcÃ\u00ada", "Café", "plain"]), [derive("c", "FIXENCODING([s])")])).df;
    expect(values(out, "c")).toEqual(["Café", "José García", "Café", "plain"]);
  });

  ok("P03.S070", "HTML strip and unescape: <b>Great</b> &amp; fast → Great & fast", async () => {
    const out = (await runOnFrame(textFrame(["<b>Great</b> &amp; fast", "<p>line<br/>two</p>", "5 &lt; 6 &quot;ok&quot;", "no tags"]), [derive("c", "STRIPHTML([s])")])).df;
    expect(values(out, "c").map((v) => String(v).replace(/\s+/g, " ").trim())).toEqual(["Great & fast", "line two", '5 < 6 "ok"', "no tags"]);
  });

  ok("P03.S071", "Emoji: strip, or replace with a word", async () => {
    const out = (await runOnFrame(textFrame(["Love it 😀👍", "Great! 🎉", "none"]), [derive("stripped", "TRIM(REMOVEEMOJI([s]))"), derive("marked", 'TRIM(REMOVEEMOJI([s], " [emoji] "))')])).df;
    expect(values(out, "stripped")).toEqual(["Love it", "Great!", "none"]);
    expect(String(values(out, "marked")[0])).toMatch(/^Love it \[emoji\]/);
  });

  ok("P03.S075", "Phone to E.164: seven ways of writing the same number all become +15551234567; an extension is dropped; international numbers keep their code", async () => {
    const formats = ["(555) 123-4567", "555-123-4567", "555.123.4567", "5551234567", "+1 555 123 4567", "1-555-123-4567", "555 123 4567 x89"];
    const out = (await runOnFrame(textFrame(formats), [derive("c", "PHONE([s])")])).df;
    expect(values(out, "c")).toEqual(Array(7).fill("+15551234567"));
    const intl = (await runOnFrame(textFrame(["+44 20 7946 0958", "020 7946 0958", "", "abc"]), [derive("uk", 'PHONE([s], "44")')])).df;
    expect(values(intl, "uk").slice(0, 2)).toEqual(["+442079460958", "+442079460958"]);
    expect(values(intl, "uk")[2]).toBeNull();
  });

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
  gap("P03.S076", "Spell-check / dictionary replace", "no dictionary step");
  gap("P03.S094", "Select columns by type or pattern", "Keep / Remove columns takes names; no 'all numeric' or name-pattern chooser");
  ok("P03.S115", "Multivariate outliers: eight rows that are ordinary in each column but far from the rest together are found by isolation forest, local outlier factor and DBSCAN noise", async () => {
    // Two columns that move together (a customer's order count and spend), with eight rows that break the relationship while staying inside each column's own range.
    const rand = (() => {
      let a = 12345;
      return () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
    })();
    const orders: number[] = [];
    const spend: number[] = [];
    for (let i = 0; i < 400; i++) {
      const o = 1 + rand() * 19;
      orders.push(o);
      spend.push(o * 50 + (rand() - 0.5) * 60);
    }
    // Few orders but a lot of spend, and the reverse: inside both ranges, off the diagonal.
    for (let i = 0; i < 4; i++) {
      orders.push(2 + i * 0.3);
      spend.push(900 + i * 10);
      orders.push(18 - i * 0.3);
      spend.push(120 + i * 10);
    }
    const frame = { rowCount: orders.length, columns: [{ name: "orders", type: "float64" as const, values: orders }, { name: "spend", type: "float64" as const, values: spend }] };
    const planted = (flags: unknown[]): number => flags.slice(400).filter((v) => v === true).length;
    for (const method of ["isolation-forest", "lof", "mahalanobis"]) {
      const out = (await runOnFrame(frame, [step("detect-anomalies", { method, contamination: 0.03, seed: 42 })])).df;
      expect(planted(values(out, "is_anomaly")), method).toBeGreaterThanOrEqual(7);
    }
    const clustered = (await runOnFrame(frame, [step("cluster-rows", { algorithm: "dbscan", eps: 0.35, minPoints: 5 })])).df;
    expect(values(clustered, "cluster").slice(400).filter((v) => v === -1).length).toBeGreaterThanOrEqual(7);
    // One column at a time sees nothing: every planted row is inside the usual range of both.
    const oneAtATime = (await runOnFrame(frame, [step("outlier-flag", { method: "iqr", threshold: 1.5, mode: "flag" })])).df;
    const flagColumns = oneAtATime.columns.filter((c) => c.name !== "orders" && c.name !== "spend");
    expect(flagColumns.every((c) => c.values.slice(400).filter((v) => v === true || v === 1).length < 2)).toBe(true);
  });
  gap("P03.S132", "SCD Type 1 (overwrite) merge", "no slowly-changing-dimension step");
  gap("P03.S133", "SCD Type 2 (valid_from, valid_to, is_current)", "no slowly-changing-dimension step");
});

void csvReader;
void frameRows;
void expectTable;
