// Runs the program a custom step is turned into, for real: Python in a real interpreter and JavaScript the way the sandbox worker does (a Function over `hubData`). What the tests check is the same
// source the browser's sandboxes are given, not a stand-in for it.

import { spawnSync } from "node:child_process";
import type { CustomSourceRunner } from "../../lib/ml/preprocessing/customSteps/runtime";

const HARNESS = [
  "import json, sys",
  "payload = json.load(sys.stdin)",
  "ns = {'df': payload['rows'], '__name__': '__custom__'}",
  "exec(compile(payload['source'], 'custom-step', 'exec'), ns)",
  "print(json.dumps(ns['df']))",
].join("\n");

export const realRunner: CustomSourceRunner = async (language, source, rows) => {
  if (language === "python") {
    const result = spawnSync("python", ["-I", "-c", HARNESS], { input: JSON.stringify({ source, rows }), encoding: "utf8", maxBuffer: 1 << 28 });
    if (result.status !== 0) {
      // The sandbox reports the last line of the traceback; so does this.
      const lines = result.stderr.trim().split("\n");
      throw new Error(lines[lines.length - 1] || "Python failed");
    }
    return JSON.parse(result.stdout.trim().split("\n").pop()!);
  }
  const fn = new Function("hubData", source);
  const out = await fn(structuredClone(rows));
  return Array.isArray(out) ? out : [];
};

/** Whether `python` can import these modules here. */
export function pythonHas(...modules: string[]): boolean {
  const result = spawnSync("python", ["-I", "-c", modules.map((m) => `import ${m}`).join("; ")], { encoding: "utf8" });
  return result.status === 0;
}
