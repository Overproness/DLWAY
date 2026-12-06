import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, fingerprint } from "@/lib/portable/hash";
import { RUNNER_FILES, RUNNER_SHA256 } from "@/lib/portable/runner/files.generated";
import { RUNNER_TEMPLATE } from "@/lib/portable/schema";

const SOURCE = join(process.cwd(), "lib/portable/runner/python");
const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;

describe("the bundled runner (lib/portable/runner/files.generated.ts)", () => {
  it("is what scripts/build-portable-runner.mjs makes of the Python files (run: npm run build:portable-runner)", () => {
    expect(() => execFileSync(process.execPath, ["scripts/build-portable-runner.mjs", "--check"], { cwd: process.cwd(), stdio: "pipe" })).not.toThrow();
  });

  it("holds the five commands, the shared module, the out-of-memory guard and the X-ray, with the canonical-JSON function filled in from hash.ts", () => {
    expect(Object.keys(RUNNER_FILES).sort()).toEqual(["common.py", "dlway_explain.py", "dlway_oom.py", "dlway_xray.py", "evaluate.py", "predict.py", "probe_memory.py", "self_check.py", "train.py"]);
    // The guard is one file for every host: the runner's copy is the one in lib/training/oom.
    expect(Object.keys(RUNNER_FILES).sort()).toEqual([...readdirSync(SOURCE).filter((f) => f.endsWith(".py")), "dlway_oom.py"].sort());
    expect(RUNNER_FILES["dlway_oom.py"]).toBe(readFileSync(join(process.cwd(), "lib/training/oom/python/dlway_oom.py"), "utf8").replace(/\r\n/g, "\n"));
    expect(RUNNER_FILES["common.py"]).toContain("def canonical(value):");
    expect(RUNNER_FILES["common.py"]).not.toContain("@@");
    expect(RUNNER_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("names the template the schemas name", () => {
    expect(RUNNER_FILES["common.py"]).toContain(`RUNNER_VERSION = "${RUNNER_TEMPLATE}"`);
  });

  it("is plain text a Python file can be written from: no carriage returns, a docstring on each command", () => {
    for (const [name, text] of Object.entries(RUNNER_FILES)) {
      expect(text, name).not.toContain("\r");
      expect(text.startsWith('"""'), name).toBe(true);
    }
  });
});

describe.skipIf(!python)("the runner's Python", () => {
  it("compiles, every file, under this interpreter", () => {
    // The bundled text, not the source folder: the guard's one source is in lib/training/oom, and the runner holds a copy of it.
    for (const [name, text] of Object.entries(RUNNER_FILES)) {
      expect(() => execFileSync(python!, ["-c", "import sys; compile(sys.stdin.read(), sys.argv[1], 'exec')", name], { input: text, stdio: ["pipe", "pipe", "pipe"] }), name).not.toThrow();
    }
  });

  it("hashes canonical JSON exactly as TypeScript does (the contract every irHash, config and manifest rests on)", async () => {
    const values = [{ b: 1, a: [1.5, -0, 1e21, 1e-7, "é😀", null, true] }, { "😀": 1, "￿": 2, a: { z: [], y: {} } }, [0.1, 100, 123456789012345680000], "plain"];
    const dir = mkdtempSync(join(tmpdir(), "dlway-canon-"));
    try {
      // The bundled files, not the source: the source's canonical-JSON function is a placeholder until the build fills it in.
      for (const [name, text] of Object.entries(RUNNER_FILES)) writeFileSync(join(dir, name), text);
      const script = join(dir, "check.py");
      writeFileSync(script, `import json, sys\nsys.path.insert(0, ${JSON.stringify(dir)})\nfrom common import digest\nprint(json.dumps([digest(v) for v in json.loads(sys.argv[1])]))\n`);
      const out = JSON.parse(execFileSync(python!, [script, JSON.stringify(values)], { encoding: "utf8" }));
      for (const [i, value] of values.entries()) expect(out[i], canonicalJson(value)).toBe(`sha256:${await fingerprint(value)}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(readFileSync(join(SOURCE, "common.py"), "utf8")).toContain("# @@PYTHON_CANONICAL@@");
  });
});
