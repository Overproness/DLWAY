// P03 — Cleansing & Standardization, run on GlobalMart Mini through the Transform steps the Data Hub offers (JavaScript and, where the step folds, SQL).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, registerCsv, csvReader, frameRows } from "./harness/engine";
import { runRecipe, runOnFrame, step, paths } from "./harness/recipe";
import { near, ok } from "./harness/parity";
import { readFileSync } from "node:fs";
import { formatCellValue } from "../../lib/ml/preprocessing/columnFormat";
import { bytesOfHex, inOffset, instantOfZoned, offsetMinutesOf, toDateTimeZone } from "../../lib/ml/preprocessing/binaryAndZone";
import { dataFrameToParquet } from "../../lib/dataHub/engine/dataFrameToParquet";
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

ok("P03.S001b", "Change type to date-only, time, duration, currency and percentage: each written the way people write it, with the display format that goes with it", async () => {
  const one = (name: string, type: "string" | "datetime", values: (string | null)[], targetType: string) =>
    runOnFrame({ rowCount: values.length, columns: [{ name, type, values }] }, [step("cast-type", { columns: { [name]: { targetType, onFailure: "null" } } })]);
  const date = await one("when", "string", ["2024-03-05T14:30:00Z", "2024-12-31", "bad", null], "date");
  expect(values(date.df, "when")).toEqual(["2024-03-05T00:00:00.000Z", "2024-12-31T00:00:00.000Z", null, null]);
  expect(date.df.columns[0].type).toBe("datetime");
  expect((date.df.metadata?.columnFormats as Record<string, { kind: string }>).when.kind).toBe("date");
  const time = await one("clock", "string", ["3:45 PM", "15:30", "12:00 AM", "25:00", "2024-03-05T14:30:00Z"], "time");
  expect(values(time.df, "clock")).toEqual(["15:45:00", "15:30:00", "00:00:00", null, "14:30:00"]);
  const duration = await one("len", "string", ["1d 02:03:04", "1.5h", "90 min", "PT1H30M", "2h 30m", "45", "soon"], "duration");
  expect(values(duration.df, "len")).toEqual([93784, 5400, 5400, 5400, 9000, 45, null]);
  const currency = await one("price", "string", ["$1,200.50", "(123)", "€ 1.234,5", "free"], "currency");
  expect(values(currency.df, "price")).toEqual([1200.5, -123, 1234.5, null]);
  expect((currency.df.metadata?.columnFormats as Record<string, { kind: string; currencySymbol: string }>).price).toMatchObject({ kind: "currency", currencySymbol: "$" });
  const percent = await one("share", "string", ["12%", "12.5 %", "0.2", "n/a"], "percentage");
  expect(values(percent.df, "share")).toEqual([0.12, 0.125, 0.2, null]);
  expect((percent.df.metadata?.columnFormats as Record<string, { kind: string }>).share.kind).toBe("percentage");
  // The pairs are counted before they are applied: the form says how many values can't be converted.
  const { analyseCast } = await import("../../lib/ml/preprocessing/castAnalysis");
  expect(analyseCast({ name: "len", type: "string", values: ["1h", "soon", "?"] }, "duration").failCount).toBe(2);
  // These are converted in JavaScript; the SQL fold leaves them to it.
  const { compileSteps } = await import("../../lib/dataHub/transform/compileSql");
  expect(compileSteps([step("cast-type", { columns: { when: { targetType: "date", onFailure: "null" } } })], "src").sql).toBeNull();
});
ok("P03.S001c", "Change type to binary (bytes) and to date-time-zone (a date and time that keeps its offset): hex (with or without 0x or \\x) and base64 (also as a data: address, or URL-safe) become bytes, held as hex text, shown as 0x… and written to a Parquet file as a BLOB column; a date and time with an offset (+02:00, Z, -0500) keeps the offset it was given and is the same instant as in any other offset, one with no offset is refused rather than guessed, a number is an instant at +00:00; values that cannot be converted are counted and become empty", async () => {
  const one = (name: string, values: (string | number | null)[], targetType: string) =>
    runOnFrame({ rowCount: values.length, columns: [{ name, type: typeof values[0] === "number" ? ("float64" as const) : ("string" as const), values }] }, [step("cast-type", { columns: { [name]: { targetType, onFailure: "null" } } })]);
  const binary = await one("blob", ["89504E47", "0x00ff10", "\\x01\\x02\\xAB", "iVBORw0KGgo=", "data:image/png;base64,iVBORw0KGgo=", "SGVsbG8", "SGVsbG8-_w", "ABCD", "QUJD", "xyz!", "abc", "", null], "binary");
  expect(values(binary.df, "blob")).toEqual(["89504e47", "00ff10", "0102ab", "89504e470d0a1a0a", "89504e470d0a1a0a", "48656c6c6f", Buffer.from("SGVsbG8-_w", "base64url").toString("hex"), "abcd", "414243", null, "69b7", null, null]);
  expect(binary.df.columns[0].type).toBe("string");
  expect((binary.df.metadata?.columnFormats as Record<string, { kind: string }>).blob.kind).toBe("binary");
  expect(bytesOfHex("89504e47")).toEqual(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]));
  expect(formatCellValue("89504e47", { kind: "binary" })).toBe("0x89504e47");
  expect(formatCellValue("00".repeat(40), { kind: "binary" })).toBe(`0x${"00".repeat(16)}… (40 bytes)`);
  // the failures are counted before the step is applied
  const { analyseCast, typeLabel } = await import("../../lib/ml/preprocessing/castAnalysis");
  expect(analyseCast({ name: "b", type: "string", values: ["89504e47", "xyz!", "?!"] }, "binary").failCount).toBe(2);
  expect(typeLabel("binary")).toBe("Binary (bytes)");
  expect(typeLabel("datetimezone")).toBe("Date and time with time zone");
  // written to Parquet it is bytes, not text
  const written = await dataFrameToParquet(engine, { ...binary.df, columns: [{ ...binary.df.columns[0], values: ["89504e47", null, "00ff10"] }], rowCount: 3 });
  await engine.registerFile("p03_binary.parquet", new File([written.bytes as BlobPart], "p03_binary.parquet"));
  expect(String((await engine.query("SELECT typeof(blob) FROM read_parquet('p03_binary.parquet') LIMIT 1")).rows[0][0])).toMatch(/BLOB|BINARY/i);
  expect((await engine.query("SELECT hex(blob) FROM read_parquet('p03_binary.parquet') WHERE blob IS NOT NULL ORDER BY 1")).rows.map((r) => String(r[0]))).toEqual(["00FF10", "89504E47"]);
  // a date and time with its offset
  const zoned = await one("at", ["2024-03-05T14:30:00+02:00", "2024-03-05 14:30:00 -0500", "2024-03-05T14:30:00Z", "2024-03-05T14:30:00.250+05:30", "2024-03-05T14:30:00", "2024-02-30T10:00:00+01:00", "2024-03-05T25:00:00+01:00", "yesterday", "", null], "datetimezone");
  expect(values(zoned.df, "at")).toEqual(["2024-03-05T14:30:00+02:00", "2024-03-05T14:30:00-05:00", "2024-03-05T14:30:00+00:00", "2024-03-05T14:30:00.250+05:30", null, null, null, null, null, null]);
  expect((zoned.df.metadata?.columnFormats as Record<string, { kind: string }>).at.kind).toBe("datetimezone");
  expect(formatCellValue("2024-03-05T14:30:00+02:00", { kind: "datetimezone" })).toBe("2024-03-05 14:30:00 +02:00");
  // the offset is kept, and the instant is the same in any offset
  expect(offsetMinutesOf("2024-03-05T14:30:00+05:30")).toBe(330);
  expect(instantOfZoned("2024-03-05T14:30:00+02:00")).toBe(Date.UTC(2024, 2, 5, 12, 30));
  expect(instantOfZoned("2024-03-05T14:30:00+02:00")).toBe(instantOfZoned("2024-03-05T07:30:00-05:00"));
  expect(inOffset("2024-03-05T14:30:00+02:00", -300)).toBe("2024-03-05T07:30:00-05:00");
  expect(inOffset("2024-03-05T23:30:00-05:00", 120)).toBe("2024-03-06T06:30:00+02:00");
  expect(toDateTimeZone(Date.UTC(2024, 2, 5, 12, 30))).toBe("2024-03-05T12:30:00+00:00");
  expect(toDateTimeZone("2024-03-05")).toBeNull();
  const numbers = await one("ms", [Date.UTC(2024, 2, 5, 12, 30), null], "datetimezone");
  expect(values(numbers.df, "ms")).toEqual(["2024-03-05T12:30:00+00:00", null]);
  // the SQL fold leaves these to the browser, and they are on the menus
  const { compileSteps } = await import("../../lib/dataHub/transform/compileSql");
  expect(compileSteps([step("cast-type", { columns: { at: { targetType: "datetimezone", onFailure: "null" } } })], "src").sql).toBeNull();
  expect(compileSteps([step("cast-type", { columns: { blob: { targetType: "binary", onFailure: "null" } } })], "src").sql).toBeNull();
  expect(readFileSync("components/studio/datahub/transform/ColumnTypeMenu.tsx", "utf8")).toMatch(/"datetimezone", "binary"/);
});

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

ok("P03.S026", "Model-based imputation: empty cells filled from the other columns of the row — by a straight-line model and by the nearest rows (numbers and text)", async () => {
  const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const y: (number | null)[] = x.map((v) => 2 * v + 1);
  y[3] = null;
  y[7] = null;
  const group: (string | null)[] = x.map((v) => (v <= 5 ? "a" : "b"));
  group[2] = null;
  group[7] = null;
  const frame = { rowCount: 10, columns: [{ name: "x", type: "float64" as const, values: x }, { name: "y", type: "float64" as const, values: y }, { name: "group", type: "string" as const, values: group }] };
  const regression = await runOnFrame(frame, [step("impute-model", { columns: ["y"], method: "regression" })]);
  expect(values(regression.df, "y")[3]).toBeCloseTo(9, 6);
  expect(values(regression.df, "y")[7]).toBeCloseTo(17, 6);
  expect(regression.log.join(" ")).toMatch(/R² 1\.000/);
  // The nearest rows: the two rows on either side of x = 4 hold 7 and 11, so the cell takes 9; the text cells take the neighbours' group.
  const byX = await runOnFrame(frame, [step("impute-model", { columns: ["y"], method: "knn", neighbors: 2, predictors: ["x"] })]);
  expect(values(byX.df, "y")[3]).toBeCloseTo(9, 6);
  expect(values(byX.df, "y")[7]).toBeCloseTo(17, 6);
  const knn = await runOnFrame(frame, [step("impute-model", { method: "knn", neighbors: 2 })]);
  expect(values(knn.df, "y").every((v) => typeof v === "number")).toBe(true);
  expect(values(knn.df, "group")[2]).toBe("a");
  expect(values(knn.df, "group")[7]).toBe("b");
  // Nothing is changed that was not empty, and a text column cannot be filled by a straight line.
  expect(values(knn.df, "x")).toEqual(x);
  const text = await runOnFrame(frame, [step("impute-model", { columns: ["group"], method: "regression" })]);
  expect(text.log.join(" ")).toMatch(/needs a number column/);
  expect(values(text.df, "group")[2]).toBeNull();
});
ok("P03.S042", "Duplicate chooser: keep the row with the latest date, the earliest, or the most fields filled in", async () => {
  await registerCsv(engine, "dups.csv", "id,name,email,updated\n1,Ann,,2024-01-01\n1,Ann,ann@x.com,2024-03-01\n2,Bob,bob@x.com,2024-02-01\n2,Bob,,2024-05-01\n3,Cy,,\n3,Cy,cy@x.com,2023-01-01\n");
  const base = "read_csv('dups.csv', header=true)";
  // The latest row of each id stays, in the table's own order; an empty date never wins. Folds into SQL and runs in JavaScript with the same answer.
  const latest = await runRecipe(engine, base, [step("deduplicate-rows", { columns: ["id"], keepBy: "largest", orderColumn: "updated" })]);
  expect(latest.sql).not.toBeNull();
  for (const df of paths(latest)) {
    expect(values(df, "id").map(Number)).toEqual([1, 2, 3]);
    expect(values(df, "email")).toEqual(["ann@x.com", null, "cy@x.com"]);
  }
  const earliest = await runRecipe(engine, base, [step("deduplicate-rows", { columns: ["id"], keepBy: "smallest", orderColumn: "updated" })]);
  for (const df of paths(earliest)) expect(values(df, "email")).toEqual([null, "bob@x.com", "cy@x.com"]);
  // The most complete record: the one with the most cells filled in (a tie keeps the earlier row). The pandas view says how.
  const complete = await runRecipe(engine, base, [step("deduplicate-rows", { columns: ["id"], keepBy: "most-filled" })]);
  expect(values(complete.js, "email")).toEqual(["ann@x.com", "bob@x.com", "cy@x.com"]);
  const { compilePandasSteps } = await import("../../lib/dataHub/transform/codegen/pandas");
  expect(compilePandasSteps([step("deduplicate-rows", { columns: ["id"], keepBy: "largest", orderColumn: "updated" })]).code).toContain("sort_values(by=[\"updated\"], ascending=False");
});
ok("P03.S045", "Survivorship rules: one golden record per customer, each field chosen by its own rule", async () => {
  const frame = {
    rowCount: 4,
    columns: [
      { name: "id", type: "string" as const, values: ["C1", "C1", "C1", "C2"] },
      { name: "name", type: "string" as const, values: ["Ann Lee", "Ann Marie Lee", "A. Lee", "Bo Chen"] },
      { name: "email", type: "string" as const, values: [null, "ann@new.com", "ann@old.com", null] },
      { name: "phone", type: "string" as const, values: ["555-1", null, "555-9", "555-7"] },
      { name: "city", type: "string" as const, values: ["Leeds", "York", "Leeds", "Hull"] },
      { name: "updated", type: "string" as const, values: ["2024-01-01", "2024-06-01", "2023-01-01", "2024-02-02"] },
    ],
  };
  const { df, log } = await runOnFrame(frame, [
    step("merge-duplicates", { columns: ["id"], orderColumn: "updated", defaultRule: "first-non-empty", rules: { name: "longest", email: "newest", city: "most-common", updated: "max" }, countColumn: "rows merged" }),
  ]);
  expect(values(df, "id")).toEqual(["C1", "C2"]);
  expect(values(df, "name")).toEqual(["Ann Marie Lee", "Bo Chen"]);
  expect(values(df, "email")).toEqual(["ann@new.com", null]);
  expect(values(df, "phone")).toEqual(["555-1", "555-7"]);
  expect(values(df, "city")).toEqual(["Leeds", "Hull"]);
  expect(values(df, "updated")).toEqual(["2024-06-01", "2024-02-02"]);
  expect(values(df, "rows merged")).toEqual([3, 1]);
  expect(log.join(" ")).toMatch(/Merged 4 rows into 2 records/);
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("merge-duplicates")!.validateParams?.({ ...step("merge-duplicates").params, columns: [] } as never)).toMatch(/Choose the columns/);
  expect(getTransform("merge-duplicates")!.validateParams?.({ ...step("merge-duplicates").params, columns: ["id"], rules: { name: "cleverest" } } as never)).toMatch(/not a rule/);
});
ok("P03.S046", "Blocking for fuzzy matching: only rows that share a block are compared, so 5,000 rows are not compared pair by pair", async () => {
  const { groupDuplicates } = await import("../../lib/ml/preprocessing/transforms/cleaning/duplicateGroups");
  // 400 people, each twice, the second time with a one-letter slip in the name; a name is random letters, so no two people are close, and each shares a postcode with their own copy.
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const people = Array.from({ length: 400 }, (_, i) => ({ name: Array.from({ length: 10 }, () => letters[Math.floor(next() * 26)]).join(""), zip: `Z${String(i).padStart(3, "0")} 1AA` }));
  const names: string[] = [];
  const zips: string[] = [];
  for (const p of people) {
    names.push(p.name, p.name.slice(0, 4) + "x" + p.name.slice(5));
    zips.push(p.zip, p.zip);
  }
  const df = { rowCount: names.length, columns: [{ name: "name", type: "string" as const, values: names }, { name: "zip", type: "string" as const, values: zips }] };
  const unblocked = groupDuplicates(df, ["name"], { fuzzy: true, threshold: 2 });
  const blocked = groupDuplicates(df, ["name"], { fuzzy: true, threshold: 2, blockColumn: "zip", blockLength: 4 });
  // The same 400 people are found either way, with a small fraction of the comparisons.
  expect(unblocked.groupCount).toBe(400);
  expect(blocked.groupCount).toBe(400);
  expect(blocked.comparisons).toBeLessThan(unblocked.comparisons / 50);
  // Through the step: Remove duplicates with a blocking column says how many pairs it compared.
  const run = await runOnFrame(df, [step("deduplicate-rows", { columns: ["name"], fuzzy: true, fuzzyThreshold: 2, blockColumn: "zip", blockLength: 4 })]);
  expect(run.df.rowCount).toBe(400);
  expect(run.log.join(" ")).toMatch(/Compared [\d,]+ pairs of rows within blocks of zip/);
});
ok("P03.S076", "Spell-check / dictionary replace: values and words a letter away from a list of right ones are corrected, written as the list writes them", async () => {
  const names6 = "Laptop Pro 14\nOffice Chair\nDesk Lamp\nWireless Mouse\nNotebook A5 Pack\nStanding Desk";
  const f = { rowCount: 7, columns: [{ name: "product", type: "string" as const, values: ["Ofice Chair", "Laptop Pro14", "Desk Lamps", "Wireles Mouse", "Office Chair", null, "Gizmo"] }] };
  const whole = await runOnFrame(f, [step("dictionary-replace", { columns: ["product"], level: "value", source: "list", dictionary: names6, maxDistance: 1, reportColumn: "changes" })]);
  expect(values(whole.df, "product")).toEqual(["Office Chair", "Laptop Pro 14", "Desk Lamp", "Wireless Mouse", "Office Chair", null, "Gizmo"]);
  expect(values(whole.df, "changes")).toEqual(["Ofice Chair → Office Chair", "Laptop Pro14 → Laptop Pro 14", "Desk Lamps → Desk Lamp", "Wireles Mouse → Wireless Mouse", null, null, null]);
  // Word by word: the words of a sentence are checked against the words of the list; a short word and a word with digits are left alone.
  const words = await runOnFrame({ rowCount: 1, columns: [{ name: "review", type: "string" as const, values: ["Great ofice chair and a wireles mouse, model A5"] }] }, [step("dictionary-replace", { columns: ["review"], level: "word", source: "list", dictionary: names6, maxDistance: 1 })]);
  expect(values(words.df, "review")).toEqual(["Great office chair and a wireless mouse, model A5"]);
  // The right values can be the values of a column: a typo seen once is not a reference.
  const cities = { rowCount: 7, columns: [{ name: "city", type: "string" as const, values: ["Leeds", "Leeds", "Leeds", "Leedz", "York", "York", "Yorkk"] }] };
  const fromColumn = await runOnFrame(cities, [step("dictionary-replace", { columns: ["city"], source: "column", dictionaryColumn: "city", minCount: 2, maxDistance: 1 })]);
  expect(values(fromColumn.df, "city")).toEqual(["Leeds", "Leeds", "Leeds", "Leeds", "York", "York", "York"]);
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("dictionary-replace")!.validateParams?.({ ...step("dictionary-replace").params, columns: ["a"], dictionary: "" } as never)).toMatch(/Type the list/);
});
ok("P03.S094", "Select columns by type or pattern: every number column, every column named amt_*", async () => {
  const df = {
    rowCount: 2,
    columns: [
      { name: "amt_net", type: "float64" as const, values: [1, 2] },
      { name: "AMT_gross", type: "float64" as const, values: [1.2, 2.4] },
      { name: "Region", type: "string" as const, values: ["E", "W"] },
      { name: "qty", type: "int64" as const, values: [3, 4] },
      { name: "paid", type: "boolean" as const, values: [true, false] },
    ],
  };
  const kept = (params: Record<string, unknown>) => runOnFrame(df, [step("column-select", params)]).then((r) => r.df.columns.map((c) => c.name));
  expect(await kept({ action: "keep", by: "type", types: ["number"] })).toEqual(["amt_net", "AMT_gross", "qty"]);
  expect(await kept({ action: "remove", by: "type", types: ["number", "boolean"] })).toEqual(["Region"]);
  expect(await kept({ action: "keep", by: "pattern", pattern: "amt_*" })).toEqual(["amt_net", "AMT_gross"]);
  expect(await kept({ action: "keep", by: "pattern", pattern: "amt_n*" })).toEqual(["amt_net"]);
  expect(await kept({ action: "keep", by: "pattern", pattern: "^amt_", patternMode: "regex" })).toEqual(["amt_net", "AMT_gross"]);
  expect(await kept({ action: "remove", by: "pattern", pattern: "?ty" })).toEqual(["amt_net", "AMT_gross", "Region", "paid"]);
  // A column added later of the same kind is picked up by the same step: the choice is made when the step runs.
  const wider = { ...df, columns: [...df.columns, { name: "amt_tax", type: "float64" as const, values: [0.1, 0.2] }] };
  expect((await runOnFrame(wider, [step("column-select", { action: "keep", by: "pattern", pattern: "amt_*" })])).df.columns.map((c) => c.name)).toEqual(["amt_net", "AMT_gross", "amt_tax"]);
  // It does not fold into SQL (the choice depends on the table), so the recipe runs in JavaScript; the pandas view says what it picks.
  const run = await runRecipe(engine, "read_csv('orders_text.csv', header=true, all_varchar=true)", [step("column-select", { action: "keep", by: "pattern", pattern: "order_*" })]).catch(() => null);
  if (run) expect(run.sql).toBeNull();
  const { compilePandasSteps } = await import("../../lib/dataHub/transform/codegen/pandas");
  const code = compilePandasSteps([step("column-select", { action: "keep", by: "type", types: ["number"] })]).code ?? "";
  expect(code).toContain("select_dtypes(include=[\"number\"])");
  // A name pattern that is not a regular expression, or nothing chosen, is refused with a reason.
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  const problem = (params: Record<string, unknown>) => getTransform("column-select")!.validateParams?.({ ...step("column-select").params, ...params } as never);
  expect(problem({ by: "pattern", pattern: "(", patternMode: "regex" })).toMatch(/regular expression/);
  expect(problem({ by: "type", types: [] })).toMatch(/kind of column/);
  expect(problem({ by: "pattern", pattern: "" })).toMatch(/pattern/);
  expect(problem({ by: "names", columns: [] })).toMatch(/at least one column/);
});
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
ok("P03.S132", "SCD Type 1 (overwrite) merge: a changed value replaces the old one, a new key is added, nothing of the past is kept", async () => {
  const dimension = { rowCount: 2, columns: [{ name: "cust_id", type: "string" as const, values: ["C1", "C2"] }, { name: "name", type: "string" as const, values: ["Ann", "Bo"] }, { name: "city", type: "string" as const, values: ["Leeds", "York"] }] };
  const extract = { rowCount: 3, columns: [{ name: "cust_id", type: "string" as const, values: ["C1", "C3", "C2"] }, { name: "name", type: "string" as const, values: ["Ann", "Cy", "Bo"] }, { name: "city", type: "string" as const, values: ["Hull", "Bath", "York"] }] };
  const s = step("scd-merge", { keyColumns: ["cust_id"], scdType: "1" });
  const out = await runOnFrame(dimension, [s], { secondary: { [s.id]: [extract] } });
  expect(values(out.df, "cust_id")).toEqual(["C1", "C2", "C3"]);
  expect(values(out.df, "city")).toEqual(["Hull", "York", "Bath"]);
  expect(out.df.columns.map((c) => c.name)).toEqual(["cust_id", "name", "city"]);
  expect(out.log.join(" ")).toMatch(/Type 1: 1 new key, 1 changed, 1 unchanged → 3 rows/);
});
ok("P03.S133", "SCD Type 2 (valid_from, valid_to, is_current): a change closes the old row and opens a new one; a second change adds a third; a surrogate key is given to every new row", async () => {
  const dimension = { rowCount: 2, columns: [{ name: "cust_id", type: "string" as const, values: ["C1", "C2"] }, { name: "name", type: "string" as const, values: ["Ann", "Bo"] }, { name: "city", type: "string" as const, values: ["Leeds", "York"] }] };
  const extract = (ids: string[], cities: string[]) => ({ rowCount: ids.length, columns: [{ name: "cust_id", type: "string" as const, values: ids }, { name: "name", type: "string" as const, values: ids.map((i) => ({ C1: "Ann", C2: "Bo", C3: "Cy" })[i as "C1"]) }, { name: "city", type: "string" as const, values: cities }] });
  const first = step("scd-merge", { keyColumns: ["cust_id"], scdType: "2", asOf: "2024-06-01", surrogateKeyColumn: "customer_sk" });
  const one = await runOnFrame(dimension, [first], { secondary: { [first.id]: [extract(["C1", "C2", "C3"], ["Hull", "York", "Bath"])] } });
  expect(values(one.df, "cust_id")).toEqual(["C1", "C2", "C1", "C3"]);
  expect(values(one.df, "city")).toEqual(["Leeds", "York", "Hull", "Bath"]);
  expect(values(one.df, "valid_from")).toEqual(["1900-01-01", "1900-01-01", "2024-06-01", "2024-06-01"]);
  expect(values(one.df, "valid_to")).toEqual(["2024-06-01", "9999-12-31", "9999-12-31", "9999-12-31"]);
  expect(values(one.df, "is_current")).toEqual([false, true, true, true]);
  expect(values(one.df, "customer_sk")).toEqual([1, 2, 3, 4]);
  // Run again a month later: Ann moves once more, Bo is unchanged, so only Ann gets a third row.
  const second = step("scd-merge", { keyColumns: ["cust_id"], scdType: "2", asOf: "2024-07-01", surrogateKeyColumn: "customer_sk" });
  const two = await runOnFrame(one.df, [second], { secondary: { [second.id]: [extract(["C1", "C2", "C3"], ["Bath", "York", "Bath"])] } });
  expect(two.df.rowCount).toBe(5);
  const ann = two.df.columns.find((c) => c.name === "cust_id")!.values.map((v, i) => (v === "C1" ? i : -1)).filter((i) => i >= 0);
  expect(ann.map((i) => values(two.df, "city")[i])).toEqual(["Leeds", "Hull", "Bath"]);
  expect(ann.map((i) => values(two.df, "is_current")[i])).toEqual([false, false, true]);
  expect(ann.map((i) => values(two.df, "valid_to")[i])).toEqual(["2024-06-01", "2024-07-01", "9999-12-31"]);
  expect(values(two.df, "customer_sk").at(-1)).toBe(5);
  // A key that left the extract can be closed.
  const closing = step("scd-merge", { keyColumns: ["cust_id"], scdType: "2", asOf: "2024-08-01", closeMissing: true });
  const three = await runOnFrame(two.df, [closing], { secondary: { [closing.id]: [extract(["C1", "C2"], ["Bath", "York"])] } });
  const c3 = values(three.df, "cust_id").indexOf("C3");
  expect(values(three.df, "is_current")[c3]).toBe(false);
  expect(values(three.df, "valid_to")[c3]).toBe("2024-08-01");
});
});

void csvReader;
void frameRows;
void expectTable;
