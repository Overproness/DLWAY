import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { PYTHON_CANONICAL, canonicalJson, fingerprint, newId, sha256 } from "@/lib/portable/hash";
import * as researchHash from "@/lib/research/hash";
import { PYTHON_CANONICAL as researchPythonCanonical } from "@/lib/research/generation/templates/canonical";

const execute = promisify(execFile);
// Either variable names a Python; DLWAY_PYTHON is the portable project's, RESEARCH_PYTHON the Research module's (which has the same need).
const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;

describe("canonicalJson", () => {
  it("sorts keys at every level, writes no whitespace, and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 2, 1], c: null } })).toBe('{"a":{"c":null,"d":[3,2,1]},"b":1}');
  });

  it("sorts keys by UTF-16 code unit, so a character outside the BMP sorts before U+FFFF", () => {
    const text = canonicalJson({ "￿": 1, "🧪": 2, é: 3, B: 4, a: 5 });
    expect(text).toBe('{"B":4,"a":5,"é":3,"🧪":2,"￿":1}');
  });

  it("is independent of the order keys were inserted in", () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });

  it("writes numbers in ECMAScript's form", () => {
    expect(canonicalJson([1e-8, 1e-6, 1e21, 1.0, -0, 0.007])).toBe("[1e-8,0.000001,1e+21,1,0,0.007]");
  });
});

describe("sha256 and fingerprint", () => {
  it("matches the published SHA-256 test vector", async () => {
    expect(await sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("fingerprints the canonical form, so key order does not matter", async () => {
    expect(await fingerprint({ a: 1, b: [1, 2] })).toBe(await fingerprint({ b: [1, 2], a: 1 }));
    expect(await fingerprint({ a: 1 })).toBe(await sha256('{"a":1}'));
  });

  it("makes ids with a prefix that differ each time", () => {
    const [a, b] = [newId("run"), newId("run")];
    expect(a).toMatch(/^run-[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });
});

describe("the Research module's copies", () => {
  it("are the same functions, so nothing in Research changed", () => {
    expect(researchHash.canonicalJson).toBe(canonicalJson);
    expect(researchHash.sha256).toBe(sha256);
    expect(researchHash.fingerprint).toBe(fingerprint);
    expect(researchHash.newId).toBe(newId);
    expect(researchPythonCanonical).toBe(PYTHON_CANONICAL);
  });
});

describe.skipIf(!python)("TypeScript and Python agree on a hash", () => {
  const values: Record<string, unknown>[] = [
    { epsilon: 1e-8, small: 1e-6, large: 1e21, integer: 1.0, zero: -0, ordinary: 0.007, unicode: "é 🧪", list: [true, null, "x", 0.999] },
    { "￿": 1, "🧪": 2, é: 3, B: 4, a: { z: [1, { y: 2, x: 3 }], "": null } },
    { big: 9007199254740991, negative: -123.456, tiny: -1.5e-7, exp: 2.5e25, half: 0.5 },
  ];

  it.each(values.map((value, index) => [index, value] as const))("value %i", async (_index, value) => {
    const script = "import json,math,hashlib\n" + PYTHON_CANONICAL + "\nvalue=json.loads(" + JSON.stringify(JSON.stringify(value)) + ")\nprint(canonical(value))\nprint(hashlib.sha256(canonical(value).encode()).hexdigest())";
    // On Windows, Python prints in the console's code page and ends lines with "\r\n"; -I ignores PYTHONUTF8, so ask with -X.
    const { stdout } = await execute(python!, ["-I", "-X", "utf8", "-c", script]);
    const [text, digest] = stdout.trim().split(/\r?\n/);
    expect(text).toBe(canonicalJson(value));
    expect(digest).toBe(await fingerprint(value));
  });
});
