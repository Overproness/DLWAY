// Opt-in: a formula must give the same cell as JavaScript and as the pandas code the Transform window shows. Runs the generated expressions in a real Python with pandas over the
// same awkward table the SQL parity test uses (numbers written as text, Yes/No words, blanks, hex and underscores that only look like numbers, ...), as it comes from a JSON
// source and again with every column as plain objects, so the fast paths for numeric columns and the slow ones for mixed columns are both held to the engine.
// Skipped unless DLWAY_LIVE_PYTHON=1 (needs `python` with pandas and numpy on the PATH).
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { formulaToPandas } from "../../lib/formula/pandas";
import { FORMULA_PYTHON_RUNTIME } from "../../lib/formula/pythonRuntime";
import { FORMULA_PYTHON_DATES } from "../../lib/formula/pythonDates";
import { FORMULA_PYTHON_ROWS } from "../../lib/formula/pythonRows";
import { FORMULA_PYTHON_TEXT } from "../../lib/formula/pythonText";
import { EXTRA, FIXED, buildRows, dataFrame, generator } from "../helpers/formulaFuzz";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";

describe.skipIf(!ENABLED)("a formula gives the same cells as JavaScript and as the pandas code view", { timeout: 600_000 }, () => {
  it("fixed list and random formulas, on a JSON-shaped frame and on plain objects", () => {
    const rows = buildRows();
    const df = dataFrame(rows);
    const jobs: { formula: string; expression: string; tolerance: number }[] = [];
    const declined = new Map<string, number>();
    const consider = (formula: string, tolerance = 0) => {
      const translated = formulaToPandas(formula);
      if (!translated.ok) declined.set(translated.reason, (declined.get(translated.reason) ?? 0) + 1);
      else jobs.push({ formula, expression: translated.expression, tolerance });
    };
    for (const { formula, tolerance } of [...FIXED, ...EXTRA]) if (formula) consider(formula, tolerance);
    const next = generator(Number(process.env.DLWAY_FUZZ_SEED ?? 20260512));
    const count = Number(process.env.DLWAY_FUZZ_COUNT ?? 700);
    for (let i = 0; i < count; i++) consider(next());

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-formula-py-"));
    try {
      fs.writeFileSync(path.join(dir, "runtime.py"), FORMULA_PYTHON_RUNTIME + FORMULA_PYTHON_DATES + FORMULA_PYTHON_TEXT + FORMULA_PYTHON_ROWS);
      fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify(rows));
      fs.writeFileSync(path.join(dir, "jobs.json"), JSON.stringify(jobs.map((j) => j.expression)));
      fs.writeFileSync(
        path.join(dir, "run.py"),
        [
          "import json",
          "exec(open('runtime.py', encoding='utf-8').read())",
          "rows = json.load(open('rows.json', encoding='utf-8'))",
          "jobs = json.load(open('jobs.json', encoding='utf-8'))",
          "frames = {'json': pd.DataFrame(rows), 'objects': pd.DataFrame(rows).astype(object)}",
          "def clean(v):",
          "    if _f_is_null(v): return None",
          "    if _f_is_bool(v): return bool(v)",
          "    if _f_is_number(v): return float(v)",
          "    return v",
          "out = {}",
          "for flavor, frame in frames.items():",
          "    results = []",
          "    for expression in jobs:",
          "        namespace = dict(globals())",
          "        namespace['df'] = frame",
          "        try:",
          "            value = _f_finish(eval(expression, namespace), frame)",
          "            results.append({'ok': True, 'values': [clean(v) for v in value.tolist()]})",
          "        except Exception as error:",
          "            results.append({'ok': False, 'error': repr(error)[:300]})",
          "    out[flavor] = results",
          "json.dump(out, open('out.json', 'w'), allow_nan=False)",
        ].join("\n"),
      );
      execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe", maxBuffer: 1 << 28 });
      const out = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as Record<string, { ok: boolean; values?: unknown[]; error?: string }[]>;

      const failures: string[] = [];
      jobs.forEach((job, k) => {
        const js = evaluateFormulaColumn(df, job.formula);
        if (js.error) {
          failures.push(`${job.formula}\n  JavaScript failed: ${js.error}`);
          return;
        }
        // A column of both numbers and text is a text column; the numbers in it are written as JavaScript writes them.
        const kinds = new Set(js.values.filter((v) => v !== null).map((v) => typeof v));
        const expected = kinds.size > 1 ? js.values.map((v) => (v === null ? null : String(v))) : js.values;
        for (const flavor of Object.keys(out)) {
          const result = out[flavor][k];
          if (!result.ok) {
            failures.push(`${job.formula} [${flavor}]\n  Python failed: ${result.error}\n  ${job.expression.slice(0, 300)}`);
            continue;
          }
          for (let r = 0; r < rows.length; r++) {
            const a = expected[r];
            const b = result.values![r];
            const equal = a === null || a === undefined ? b === null : typeof a === "number" && typeof b === "number" ? a === b || Math.abs(a - b) <= job.tolerance * Math.max(1, Math.abs(a), Math.abs(b)) : a === b;
            if (!equal) {
              failures.push(`${job.formula} [${flavor}]\n  row ${r} ${JSON.stringify(rows[r])}\n  JS     = ${JSON.stringify(a)}\n  Python = ${JSON.stringify(b)}\n  ${job.expression.slice(0, 300)}`);
              break;
            }
          }
        }
      });
      if (process.env.DLWAY_LIVE_LOG) fs.appendFileSync(process.env.DLWAY_LIVE_LOG, `pandas: translated ${jobs.length}, declined ${[...declined.values()].reduce((a, b) => a + b, 0)}\n${[...declined].map(([why, n]) => `  ${n} x ${why}`).join("\n")}\n`);
      expect(failures.slice(0, 10).join("\n\n")).toBe("");
      expect(jobs.length).toBeGreaterThan((FIXED.length + EXTRA.length + count) * 0.8);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
