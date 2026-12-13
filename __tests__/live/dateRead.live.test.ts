// Opt-in: the date reader of PrepFlow's Python runtime (pythonCodeGenerator.ts: V8's Date.parse, and the reader the date steps use, momentOf) must say what the browser says, for every text. Both are run on
// the same generated texts (seeded, so the same ones every time): a text of month words, numbers, time zones, signs, brackets and white space of every kind, ES5 date and time strings, and dates at the
// edges of the years a column of dates holds. The runtime answers "raised" for the few texts that depend on the time zone of the machine (a date at the end of what a browser holds, an hour in a
// zone the text names that is not UTC near the year 1 or 9999); every other answer must be the browser's. Skipped unless DLWAY_LIVE_PYTHON=1 (needs `python` with pandas and numpy on the PATH).
// Run it under other time zones to see that nothing depends on the machine's: `$env:TZ="America/New_York"` where Node reads it (Linux, macOS).
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PYTHON_RUNTIME } from "../../lib/ml/preprocessing/pythonCodeGenerator";
import { momentOf } from "../../lib/ml/preprocessing/transforms/datetime/moment";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";

function random(seed: number): { next: () => number; pick: <T>(items: readonly T[]) => T } {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return { next, pick: (items) => items[Math.floor(next() * items.length)] };
}

const NUMBERS = ["0", "00", "000", "1", "01", "5", "05", "9", "10", "11", "12", "13", "15", "23", "24", "25", "29", "30", "31", "32", "45", "49", "50", "59", "60", "61", "70", "99", "100", "999", "1000", "1969", "1970", "2000", "2024", "2024", "9999", "10000", "12345", "123456", "999999", "1234567", "123456789", "1234567890", "12345678901234567890", "0000", "0001", "0099", "275760", "275761", "300000", "1000000", "1000001"];
const MONTHS = ["Jan", "January", "jan", "FEB", "Feb", "March", "mar", "Apr", "April", "May", "may", "MAY", "Jun", "June", "Jul", "July", "Aug", "August", "Sep", "Sept", "September", "Oct", "October", "Nov", "November", "Dec", "December", "Janx", "Marching", "Mayday", "Decx", "Ja", "Mai", "juni", "Septembre"];
const ZONES = ["UTC", "utc", "GMT", "gmt", "Z", "z", "EST", "est", "EDT", "CST", "CDT", "MST", "MDT", "PST", "PDT", "UT", "ut", "Zulu", "UTCx", "GMTx", "ESTX", "PSTT", "Zz", "G", "U"];
const WORDS = ["Room", "room", "foo", "x", "Monday", "Mon", "Tuesday", "th", "st", "nd", "of", "at", "on", "T", "t", "am", "AM", "pm", "PM", "a.m.", "p.m.", "Ab", "Test", "id", "tu", "T1", "Td", "Tx", "ampm", "amx", "pmx", "A", "P", "q", "[", "_", "~", "{", "é", "日本", "x_y", "z1"];
const SEPARATORS = [" ", " ", " ", "-", "/", ",", ":", ".", "+", "-", ")", "(", "(note)", "((x)", "(a(b)c)", "\t", "\n", "é", "\0", "_", "[", "~", "  ", ", ", "T", "t", "Z", "::", ":.", ".:", "+0", "-0", "+00:00", "-05:00", "+0530", "-0800", "'", '"', "#", "*", "&", "", "", "", " ", " ", "\r", "\u0085", "᠎", "​", "　", " ", "\v", "\f", "\u001f", "\u007f", "﻿", " ", " ", " ", " "];

function legacy(r: ReturnType<typeof random>): string {
  const n = 1 + Math.floor(r.next() * 8);
  let out = r.next() < 0.2 ? r.pick(SEPARATORS) : "";
  for (let i = 0; i < n; i++) {
    const x = r.next();
    out += x < 0.4 ? r.pick(NUMBERS) : x < 0.55 ? r.pick(MONTHS) : x < 0.65 ? r.pick(ZONES) : x < 0.8 ? r.pick(WORDS) : r.pick(SEPARATORS);
    out += r.next() < 0.7 ? r.pick(SEPARATORS) : "";
  }
  return out;
}

function es5(r: ReturnType<typeof random>): string {
  const pad = (n: number, w: number): string => String(n).padStart(w, "0");
  let s = r.next() < 0.5 ? pad(Math.floor(r.next() * 10000), 4) : r.pick(["+002024", "-000001", "-000000", "+275760", "+275761", "2024", "02024", "202", "20245"]);
  if (r.next() < 0.8) {
    s += r.pick(["-", "-", "/", "."]) + r.pick(["01", "1", "12", "13", "00", "02", "2", "001"]);
    if (r.next() < 0.7) s += r.pick(["-", "-", "/"]) + r.pick(["01", "1", "31", "32", "00", "30", "29", "5", "001"]);
  }
  if (r.next() < 0.6) {
    s += r.pick(["T", "T", "t", " ", "T ", "  T"]) + r.pick(["10", "24", "23", "00", "25", "5", "1", "100"]);
    if (r.next() < 0.9) {
      s += r.pick([":", ":", "."]) + r.pick(["30", "00", "59", "60", "5", "123"]);
      if (r.next() < 0.7) {
        s += ":" + r.pick(["12", "00", "59", "60", "7", "000"]);
        if (r.next() < 0.5) s += r.pick([".", ".", ",", ":"]) + r.pick(["5", "50", "500", "5000", "123456789", "00", "0000000000"]);
      }
    }
    const zone = r.next();
    if (zone < 0.2) s += r.pick(["Z", "z", " Z", "UTC", " GMT"]);
    else if (zone < 0.5) s += r.pick(["+", "-"]) + r.pick(["05:30", "0530", "05", "5", "23:59", "24:00", "05:60", "1230", "0000", "00:00", "5:30", "123", "12345", "1:2"]);
  }
  if (r.next() < 0.15) s += r.pick([" ", "x", " PM", " am", " (comment)", ")", "0", " 5", " Jan", "Z"]);
  if (r.next() < 0.15) s = r.pick(["", "Room ", "Sat ", "x ", "(x) "]) + s;
  return s;
}

function numeric(r: ReturnType<typeof random>): string {
  const parts = Array.from({ length: 1 + Math.floor(r.next() * 4) }, () => r.pick(NUMBERS));
  return parts.join(r.pick([" ", "/", "-", ".", ":", ", ", "", " - "])) + (r.next() < 0.3 ? r.pick([" PM", " am", " UTC", " GMT+5", " +0100", " Z", "Z", " EST"]) : "");
}

/** Written dates at the edges: month words with a year at the end of what a column holds, with a time and a zone. */
function edge(r: ReturnType<typeof random>): string {
  const months = ["Jan", "January", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "December", "dec", "DEC", "Sept"];
  const years = ["9999", "10000", "9998", "0100", "100", "99", "0099", "0050", "50", "49", "00", "1", "2001", "1970", "1969", "275760", "275761", "275759", "300000", "1000000", "1000001", "999999999", "0001", "0000", "1900", "1899", "2024"];
  const days = ["1", "01", "28", "29", "30", "31", "32", "0", "00"];
  const times = ["", "", "00:00", "23:59:59", "24:00", "24:00:00", "12:00 AM", "12:00 PM", "1:30 pm", "13:00 PM", "00:30 am", "10:11:12.5", "10:11:12.123456", "9:5", "0:00:00.001", "23:59:59.999", "23:59:60", "25:00"];
  const zones = ["", "", "", "Z", "UTC", "GMT", "GMT+0100", "GMT-0100", "GMT+1400", "GMT-1200", "+0100", "-0100", "+14:00", "-12:00", "+23:59", "-23:59", "EST", "PST", "PDT", "est", " (UTC)", "+99:99", "-9999", "+1", "-1", "+100", "GMT+5", "GMT-8", "UT", "Z+0100", "+0100 GMT"];
  const [m, d, y, t, z] = [r.pick(months), r.pick(days), r.pick(years), r.pick(times), r.pick(zones)];
  const forms = [`${m} ${d} ${y}`, `${m} ${d}, ${y}`, `${d} ${m} ${y}`, `${y} ${m} ${d}`, `${m} ${y}`, `${m}-${d}-${y}`, `${d}-${m}-${y}`, `${m}/${d}/${y}`, `${y}/${r.pick(["1", "01", "12", "13", "0", "2"])}/${d}`, `${m} ${d}`, `${d}${m}${y}`, `${m} ${d} ${y} ${t}`];
  let s = r.pick(forms);
  if (t && !s.includes(t)) s += (r.next() < 0.5 ? " " : "T") + t;
  if (z) s += r.pick(["", " "]) + z;
  if (r.next() < 0.1) s = r.pick(["Tue ", "Room ", "(c) ", "x "]) + s;
  if (r.next() < 0.05) s += r.pick([" x", " 5", ")", " (note)"]);
  return s;
}

const FIXED = [
  "Room 5", "12", "Jan 5", "5 Jan 2024", "March 5, 2021", "Tue, 05 Mar 2024 10:11:12 GMT", "Mar 5 2024 10:11 PM", "2024/3/5", "2024/03/05 10:11", "Jan 2024", "May", "5 May", "next week", "", "   ", "true", "1700000000000",
  "2024-01-05", "2024-02-30", "2024-01-05T10:11:12Z", "2024-01-05 10:11:12.5", "1/5/2024", "13/5/2024", "Dec 31 9999 23:59:59 GMT-0100", "Jan 1 10000", "Jan 1 0100 +0100", "Sep 13 275760", "Sep 14 275760 GMT", "0050/01/02",
];

/** Runs `body` in a folder of its own that is removed whatever the body does (a failed run leaves nothing in the temp folder). */
function inTempFolder<T>(body: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-dateread-"));
  try {
    return body(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!ENABLED)("the date reader of the Python runtime, against the browser's", { timeout: 600_000 }, () => {
  it("says what Date.parse and the date steps' reader say, for every text that does not depend on the machine's time zone", () => {
    const strings = [...FIXED];
    const generators = [legacy, es5, numeric, edge];
    for (let seed = 1; seed <= 4; seed++) {
      const r = random(seed * 7919);
      for (let i = 0; i < 25_000; i++) strings.push(r.pick(generators)(r));
    }
    const answers = inTempFolder((dir) => {
      fs.writeFileSync(path.join(dir, "input.json"), JSON.stringify(strings));
      const script = [
        PYTHON_RUNTIME.trim(),
        "texts = json.load(open('input.json', encoding='utf-8'))",
        "answers = []",
        "for text in texts:",
        "    try:",
        "        parses = _js_date_parses(text)",
        "    except NotImplementedError:",
        "        parses = 'raised'",
        "    try:",
        "        kind = _moment_kind(text)",
        "    except NotImplementedError:",
        "        kind = 'raised'",
        "    answers.append([parses, kind])",
        "json.dump(answers, open('out.json', 'w', encoding='utf-8'))",
      ].join("\n");
      fs.writeFileSync(path.join(dir, "run.py"), script, "utf-8");
      try {
        execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe" });
      } catch (error) {
        throw new Error(`the runtime failed in Python: ${String((error as { stderr?: Buffer }).stderr ?? error).split("\n").slice(-6).join("\n")}`);
      }
      return JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as [boolean | "raised", string][];
    });
    expect(answers).toHaveLength(strings.length);

    const wrong: string[] = [];
    let raised = 0;
    let moments = 0;
    strings.forEach((text, i) => {
      const [parses, kind] = answers[i];
      const browser = !Number.isNaN(Date.parse(text));
      const moment = momentOf(text);
      const browserKind = moment === null ? "empty" : moment === undefined ? "none" : "moment";
      if (parses === "raised" || kind === "raised") {
        raised += 1;
        return;
      }
      if (browserKind === "moment") moments += 1;
      if (parses !== browser) wrong.push(`Date.parse ${JSON.stringify(text)}: browser ${browser}, Python ${parses}`);
      if (kind !== browserKind) wrong.push(`moment ${JSON.stringify(text)}: browser ${browserKind}, Python ${kind}`);
    });
    expect(wrong.slice(0, 20)).toEqual([]);
    // the texts it does not decide are few, and a good share of the texts are dates (the check would say nothing about a reader that called everything no date)
    expect(raised, "texts left to the Browser runtime").toBeLessThan(strings.length / 50);
    expect(moments, "texts that are moments").toBeGreaterThan(5_000);
  });

  it("the texts people write: a word with a number is a date to a browser and no moment to the steps, a month is one", () => {
    const strings = ["Room 5", "12", "Jan 5", "5 Jan 2024", "next week", "2024-02-30", "1700000000000", "Dec 31 9999 24:00 UTC", "Jan 1 10000"];
    const answers = inTempFolder((dir) => {
      fs.writeFileSync(path.join(dir, "input.json"), JSON.stringify(strings));
      fs.writeFileSync(path.join(dir, "run.py"), [PYTHON_RUNTIME.trim(), "texts = json.load(open('input.json', encoding='utf-8'))", "json.dump([[_js_date_parses(t), _moment_kind(t)] for t in texts], open('out.json', 'w', encoding='utf-8'))"].join("\n"), "utf-8");
      execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe" });
      return JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as [boolean, string][];
    });
    expect(answers).toEqual([
      [true, "none"], // Room 5: 1 May 2001 to a browser, no date to the steps
      [true, "none"], // 12: 1 December 2001
      [true, "moment"], // Jan 5: January 5, 2001
      [true, "moment"],
      [false, "none"],
      [true, "none"], // 30 February is a date to a browser (1 March) and none to the steps
      [false, "none"], // a count of milliseconds written out is a year of more than a million to a browser
      [true, "none"], // the end of 9999 is the first moment of 10000
      [true, "none"],
    ]);
  });
});
