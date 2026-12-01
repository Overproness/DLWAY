// Turns the files scripts/backend-spread.mjs wrote into the spreads the capsule's tolerances are set from.
//
//   node scripts/backend-spread-report.mjs spread-intel.json spread-rtx3050.json [--md out.md]
//
// For every model family it compares final-epoch numbers across: the same backend run twice (repeatability), different backends on one device, and the same backend on different
// devices (files). For each comparison: the largest accuracy difference, the largest loss difference (absolute and as a share of the first run's), and the least agreement between
// the predicted classes of the 400 held-out rows.
import fs from "node:fs";

const mdAt = process.argv.indexOf("--md");
const mdOut = mdAt >= 0 ? process.argv[mdAt + 1] : null;
const files = process.argv.slice(2).filter((a, i) => !a.startsWith("--") && i + 2 !== mdAt + 1);
if (files.length === 0) throw new Error("give at least one spread file");
const sets = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
const ok = (r) => !r.skipped && !r.error && r.loss?.length;
const final = (r) => ({ loss: r.loss.at(-1), acc: r.accuracy?.length ? r.accuracy.at(-1) : null, held: r.heldOutAccuracy ?? null, heldLoss: r.heldOutLoss ?? null });
const agreement = (a, b) => (a.predictions && b.predictions && a.predictions.length === b.predictions.length ? [...a.predictions].filter((c, i) => c === b.predictions[i]).length / a.predictions.length : null);

function compare(a, b) {
  const fa = final(a);
  const fb = final(b);
  const lossAbs = Math.abs(fa.loss - fb.loss);
  return {
    lossAbs,
    lossRel: lossAbs / Math.max(1e-12, Math.abs(fa.loss)),
    accAbs: fa.acc != null && fb.acc != null ? Math.abs(fa.acc - fb.acc) : null,
    heldAbs: fa.held != null && fb.held != null ? Math.abs(fa.held - fb.held) : null,
    agreement: agreement(a, b),
    curveMaxRel: Math.max(...a.loss.map((v, i) => Math.abs(v - b.loss[i]) / Math.max(1e-12, Math.abs(v)))),
  };
}

const rows = [];
const add = (kind, family, left, right, c) => rows.push({ kind, family, left, right, ...c });
for (const set of sets) {
  const by = new Map();
  for (const run of set.runs.filter(ok)) {
    const key = `${run.family}|${run.backend}`;
    by.set(key, [...(by.get(key) ?? []), run]);
  }
  const families = [...new Set(set.runs.map((r) => r.family))];
  const backends = [...new Set(set.runs.map((r) => r.backend))];
  for (const family of families) {
    for (const backend of backends) {
      const runs = by.get(`${family}|${backend}`) ?? [];
      if (runs.length >= 2) add("same backend, run twice", family, `${set.label} ${backend}`, `${set.label} ${backend}`, compare(runs[0], runs[1]));
    }
    for (let i = 0; i < backends.length; i++)
      for (let j = i + 1; j < backends.length; j++) {
        const a = (by.get(`${family}|${backends[i]}`) ?? [])[0];
        const b = (by.get(`${family}|${backends[j]}`) ?? [])[0];
        if (a && b) add("different backend, same device", family, `${set.label} ${backends[i]}`, `${set.label} ${backends[j]}`, compare(a, b));
      }
  }
}
for (let i = 0; i < sets.length; i++)
  for (let j = i + 1; j < sets.length; j++)
    for (const run of sets[i].runs.filter(ok)) {
      const other = sets[j].runs.filter(ok).find((r) => r.family === run.family && r.backend === run.backend && r.repeat === run.repeat);
      if (other && run.backend !== "cpu" && run.backend !== "wasm") add("same backend, different device", run.family, `${sets[i].label} ${run.backend}`, `${sets[j].label} ${run.backend}`, compare(run, other));
      if (other && (run.backend === "cpu" || run.backend === "wasm") && run.repeat === 0) add("same backend, different device", run.family, `${sets[i].label} ${run.backend}`, `${sets[j].label} ${run.backend}`, compare(run, other));
    }

const kinds = ["same backend, run twice", "same backend, different device", "different backend, same device"];
const fmt = (v, d = 4) => (v == null ? "n/a" : v === 0 ? "0" : Math.abs(v) < 1e-3 ? v.toExponential(1) : v.toFixed(d));
const lines = [];
for (const kind of kinds) {
  const group = rows.filter((r) => r.kind === kind);
  if (group.length === 0) continue;
  const worst = (pick, max = true) => group.map(pick).filter((v) => v != null).reduce((m, v) => (max ? Math.max(m, v) : Math.min(m, v)), max ? 0 : 1);
  lines.push(`### ${kind} (${group.length} comparisons)`, "", `largest final-loss difference ${fmt(worst((r) => r.lossAbs))} (${fmt(worst((r) => r.lossRel) * 100, 2)}% of the first), largest accuracy difference ${fmt(worst((r) => r.accAbs))}, largest held-out accuracy difference ${fmt(worst((r) => r.heldAbs))}, least agreement ${fmt(worst((r) => r.agreement, false), 4)}, largest per-epoch loss difference ${fmt(worst((r) => r.curveMaxRel) * 100, 2)}%`, "");
  lines.push("| family | left | right | loss diff | loss diff % | accuracy diff | held-out diff | agreement |", "|---|---|---|---|---|---|---|---|");
  for (const r of group) lines.push(`| ${r.family} | ${r.left} | ${r.right} | ${fmt(r.lossAbs)} | ${fmt(r.lossRel * 100, 2)} | ${fmt(r.accAbs)} | ${fmt(r.heldAbs)} | ${fmt(r.agreement, 4)} |`);
  lines.push("");
}
const text = lines.join("\n");
console.log(text);
if (mdOut) fs.writeFileSync(mdOut, text);
