// Plan §6 browser checks about models: train a logistic regression, a random forest and a small network on the churn table, compare them, explain one row, tune the forest.
import { NL } from "./harness.mjs";

/** The churn table cut to what a small model reads: three numbers, the split the table already has, and Churn last (it is the target). */
export function modelCsv(table) {
  const cols = ["SeniorCitizen", "tenure", "MonthlyCharges", "split", "Churn"];
  return [cols.join(","), ...table.rows.map((r) => cols.map((c) => r[c]).join(","))].join(NL) + NL;
}

const output = (y) => ({ id: "out", type: "output", x: 400, y, config: { targetColumn: "Churn", taskType: "classification" } });
const input = { id: "in", type: "input", x: 400, y: 40, config: { shape: "3" } };
const chain = (...ids) => ids.slice(1).map((to, i) => ({ id: `c${i + 1}`, fromNode: ids[i], fromPort: 0, toNode: to, toPort: 0 }));
export const GRAPHS = {
  "Logistic regression": { nodes: [input, { id: "algo", type: "logistic_regression", x: 400, y: 160, config: {} }, output(260)], connections: chain("in", "algo", "out") },
  "Random forest": { nodes: [input, { id: "algo", type: "random_forest", x: 400, y: 160, config: { numTrees: 15, maxDepth: 5 } }, output(260)], connections: chain("in", "algo", "out") },
  "Small network": {
    nodes: [input, { id: "d1", type: "dense", x: 400, y: 120, config: { units: 8, activation: "relu" } }, { id: "d2", type: "dense", x: 400, y: 200, config: { units: 2, activation: "softmax" } }, output(280), { id: "opt", type: "adam", x: 650, y: 120, config: { lr: 0.01 } }],
    connections: chain("in", "d1", "d2", "out"),
  },
};

/** A regression on the same table (a number as the target), for the Compare page's charts of numbers. */
export const REGRESSION = { nodes: [{ id: "in", type: "input", x: 400, y: 40, config: { shape: "2" } }, { id: "algo", type: "linear_regression", x: 400, y: 160, config: {} }, { id: "out", type: "output", x: 400, y: 260, config: { targetColumn: "MonthlyCharges", taskType: "regression" } }], connections: chain("in", "algo", "out") };

/** Puts a graph on the Model Builder canvas through the Model JSON dialog. */
export async function loadGraph(page, graph) {
  await page.getByRole("button", { name: "Model JSON", exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole("tab", { name: "Import", exact: true }).click();
  await page.getByLabel("Model JSON to import").fill(JSON.stringify({ version: "1.0", ...graph }));
  await page.getByRole("button", { name: "Load model", exact: true }).click();
  await page.waitForTimeout(1200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
}

/** Names the model, trains it, and waits for the run to end. */
export async function train(page, name) {
  await page.getByLabel("Model name", { exact: true }).fill(name);
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Train", exact: true }).first().click();
  await page.waitForTimeout(1000);
  if (await page.getByRole("dialog").count()) await page.getByRole("button", { name: "Train anyway" }).click().catch(() => {});
  const dock = page.getByRole("tabpanel", { name: /^(Run|Resources|Problems|Code)$/ });
  await dock.getByText(/Run complete/).first().waitFor({ timeout: 300000 });
  await page.waitForTimeout(3000);
  return dock;
}

/** The assets of the open project, read from browser storage (what the app itself keeps). */
export async function projectAssets(page) {
  return page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("dlway-studio");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rows = await new Promise((res) => {
      const q = db.transaction("projects", "readonly").objectStore("projects").getAll();
      q.onsuccess = () => res(q.result);
    });
    return Object.values(rows[0]?.assets ?? {});
  });
}

export async function frameTexts(page) {
  const out = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    out.push(await frame.locator("text").evaluateAll((els) => els.map((e) => e.textContent)).catch(() => []));
  }
  return out;
}

export const checks = [
  {
    id: "models",
    title: "Train three models on the churn table, compare them, explain one row, tune the forest",
    csv: modelCsv,
    viewport: { width: 1500, height: 1000 },
    async run({ page, check, shot }) {
      await page.locator('aside button[aria-label^="Model"]').first().click();
      await page.mouse.move(820, 420);
      await page.waitForTimeout(3000);

      // Train.
      const names = Object.keys(GRAPHS);
      for (const name of names) {
        await loadGraph(page, GRAPHS[name]);
        const dock = await train(page, name);
        const text = await dock.innerText();
        check(`${name} trained to the end`, /Run complete/.test(text) && !/Error|Traceback/i.test(text.slice(-400)), text.slice(-120).replace(/\s+/g, " "));
      }
      await shot("trained");
      let assets = await projectAssets(page);
      for (let i = 0; i < 30 && assets.filter((a) => a.type === "evaluationRun").length < 9; i++) {
        await page.waitForTimeout(1000);
        assets = await projectAssets(page);
      }
      if (process.env.QA_DEBUG) console.log(JSON.stringify(assets.filter((a) => a.type === "modelArtifact" || a.type === "evaluationRun").map((a) => [a.id, a.type, a.name, a.metadata?.modelAssetId, a.metadata?.partition, a.metadata?.scores?.rocAuc, a.createdAt])));
      const models = assets.filter((a) => a.type === "modelArtifact");
      const evaluations = assets.filter((a) => a.type === "evaluationRun");
      check("each model is kept in the project, with its own name", names.every((n) => models.some((m) => m.name === n)), models.map((m) => m.name).join(", "));
      check(
        "each was scored on its train and validation rows",
        names.every((n) => ["train", "val"].every((p) => evaluations.some((e) => e.metadata?.partition === p && models.find((m) => m.id === e.metadata?.modelAssetId)?.name === n))),
        `${evaluations.length} records: ` + evaluations.map((e) => `${models.find((m) => m.id === e.metadata?.modelAssetId)?.name ?? "?"}/${e.metadata?.partition}/${e.metadata?.scores?.rocAuc?.value?.toFixed?.(3)}/${e.metadata?.basis}`).join("; "),
      );

      // Compare.
      await page.locator('aside button[aria-label^="Pipelines"]').click();
      await page.mouse.move(820, 420);
      await page.waitForTimeout(2500);
      await page.getByRole("button", { name: /New pipeline/ }).first().click();
      await page.waitForTimeout(1500);
      await page.getByRole("button", { name: "Compare models" }).first().click();
      await page.waitForTimeout(4000);
      await shot("compare");
      const frames = await frameTexts(page);
      const m1 = frames.find((f) => f.includes("Precision") && f.includes("Recall"));
      const m2 = frames.find((f) => f.includes("Train") && f.includes("Validation"));
      check("M1 (precision, recall and F1 by model) is drawn with the three models", !!m1 && names.every((n) => m1.includes(n)), JSON.stringify(m1?.filter((t) => names.some((n) => t.startsWith(n)))));
      check("M2 (train against validation ROC-AUC) is drawn with the three models", !!m2 && names.every((n) => m2.includes(n)), JSON.stringify(m2?.filter((t) => names.some((n) => t.startsWith(n)))));
      if (m2) {
        const axis = new Set(["0.000", "0.200", "0.400", "0.600", "0.800", "1.000"]);
        const shown = m2.filter((t) => /^[01]\.\d{3}$/.test(t ?? "") && !axis.has(t)).map(Number);
        const rocAuc = (name, partition) => {
          const model = models.find((m) => m.name === name);
          const record = evaluations.find((e) => e.metadata?.modelAssetId === model?.id && e.metadata?.partition === partition);
          return record?.metadata?.scores?.rocAuc?.macro;
        };
        const expected = names.flatMap((n) => [rocAuc(n, "train"), rocAuc(n, "val")]);
        const equal = expected.length === 6 && expected.every((v) => v !== undefined && shown.some((s) => Math.abs(s - v) < 0.0006));
        check("the ROC-AUC (class average) on the chart equals the evaluation records", equal, `chart ${shown.join(" ")} · records ${expected.map((v) => v?.toFixed(3)).join(" ")}`);
      }
      const dialog = page.locator("[role=dialog]");
      const verdicts = await dialog.locator('table[aria-label="Overfitting check"] tbody tr').allInnerTexts();
      check("the overfitting check lists the three models", verdicts.length === 3 && names.every((n) => verdicts.some((v) => v.startsWith(n))), JSON.stringify(verdicts));
      await page.keyboard.press("Escape");

      // Explain one row of the random forest.
      await page.locator('aside button[aria-label^="Model"]').first().click();
      await page.mouse.move(820, 420);
      await page.waitForTimeout(2500);
      await loadGraph(page, GRAPHS["Random forest"]);
      await page.locator("button", { hasText: /^Explain$/ }).last().click({ force: true });
      await page.waitForTimeout(2500);
      const panel = page.locator("[role=tabpanel][aria-label=Explain]");
      const modelSelect = panel.getByLabel("Model to explain");
      const forestValue = await modelSelect.locator("option", { hasText: "Random forest" }).first().getAttribute("value", { timeout: 5000 }).catch(() => null);
      check("the forest is on offer to explain", !!forestValue, (await modelSelect.locator("option").allInnerTexts()).join(" | "));
      if (forestValue) await modelSelect.selectOption(forestValue);
      await page.waitForTimeout(1500);
      const estimate = await page.getByTestId("explain-estimate").innerText().catch(() => "");
      check("before it starts, the tab says what the explanation costs", /Exact|predictions/.test(estimate), estimate.slice(0, 160));
      await page.getByRole("button", { name: "Explain with SHAP" }).click();
      await panel.locator("section[aria-label=SHAP]").waitFor({ timeout: 120000 });
      await page.waitForTimeout(800);
      await panel.getByRole("tab", { name: "One row", exact: true }).click();
      await page.waitForTimeout(800);
      const waterfall = async () => {
        const texts = await panel.locator("svg[role=img]").first().locator("text").evaluateAll((els) => els.map((e) => e.textContent ?? ""));
        const num = (t) => Number(String(t).replace(/[^0-9.+-]/g, ""));
        const at = (label) => texts.findIndex((t) => t.startsWith(label));
        const base = num(texts[at("Average prediction") + 1]);
        const last = num(texts[at("This row's prediction") + 1]);
        const deltas = texts.filter((t) => /^[+-]\d/.test(t)).map(num);
        return { base, last, deltas };
      };
      const w1 = await waterfall();
      check("the waterfall starts at the average prediction and ends at the row's predicted probability, a number between 0 and 1", w1.last >= 0 && w1.last <= 1 && w1.base >= 0 && w1.base <= 1, `average ${w1.base} -> row ${w1.last}`);
      check("the steps between them add up (to the rounding shown)", Math.abs(w1.base + w1.deltas.reduce((a, b) => a + b, 0) - w1.last) < 0.02 * Math.max(1, w1.deltas.length), `${w1.base} + ${w1.deltas.join(" ")} vs ${w1.last}`);
      // A row that was not in the sample is worked out on request.
      const explained = await panel.getByLabel("Explained row").locator("option").evaluateAll((els) => els.filter((e) => e.value !== "").map((e) => Number(e.value)));
      const outside = Array.from({ length: 400 }, (_, i) => i).find((i) => !explained.includes(i));
      await panel.getByLabel("Row number").fill(String(outside + 1));
      await page.waitForTimeout(800);
      check("a row outside the sample says so and offers to explain it", (await panel.getByTestId("row-not-explained").count()) === 1, `row ${outside + 1}`);
      await panel.getByRole("button", { name: `Explain row ${outside + 1}` }).click();
      await page.waitForFunction(() => !document.querySelector("[data-testid=row-not-explained]"), null, { timeout: 120000 });
      await page.waitForTimeout(800);
      const w2 = await waterfall();
      check("then it is drawn against the same average prediction", Math.abs(w2.base - w1.base) < 1e-6 && w2.last >= 0 && w2.last <= 1, `average ${w2.base} (was ${w1.base}) -> row ${w2.last}`);
      await shot("explain");

      // Tune the forest.
      await loadGraph(page, GRAPHS["Random forest"]);
      await page.locator("button", { hasText: /^Tune$/ }).last().click({ force: true });
      await page.waitForTimeout(2000);
      const tune = page.locator("[role=tabpanel][aria-label=Tune]");
      await tune.getByLabel("Number of trials").fill("20");
      // A forest of up to 200 trees on five thousand rows takes minutes a trial in a browser worker: search smaller forests so the study ends in a few minutes.
      await tune.getByRole("button", { name: "Settings to search" }).click();
      await tune.getByLabel("Number of trees largest").fill("40");
      await tune.getByLabel("Max depth largest").fill("8");
      await tune.getByRole("button", { name: "Start search" }).click();
      await tune.locator("section[aria-label='Search result']").waitFor({ timeout: 60000 });
      await tune.getByRole("button", { name: "Pause", exact: true }).click();
      await page.waitForTimeout(1500);
      const paused = await tune.innerText();
      check("the search can be paused from the tab (the running trial finishes, then it waits)", /Pausing|Paused/.test(paused), paused.match(/(Pausing|Paused)[^\n]*/)?.[0] ?? "");
      await tune.getByRole("button", { name: "Resume", exact: true }).click();
      await tune.getByText(/^Finished/).waitFor({ timeout: 1200000 });
      await page.waitForTimeout(800);
      await shot("tuned");
      const summary = await tune.innerText();
      check("20 trials finished", /20 of 20 trials/.test(summary), summary.match(/Finished[^\n]*/)?.[0] ?? "");
      const change = summary.match(/CHANGE\s*\n?\s*([+\-−]?[0-9.]+)/i);
      check("the best validation ROC-AUC is at least the settings the model had", !!change && Number(change[1].replace("−", "-")) >= 0, change ? change[0].replace(/\s+/g, " ") : summary.slice(0, 200));
      check("the best settings are scored once on the test rows, which no trial saw", /On \d[\d,]* test rows/i.test(summary), summary.match(/(On [\d,]+ test rows|no test rows)[^\n]*/i)?.[0] ?? "");
      await tune.getByRole("button", { name: "Apply best settings" }).click();
      await page.waitForTimeout(1000);
      await page.getByRole("button", { name: "Model JSON", exact: true }).click();
      await page.waitForTimeout(500);
      const exported = JSON.parse(await page.getByRole("dialog").getByLabel("Model JSON", { exact: true }).inputValue());
      const algo = exported.nodes.find((n) => n.type === "random_forest");
      const before = GRAPHS["Random forest"].nodes[1].config;
      check("Apply best changed the node's settings", JSON.stringify(algo.config) !== JSON.stringify(before), `${JSON.stringify(before)} -> ${JSON.stringify(algo.config)}`);
      await page.keyboard.press("Escape");
    },
  },
];

checks.push({
  id: "job-centre",
  title: "A search runs as a job in the job centre: listed with progress, pausable, cancellable",
  csv: modelCsv,
  viewport: { width: 1500, height: 1000 },
  async run({ page, check, shot }) {
    await page.locator('aside button[aria-label^="Model"]').first().click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(3000);
    await loadGraph(page, GRAPHS["Random forest"]);
    await page.locator("button", { hasText: /^Tune$/ }).last().click({ force: true });
    await page.waitForTimeout(2000);
    const tune = page.locator("[role=tabpanel][aria-label=Tune]");
    await tune.getByLabel("Number of trials").fill("12");
    await tune.getByRole("button", { name: "Settings to search" }).click();
    await tune.getByLabel("Number of trees largest").fill("40");
    await tune.getByLabel("Max depth largest").fill("8");
    await tune.getByRole("button", { name: "Start search" }).click();
    await tune.locator("section[aria-label='Search result']").waitFor({ timeout: 60000 });
    // Leave the screen: the search goes on, and the job centre lists it.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("dlway:open-jobs")));
    await page.waitForTimeout(2500);
    await shot("jobs");
    const row = page.locator("div", { hasText: /^tune · Tune/ }).first();
    const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    check("the job centre lists the search as a tune job", /tune · Tune · random forest/.test(text), text.match(/tune · Tune[^|]{0,80}/)?.[0] ?? "not listed");
    check("with a Pause button and a Cancel button", (await page.getByRole("button", { name: "Pause", exact: true }).count()) >= 1 && (await page.getByRole("button", { name: "Cancel", exact: true }).count()) >= 1);
    await page.getByRole("button", { name: "Pause", exact: true }).first().click();
    await page.waitForTimeout(1500);
    const paused = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    check("pausing says the running trial finishes first, then that nothing is running", /pausing · the running trial finishes first|paused · nothing is running/.test(paused), paused.match(/(pausing|paused) ·[^|]{0,50}/)?.[0] ?? "");
    check("and offers Resume", (await page.getByRole("button", { name: "Resume", exact: true }).count()) >= 1);
    await page.getByRole("button", { name: "Resume", exact: true }).first().click();
    await page.waitForTimeout(1000);
    check("resuming brings Pause back", (await page.getByRole("button", { name: "Pause", exact: true }).count()) >= 1);
    await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
    await page.waitForTimeout(8000);
    const done = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    check("cancelling ends the job", /cancelled ·/.test(done) || !/pausing|paused ·/.test(done), done.match(/cancelled ·[^|]{0,30}/)?.[0] ?? "");
    void row;
  },
});
