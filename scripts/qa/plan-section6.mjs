// The browser scripts of transform_and_dashboard_plan.md §6 in one run, against the synthetic churn table (7,043 rows, __tests__/helpers/churnFixture.ts): every check loads the table
// into a fresh project, does what the plan's table says, and compares what it sees with numbers worked out in plain code from the same rows.
//
//   node scripts/qa/plan-section6.mjs                 all checks
//   node scripts/qa/plan-section6.mjs --only split,e2 some checks
//   BASE=http://localhost:3010 QA_TOOLS=D:/dlway-qa-tools node scripts/qa/plan-section6.mjs
//
// Exit code 0 when every check passed. Screenshots go to QA_OUT (default %TEMP%/dlway-qa).
import { closeBrowser, churn, open, projectWithCsv } from "./harness.mjs";
import { checks as batch1 } from "./checks-data.mjs";
import { checks as batch2 } from "./checks-models.mjs";
import { checks as batch3 } from "./checks-formula.mjs";
import { checks as batch4 } from "./checks-model.mjs";
import { checks as batch5 } from "./checks-prepflow.mjs";

const all = [...batch1, ...batch2, ...batch3, ...batch4, ...batch5];
const onlyArg = process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? (process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : "");
const wanted = onlyArg ? new Set(onlyArg.split(",").map((s) => s.trim())) : null;

const table = await churn();
const summary = [];
for (const c of all) {
  if (wanted && !wanted.has(c.id)) continue;
  console.log(`\n== ${c.id}: ${c.title}`);
  const started = Date.now();
  const ctx = await open(c.id, c.viewport);
  let crashed = null;
  try {
    if (!c.skipProject) await projectWithCsv(ctx.page, c.csv ? c.csv(table) : table.csv);
    await c.run({ ...ctx, table });
  } catch (err) {
    crashed = err instanceof Error ? err.message.split("\n")[0] : String(err);
    ctx.check("ran to the end", false, crashed);
    await ctx.shot("crash");
  }
  if (ctx.errors.length) console.log("  console/page errors:\n    " + ctx.errors.slice(0, 5).join("\n    "));
  const failed = ctx.results.filter((r) => !r.ok).length;
  summary.push({ id: c.id, title: c.title, checks: ctx.results.length, failed, seconds: Math.round((Date.now() - started) / 1000), errors: ctx.errors.length });
  await ctx.close();
}
await closeBrowser();

console.log("\n== Summary");
for (const s of summary) console.log(`${s.failed === 0 ? "PASS" : "FAIL"}  ${s.id.padEnd(14)} ${String(s.checks - s.failed).padStart(2)}/${String(s.checks).padEnd(2)} checks  ${String(s.seconds).padStart(3)}s  ${s.title}${s.errors ? `  (${s.errors} console errors)` : ""}`);
const bad = summary.filter((s) => s.failed > 0).length;
console.log(bad === 0 ? "\nAll checks passed." : `\n${bad} of ${summary.length} scripts failed.`);
process.exit(bad === 0 ? 0 : 1);
