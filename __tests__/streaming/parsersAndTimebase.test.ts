import { describe, it, expect } from "vitest";
import { createLineParser, detectFormat, isFormatGuess, parseNumber } from "../../lib/dataHub/streaming/parsers";
import { createTimebase, guessTimeColumn, guessTimeUnit, timebaseProblem } from "../../lib/dataHub/streaming/timebase";

const guess = (lines: string[]) => {
  const g = detectFormat(lines);
  if (!isFormatGuess(g)) throw new Error(g.failure);
  return g;
};

describe("numbers", () => {
  it("reads plain, signed, decimal and exponent forms", () => {
    expect(parseNumber("12")).toBe(12);
    expect(parseNumber(" -0.5 ")).toBe(-0.5);
    expect(parseNumber("+3.")).toBe(3);
    expect(parseNumber(".25")).toBe(0.25);
    expect(parseNumber("1.5e-3")).toBeCloseTo(0.0015, 12);
  });
  it("reads a missing value as NaN and refuses words", () => {
    expect(parseNumber("nan")).toBeNaN();
    expect(parseNumber("NULL")).toBeNaN();
    expect(parseNumber("hello")).toBeUndefined();
    expect(parseNumber("12abc")).toBeUndefined();
    expect(parseNumber("inf")).toBeUndefined();
  });
});

describe("the Arduino Serial Plotter format", () => {
  const parse = createLineParser({ format: "plotter" });
  it("reads label:value pairs separated by commas, spaces or tabs", () => {
    for (const line of ["temp:23.4,hum:51.2", "temp:23.4 hum:51.2", "temp:23.4\thum:51.2", "temp:23.4, hum:51.2"]) {
      expect(parse(line)).toEqual({ ok: true, names: ["temp", "hum"], values: [23.4, 51.2] });
    }
  });
  it("also accepts = and bare numbers, naming them by position", () => {
    expect(parse("temp=23.4")).toEqual({ ok: true, names: ["temp"], values: [23.4] });
    expect(parse("512 498 77")).toEqual({ ok: true, names: ["value1", "value2", "value3"], values: [512, 498, 77] });
    expect(parse("ax:0.1,2.5")).toEqual({ ok: true, names: ["ax", "value2"], values: [0.1, 2.5] });
  });
  it("says what is wrong with a line that is not numbers", () => {
    expect(parse("Starting sensor...").ok).toBe(false);
    expect(parse("temp:abc")).toMatchObject({ ok: false });
    expect(parse("   ")).toMatchObject({ ok: false, skip: true });
  });
});

describe("delimited columns", () => {
  it("uses the header's names and ignores the header when the board prints it again", () => {
    const parse = createLineParser({ format: "csv", delimiter: ",", columns: ["t", "ax"], hasHeader: true });
    expect(parse("1203,0.5")).toEqual({ ok: true, names: ["t", "ax"], values: [1203, 0.5] });
    expect(parse("t,ax")).toMatchObject({ ok: false, skip: true });
    expect(parse("1,2,3")).toMatchObject({ ok: false, reason: "expected 2 values, got 3" });
  });
  it("reads tab, semicolon and space separated values", () => {
    expect(createLineParser({ format: "csv", delimiter: "\t", columns: ["a", "b"] })("1\t2")).toMatchObject({ ok: true, values: [1, 2] });
    expect(createLineParser({ format: "csv", delimiter: ";", columns: ["a", "b"] })("1;2")).toMatchObject({ ok: true, values: [1, 2] });
    expect(createLineParser({ format: "csv", delimiter: " ", columns: ["a", "b"] })("  1    2 ")).toMatchObject({ ok: true, values: [1, 2] });
  });
});

describe("JSON lines", () => {
  const parse = createLineParser({ format: "jsonl" });
  it("takes numbers and booleans, leaves text out", () => {
    expect(parse('{"t":1203,"temp":23.4,"ok":true,"name":"a"}')).toEqual({ ok: true, names: ["t", "temp", "ok"], values: [1203, 23.4, 1] });
  });
  it("refuses what is not an object with numbers in it", () => {
    expect(parse("[1,2]")).toMatchObject({ ok: false });
    expect(parse('{"name":"a"}')).toMatchObject({ ok: false });
    expect(parse("{broken")).toMatchObject({ ok: false, reason: "not valid JSON" });
  });
});

describe("guessing the format", () => {
  it("recognises labelled values", () => {
    const g = guess(["ax:0.1,ay:0.2,az:0.9", "ax:0.1,ay:0.2,az:0.9", "ax:0.2,ay:0.2,az:1.0"]);
    expect(g.spec.format).toBe("plotter");
    expect(g.channels).toEqual(["ax", "ay", "az"]);
  });
  it("recognises a header and the separator", () => {
    const g = guess(["t,ax,ay", "10,0.1,0.2", "20,0.2,0.3", "30,0.3,0.4"]);
    expect(g.spec).toMatchObject({ format: "csv", delimiter: ",", hasHeader: true, columns: ["t", "ax", "ay"] });
    expect(guess(["t;v", "1;2", "2;3", "3;4"]).spec).toMatchObject({ delimiter: ";" });
    expect(guess(["a\tb", "1\t2", "2\t3", "3\t4"]).spec).toMatchObject({ delimiter: "\t" });
  });
  it("names columns itself when there is no header", () => {
    const g = guess(["512 498", "513 497", "514 496"]);
    expect(g.spec).toMatchObject({ format: "csv", delimiter: " ", hasHeader: false });
    expect(g.channels).toEqual(["value1", "value2"]);
  });
  it("recognises one number per line", () => {
    expect(guess(["512", "513", "514", "515"]).channels).toEqual(["value1"]);
  });
  it("recognises JSON lines", () => {
    const g = guess(['{"t":1,"v":2}', '{"t":2,"v":3}', '{"t":3,"v":4}']);
    expect(g.spec.format).toBe("jsonl");
    expect(g.channels).toEqual(["t", "v"]);
  });
  it("copes with one odd line among good ones", () => {
    expect(guess(["Booting...", "temp:21,hum:50", "temp:21.1,hum:50", "temp:21.2,hum:49", "temp:21.2,hum:49"]).spec.format).toBe("plotter");
  });
  it("explains when nothing looks like numbers", () => {
    const g = detectFormat(["hello world", "this is text", "no numbers here"]);
    expect(isFormatGuess(g)).toBe(false);
    expect((g as { failure: string }).failure).toMatch(/baud rate/i);
    expect((detectFormat([]) as { failure: string }).failure).toMatch(/nothing/i);
  });
});

describe("time sources", () => {
  it("finds and sizes a clock channel", () => {
    expect(guessTimeColumn(["ax", "ms", "ay"])).toBe("ms");
    expect(guessTimeColumn(["ax", "ay"])).toBeUndefined();
    expect(guessTimeUnit("micros")).toBe("us");
    expect(guessTimeUnit("millis")).toBe("ms");
    expect(guessTimeUnit("t")).toBe("s");
  });
  it("the board's clock gives seconds from the first sample", () => {
    const tb = createTimebase({ source: "device", deviceColumn: "ms", deviceUnit: "ms" });
    expect(tb.assign({ seq: 0, arrivalMs: 0, deviceTime: 5000 })).toBe(0);
    expect(tb.assign({ seq: 1, arrivalMs: 0, deviceTime: 5010 })).toBeCloseTo(0.01, 12);
    expect(tb.assign({ seq: 2, arrivalMs: 0, deviceTime: 5020 })).toBeCloseTo(0.02, 12);
    expect(tb.assign({ seq: 3, arrivalMs: 0 })).toBeNull();
  });
  it("carries on across millis() wrapping at 2^32", () => {
    const tb = createTimebase({ source: "device", deviceColumn: "ms", deviceUnit: "ms" });
    tb.assign({ seq: 0, arrivalMs: 0, deviceTime: 4294967200 });
    const before = tb.assign({ seq: 1, arrivalMs: 0, deviceTime: 4294967290 })!;
    const after = tb.assign({ seq: 2, arrivalMs: 0, deviceTime: 4 })!;
    expect(after).toBeGreaterThan(before);
    expect(after - before).toBeCloseTo((4294967296 - 4294967290 + 4) / 1000, 9);
  });
  it("carries on when the board restarts and its clock starts again", () => {
    const tb = createTimebase({ source: "device", deviceColumn: "ms", deviceUnit: "ms" });
    tb.assign({ seq: 0, arrivalMs: 0, deviceTime: 1000 });
    tb.assign({ seq: 1, arrivalMs: 0, deviceTime: 1010 });
    const last = tb.assign({ seq: 2, arrivalMs: 0, deviceTime: 1020 })!;
    const restarted = tb.assign({ seq: 3, arrivalMs: 0, deviceTime: 5 })!;
    expect(restarted).toBeGreaterThan(last);
    expect(restarted - last).toBeLessThan(0.05);
  });
  it("a declared rate and the computer's clock", () => {
    const rate = createTimebase({ source: "rate", declaredRateHz: 50 });
    expect(rate.assign({ seq: 100, arrivalMs: 0 })).toBe(2);
    const computer = createTimebase({ source: "computer" });
    computer.assign({ seq: 0, arrivalMs: 1_000_000 });
    expect(computer.assign({ seq: 1, arrivalMs: 1_000_250 })).toBeCloseTo(0.25, 12);
  });
  it("refuses a setting that cannot work", () => {
    expect(timebaseProblem({ source: "rate" })).toMatch(/rate/);
    expect(timebaseProblem({ source: "device" })).toMatch(/clock/);
    expect(timebaseProblem({ source: "computer" })).toBeNull();
  });
});
