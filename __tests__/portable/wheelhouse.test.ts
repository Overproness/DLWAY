// make_wheelhouse.py (module plan M14, §3.3): every exported design carries it, it builds the right `pip download` command (wheels only), and it refuses what cannot work. The command is
// looked at with --dry-run, so no network is used; Python is needed to run it (DLWAY_PYTHON), and the test is skipped without it.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAKE_WHEELHOUSE_PY, WHEELHOUSE_FILE } from "@/lib/portable/wheelhouse";

const python = process.env.DLWAY_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import sys"], { stdio: "ignore", timeout: 60000 });
    return true;
  } catch {
    return false;
  }
})();

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "dlway-wheelhouse-"));
  writeFileSync(join(dir, WHEELHOUSE_FILE), MAKE_WHEELHOUSE_PY);
  writeFileSync(join(dir, "requirements.txt"), "torch>=2.2\nnumpy>=1.26\n");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (...args: string[]) => spawnSync(python!, ["-X", "utf8", join(dir, WHEELHOUSE_FILE), "--dry-run", ...args], { encoding: "utf8", timeout: 60000, cwd: dir });

describe("the wheelhouse script", () => {
  it("is a file named make_wheelhouse.py that says what it does and never fetches a source distribution", () => {
    expect(WHEELHOUSE_FILE).toBe("make_wheelhouse.py");
    expect(MAKE_WHEELHOUSE_PY).toContain("--only-binary=:all:");
    expect(MAKE_WHEELHOUSE_PY).toContain("pip install --no-index --find-links wheelhouse");
    expect(MAKE_WHEELHOUSE_PY).not.toMatch(/--no-binary|setup\.py|--no-build-isolation/);
  });

  it.skipIf(!ready)("downloads wheels only, from the design's requirements, into wheelhouse", () => {
    const result = run();
    expect(result.status).toBe(0);
    const line = result.stdout.trim().split("\n")[0];
    expect(line).toMatch(/-m pip download -r .*requirements\.txt'? -d wheelhouse --only-binary=:all:$/);
  });

  it.skipIf(!ready)("states every constraint when the wheels are for another computer, and adds an index for a CUDA torch", () => {
    const result = run("--platform", "win_amd64", "--python-version", "3.11", "--torch-index", "https://download.pytorch.org/whl/cu126", "--dest", "wheels");
    expect(result.status).toBe(0);
    const line = result.stdout.trim().split("\n")[0];
    expect(line).toContain("-d wheels");
    expect(line).toContain("--platform win_amd64 --implementation cp --python-version 3.11 --abi cp311");
    expect(line).toContain("--extra-index-url https://download.pytorch.org/whl/cu126");
    expect(line).toContain("--only-binary=:all:");
  });

  it.skipIf(!ready)("refuses a platform without a Python version, with a sentence, instead of guessing", () => {
    const result = run("--platform", "win_amd64");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--platform needs --python-version");
  });

  it.skipIf(!ready)("is valid Python", () => {
    expect(() => execFileSync(python!, ["-m", "py_compile", join(dir, WHEELHOUSE_FILE)], { stdio: "pipe" })).not.toThrow();
  });
});
