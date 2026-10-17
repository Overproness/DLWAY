#!/usr/bin/env node
// Reads the vitest JSON report of the parity suites (__tests__/parity) and fills in the Status column of
// feature-parity-pipelines/91-feature-parity-matrix.md, then prints (and, with --status, writes into STATUS.md) a summary of what was
// run, what was only checked by looking at the code, and what is missing.
//
//   node node_modules/vitest/vitest.mjs run __tests__/parity --reporter=json --outputFile=node_modules/.cache/parity-run.json
//   node scripts/parity-report.mjs node_modules/.cache/parity-run.json [--matrix <file>] [--status <file>] [--dry]
//
// How a step is read (the test titles start with the step: "[P03.S040] …"; a letter after the number — "[P03.S040b]" — is a part of the same step):
//   - a test that ran and passed counts as "executed". Its title says "[L1 workaround]" when the feature is only reached by a workaround; otherwise it is parity (L2).
//   - a test titled "[audited]" only checks that the code is there (files and words in them). It never counts as run: the step is marked with †.
//   - a todo test ("— MISSING: …") is a feature the tool does not have. A step with only those is L0; a step with a run test and a missing part is marked with *.
//   - a skipped test ("— OUT OF SCOPE: …") is a feature the tool cannot have by design (a server, accounts, a third party's service). A step with only those is ⊘; it is not counted as missing work, and a step with a run test and an out-of-scope part is marked with *.
//   - any failing test marks the step ✗, whatever else it has.
//   L3 (parity plus convenience) and L4 (better) are properties of the interface and are marked by hand, never by this script.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dry = args.includes("--dry");
const reportPath = args.find((a) => !a.startsWith("--") && a !== flag("--matrix") && a !== flag("--status"));
if (!reportPath) {
  console.error("usage: node scripts/parity-report.mjs <vitest json report> [--matrix file] [--status file] [--dry]");
  process.exit(2);
}
const matrixPath = resolve(flag("--matrix") ?? "feature-parity-pipelines/91-feature-parity-matrix.md");
const statusPath = flag("--status") ? resolve(flag("--status")) : null;

// ── read the tests ────────────────────────────────────────────────────────────────────────────────────────────────────
const report = JSON.parse(readFileSync(resolve(reportPath), "utf8"));
const tests = [];
const suiteFailures = [];
for (const file of report.testResults) {
  if (file.status === "failed" && file.assertionResults.length === 0) suiteFailures.push({ file: file.name, message: (file.message ?? "").split("\n")[0] });
  for (const t of file.assertionResults) {
    const m = /^\[([A-Z]\d{2}[^\]]*)\]/.exec(t.title) ?? /^\[(P\d{2}\.[^\]]+)\]/.exec(t.title);
    if (!m) continue;
    const id = m[1];
    const kind = t.title.includes(" — OUT OF SCOPE:") ? "out" : t.status === "todo" || t.title.includes(" — MISSING:") ? "gap" : /\[audited(, L1)?\]\s*$/.test(t.title) ? "audited" : "ok";
    tests.push({ id, kind, level1: /\[(L1 workaround|audited, L1)\]/.test(t.title), status: t.status, title: t.title, file: file.name.split("/").pop() });
  }
}

const stepOf = (id) => {
  const m = /^(P\d{2})\.(S\d{3})([a-z]?)$/.exec(id);
  return m ? { step: `${m[1]}.${m[2]}`, suffix: m[3] } : null;
};

// ── judge each matrix step ────────────────────────────────────────────────────────────────────────────────────────────
const groupOf = (id) =>
  /^P13\.F/.test(id) ? "P13 Stage F — the dashboards of the brief"
  : /^P18\.A/.test(id) ? "P18 Stage A — budgets at 1/50 size"
  : /^P20\.R2/.test(id) ? "P20 R2 — GlobalMart Full, defects D01–D30"
  : /^P20\.N/.test(id) ? "P20 — nodes of the master DAG"
  : /^P20\.R/.test(id) ? "P20 — run modes R1–R10"
  : id.replace(/^(P\d{2}\.[A-Za-z]+).*$/, "$1");
const bySteps = new Map();
const extra = new Map();
for (const t of tests) {
  const s = stepOf(t.id);
  const bucket = s ? bySteps : extra;
  const key = s ? s.step : groupOf(t.id);
  if (!bucket.has(key)) bucket.set(key, []);
  bucket.get(key).push({ ...t, suffix: s?.suffix ?? "" });
}

function judge(list) {
  const failed = list.filter((t) => t.status === "failed");
  if (failed.length) return { status: "✗", failed };
  const run = list.filter((t) => t.kind === "ok" && t.status === "passed");
  const audits = list.filter((t) => t.kind === "audited" && t.status === "passed");
  const gaps = list.filter((t) => t.kind === "gap");
  const outs = list.filter((t) => t.kind === "out");
  const skippedOk = list.filter((t) => t.kind !== "gap" && t.kind !== "out" && t.status !== "passed");
  if (skippedOk.length && !run.length && !audits.length) return { status: "☐", failed: [] };
  let level;
  let dagger = false;
  if (run.length) level = run.some((t) => !t.level1) ? "L2" : "L1";
  else if (audits.length) {
    level = audits.some((t) => !t.level1) ? "L2" : "L1";
    dagger = true;
  } else if (gaps.length) level = "L0";
  else if (outs.length) return { status: "⊘", failed: [] };
  else return { status: "☐", failed: [] };
  // an exact-id test that ran beats an audit of the same step: the step is run
  const partial = level !== "L0" && gaps.length + outs.length > 0;
  return { status: `${level}${dagger ? "†" : ""}${partial ? "*" : ""}`, failed: [] };
}

const verdict = new Map([...bySteps].map(([step, list]) => [step, judge(list)]));

// ── rewrite the matrix ────────────────────────────────────────────────────────────────────────────────────────────────
const matrixText = readFileSync(matrixPath, "utf8");
const eol = matrixText.includes("\r\n") ? "\r\n" : "\n";
const lines = matrixText.split(/\r?\n/);
const rows = [];
const LEGEND = "**Status written by `scripts/parity-report.mjs`:** `L2` run and passing · `L1` reached by a workaround · `L0` missing · `⊘` out of scope by design · `†` only the code was checked, nothing was run · `*` part of the step is missing · `✗` a test of the step fails · `☐` no test. L3 and L4 are marked by hand.";
let legendDone = false;
const out = lines.map((line) => {
  // the legend line is written afresh each time, so it always names every status the script can write
  if (line.startsWith("**Status written by")) return LEGEND;
  if (!legendDone && line.startsWith("**Status** legend") && !lines.some((l) => l.startsWith("**Status written by"))) {
    legendDone = true;
    return `${line}\n\n${LEGEND}`;
  }
  const m = /^\| (P\d{2}\.S\d{3}) \| (.*) \| ([^|]*) \|$/.exec(line);
  if (!m) return line;
  const cells = line.split("|").map((c) => c.trim());
  // | Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |  — read from the right, the feature text may hold a "|"
  const at = (fromEnd) => cells[cells.length - fromEnd];
  const status = verdict.get(m[1])?.status ?? "☐";
  rows.push({ step: m[1], star: at(8) === "★", present: { XL: at(7) === "●", KN: at(6) === "●", PBI: at(5) === "●", TB: at(4) === "●", OT: at(3) === "●" }, status });
  return `${line.slice(0, line.lastIndexOf("|", line.length - 2) + 1)} ${status} |`;
});

// the parity score table
const incumbents = [["Excel", "XL"], ["KNIME", "KN"], ["Power BI", "PBI"], ["Tableau", "TB"]];
const score = Object.fromEntries(incumbents.map(([name, key]) => {
  const mine = rows.filter((r) => r.present[key]);
  const complete = mine.filter((r) => r.status === "L2").length;
  const any = mine.filter((r) => /^L[12]/.test(r.status)).length;
  const run = mine.filter((r) => /^L[12](\*)?$/.test(r.status)).length;
  return [name, { features: mine.length, complete, run, any, star: mine.filter((r) => r.star).length }];
}));
for (let i = 0; i < out.length; i++) {
  const m = /^\| (Excel|KNIME|Power BI|Tableau) \| (\d+) \|\s*\|\s*\|\s*(?:0 \/ \d+ \(marked by hand\)|\/ \d+) \|$/.exec(out[i]);
  if (!m) continue;
  const s = score[m[1]];
  out[i] = `| ${m[1]} | ${s.features} | ${s.complete} | ${((100 * s.complete) / s.features).toFixed(1)}% | 0 / ${s.star} (marked by hand) |`;
}
if (!dry) writeFileSync(matrixPath, out.join(eol));

// ── the summary ───────────────────────────────────────────────────────────────────────────────────────────────────────
const count = (pred) => rows.filter(pred).length;
const pipelines = [...new Set(rows.map((r) => r.step.slice(0, 3)))].sort();
const table = ["| Pipeline | Steps | L2 | L2* | L1 | L1* | † (code only) | L0 | ⊘ out of scope | no test | ✗ |", "|---|---|---|---|---|---|---|---|---|---|---|"];
for (const p of pipelines) {
  const mine = rows.filter((r) => r.step.startsWith(p));
  const c = (pred) => mine.filter(pred).length;
  table.push(`| ${p} | ${mine.length} | ${c((r) => r.status === "L2")} | ${c((r) => r.status === "L2*")} | ${c((r) => r.status === "L1")} | ${c((r) => r.status === "L1*")} | ${c((r) => r.status.includes("†"))} | ${c((r) => r.status === "L0")} | ${c((r) => r.status === "⊘")} | ${c((r) => r.status === "☐")} | ${c((r) => r.status === "✗")} |`);
}
table.push(`| **All** | ${rows.length} | ${count((r) => r.status === "L2")} | ${count((r) => r.status === "L2*")} | ${count((r) => r.status === "L1")} | ${count((r) => r.status === "L1*")} | ${count((r) => r.status.includes("†"))} | ${count((r) => r.status === "L0")} | ${count((r) => r.status === "⊘")} | ${count((r) => r.status === "☐")} | ${count((r) => r.status === "✗")} |`);

const totals = {
  run: tests.filter((t) => t.kind === "ok" && t.status === "passed").length,
  audited: tests.filter((t) => t.kind === "audited" && t.status === "passed").length,
  gaps: tests.filter((t) => t.kind === "gap").length,
  out: tests.filter((t) => t.kind === "out").length,
  failed: tests.filter((t) => t.status === "failed").length,
};
const scoreTable = ["| Incumbent | Features of its in the matrix | Run, complete (L2) | Run, with a part missing (L2*) | Workaround (L1, L1*) | Code checked only (†) | Missing (L0) | Out of scope (⊘) |", "|---|---|---|---|---|---|---|---|"];
for (const [name, key] of incumbents) {
  const mine = rows.filter((r) => r.present[key]);
  const c = (pred) => mine.filter(pred).length;
  scoreTable.push(`| ${name} | ${mine.length} | ${c((r) => r.status === "L2")} (${((100 * c((r) => r.status === "L2")) / mine.length).toFixed(1)}%) | ${c((r) => r.status === "L2*")} | ${c((r) => /^L1\*?$/.test(r.status))} | ${c((r) => r.status.includes("†"))} | ${c((r) => r.status === "L0")} | ${c((r) => r.status === "⊘")} |`);
}
const extras = [...extra].map(([key, list]) => `| ${key} | ${list.filter((t) => t.kind === "ok" && t.status === "passed").length} | ${list.filter((t) => t.kind === "audited" && t.status === "passed").length} | ${list.filter((t) => t.kind === "gap").length} | ${list.filter((t) => t.kind === "out").length} | ${list.filter((t) => t.status === "failed").length} |`);
const failing = tests.filter((t) => t.status === "failed");

const summary = [
  `Tests in the parity suites: **${totals.run} run and passing**, **${totals.audited} code-presence checks passing** (not run), **${totals.gaps} missing features written down**, **${totals.out} out of scope by design** (skipped), **${totals.failed} failing**${suiteFailures.length ? `, ${suiteFailures.length} file(s) that did not load` : ""}.`,
  "",
  "### The matrix, by pipeline",
  ...table,
  "",
  "### By incumbent (steps the incumbent has; only a complete, run L2 counts as parity)",
  ...scoreTable,
  "",
  "### Checks outside the matrix's steps (the brief's dashboards, Full defects D01–D30, scale and master-DAG nodes)",
  "| Group | Run, passing | Code checked | Missing | Out of scope | Failing |",
  "|---|---|---|---|---|---|",
  ...extras,
  ...(failing.length ? ["", "### Failing", ...failing.map((t) => `- ${t.title} (${t.file})`)] : []),
  ...(suiteFailures.length ? ["", "### Files that did not load", ...suiteFailures.map((f) => `- ${f.file}: ${f.message}`)] : []),
].join("\n");

console.log(summary);
if (statusPath && existsSync(statusPath) && !dry) {
  const text = readFileSync(statusPath, "utf8");
  const begin = "<!-- parity-report:begin -->";
  const end = "<!-- parity-report:end -->";
  const block = `${begin}\n${summary}\n${end}`;
  const next = text.includes(begin) ? text.replace(new RegExp(`${begin}[\\s\\S]*?${end}`), block) : `${text}\n${block}\n`;
  writeFileSync(statusPath, next);
}
process.exit(failing.length || suiteFailures.length ? 1 : 0);
