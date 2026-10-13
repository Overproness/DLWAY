// Browser checks for what a dataset keeps for every dashboard built on it: measures (Convert to measure on a column that holds one number), bins and groups, and the dashboard
// that uses them. Each is { id, title, run(ctx) }; `ctx.table` holds the churn rows.
import { centre, chartData, drag, NL } from "./harness.mjs";
import { dashboardWith, frameTexts as dashboardFrameTexts, wellAt } from "./checks-data.mjs";
import { GRAPHS, REGRESSION, frameTexts, loadGraph, modelCsv, projectAssets, train } from "./checks-models.mjs";

/** The churn table with one more column that holds the same number on every row, the way a total saved into the data by an earlier formula does. */
const withTotalColumn = (table) => {
  const lines = table.csv.split(/\r?\n/).filter(Boolean);
  return [lines[0] + ",TotalCustomers", ...lines.slice(1).map((l) => l + "," + table.rows.length)].join("\n");
};

/** The dataset's profile, on its Columns tab. */
async function profileColumns(page) {
  await page.mouse.click(430, 214);
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Profile dataset" }).click();
  await page.waitForTimeout(6000);
  await page.getByText("Columns", { exact: true }).first().click();
  await page.waitForTimeout(2000);
}

const selectColumn = async (page, name) => {
  await page.getByText(name, { exact: true }).first().click();
  await page.waitForTimeout(1200);
};

export const checks = [
  {
    id: "dataset-fields",
    title: "Convert to measure, bins and groups saved on the dataset, and a dashboard built on them",
    csv: withTotalColumn,
    async run({ page, check, shot, table }) {
      await profileColumns(page);

      // a column that holds one number on every row is a measure that was saved as a column
      await selectColumn(page, "TotalCustomers");
      const body = await page.locator("body").innerText();
      check("a column with one number on every row offers Convert to measure", /Same number on every row/.test(body) && (await page.getByRole("button", { name: "Convert to measure…" }).count()) === 1);
      await page.getByRole("button", { name: "Convert to measure…" }).click();
      let dialog = page.getByRole("dialog");
      await dialog.waitFor({ timeout: 10000 });
      const intro = await dialog.innerText();
      check("the dialog names the number the column holds", intro.includes(table.rows.length.toLocaleString()) && /Convert TotalCustomers to a measure/.test(intro), intro.split(NL).slice(0, 3).join(" | "));
      check("and offers MAX of the column as the formula", (await dialog.getByLabel("Measure formula").inputValue()) === "MAX([TotalCustomers])");
      await dialog.getByLabel("Measure name").fill("Customers");
      await dialog.getByLabel("Measure formula").fill("COUNTROWS()");
      await dialog.getByRole("button", { name: "Save measure" }).click();
      await page.waitForTimeout(1200);
      check("saving says the measure is on the dataset", /Saved the measure “Customers”/.test(await dialog.innerText()));
      await dialog.getByRole("button", { name: "Done" }).click();
      await page.waitForTimeout(800);

      // bins
      await selectColumn(page, "tenure");
      await page.getByRole("button", { name: "+ Bins" }).click();
      dialog = page.getByRole("dialog");
      await dialog.waitFor({ timeout: 10000 });
      await dialog.getByLabel("Column to put in bins").click();
      await page.getByRole("option", { name: "tenure", exact: true }).click();
      await dialog.getByLabel("Size of a bin").fill("6");
      await page.waitForTimeout(800);
      const starts = [...new Set(table.rows.map((r) => Math.floor(r.tenure / 6) * 6))].sort((a, b) => a - b);
      const dialogText = await dialog.innerText();
      const binCount = Number(/(\d+) bins?/.exec(dialogText)?.[1] ?? Number.NaN);
      check("the histogram counts the bins worked out from the real rows", binCount === starts.length, `${binCount} bins, expected ${starts.length}`);
      check("the field is named after the column", (await dialog.getByLabel("Field name").inputValue()) === "tenure (bins)");
      await shot("bins-dialog");
      await dialog.getByRole("button", { name: "Save field" }).click();
      await page.waitForTimeout(1200);
      const binField = page.getByLabel("Field tenure (bins)");
      check("the bins are listed on the dataset in steps of 6", (await binField.count()) === 1 && /steps of 6/.test(await binField.innerText()), (await binField.allInnerTexts()).join(" | "));

      // groups
      await page.getByRole("button", { name: "+ Groups" }).click();
      dialog = page.getByRole("dialog");
      await dialog.waitFor({ timeout: 10000 });
      await dialog.getByLabel("Column to group").click();
      await page.getByRole("option", { name: "Contract", exact: true }).click();
      await dialog.getByLabel("Name of group 1").fill("Long contracts");
      await dialog.getByLabel("One year", { exact: true }).check();
      await dialog.getByLabel("Two year", { exact: true }).check();
      await page.waitForTimeout(600);
      await shot("groups-dialog");
      await dialog.getByRole("button", { name: "Save field" }).click();
      await page.waitForTimeout(1200);
      const groupField = page.getByLabel("Field Contract (groups)");
      check("the group is listed on the dataset", (await groupField.count()) === 1 && /1 group/.test(await groupField.innerText()), (await groupField.allInnerTexts()).join(" | "));

      // a dashboard on the dataset sees all three
      await dashboardWith(page, "Clustered Column");
      const fieldList = await page.locator("body").innerText();
      check("the dashboard's field list has the bins, the group and the measure", ["tenure (bins)", "Contract (groups)", "Customers"].every((name) => fieldList.includes(name)));
      await drag(page, await centre(page.locator(':text-is("tenure (bins)"):visible').first()), await wellAt(page, "Columns"));
      await drag(page, await centre(page.locator(':text-is("Number of rows"):visible').first()), await wellAt(page, "Rows"));
      await drag(page, await centre(page.locator(':text-is("Contract (groups)"):visible').first()), await wellAt(page, "Color"));
      await page.waitForTimeout(2500);
      await shot("clustered");
      const data = await chartData(page);
      const long = (r) => r.Contract === "One year" || r.Contract === "Two year";
      const expectedBins = starts.map((s) => ({ name: `${s}–${s + 5}`, long: table.rows.filter((r) => Math.floor(r.tenure / 6) * 6 === s && long(r)).length, rest: table.rows.filter((r) => Math.floor(r.tenure / 6) * 6 === s && !long(r)).length }));
      check("the bins are the dataset's, in number order", JSON.stringify((data ?? []).map((d) => d.name)) === JSON.stringify(expectedBins.map((b) => b.name)), JSON.stringify((data ?? []).map((d) => d.name).slice(0, 4)));
      check("the group puts One year and Two year under one name and keeps Month-to-month", (data ?? []).every((d, i) => d["Long contracts"] === expectedBins[i].long && d["Month-to-month"] === expectedBins[i].rest), JSON.stringify((data ?? []).slice(0, 2)) + " vs " + JSON.stringify(expectedBins.slice(0, 2)));

      // the measure on a card follows the rows in view
      const card = page.locator('[draggable=true]:has-text("Card")').filter({ hasNotText: "Multi" }).first();
      await card.scrollIntoViewIfNeeded();
      await drag(page, await centre(card), [1150, 720]);
      await page.waitForTimeout(1500);
      // the card is the selected visual, so its Value well is the bar at the top
      await drag(page, await centre(page.locator(':text-is("Customers"):visible').first()), [800, 150]);
      await page.waitForTimeout(2500);
      await shot("card");
      let seen = [];
      for (let k = 0; k < (await page.locator("iframe").count()); k++) {
        const text = await page.frames()[k + 1]?.locator("div").evaluateAll((els) => els.filter((e) => e.children.length === 0).map((e) => e.textContent)).catch(() => []);
        seen = seen.concat(text ?? []);
      }
      // the automatic number format writes 7,043 as 7.0K
      check("a card of the measure shows the number of customers", seen.some((t) => /^(7,?043|7.0K)$/.test((t ?? "").trim())) && seen.includes("Customers"), JSON.stringify(seen.slice(0, 10)));
      void dashboardFrameTexts;
    },
  },
];

/** The numbers of a single-series bar chart, by category name. */
const seriesOf = (data) => Object.fromEntries((data ?? []).map((d) => [d.name, Object.entries(d).find(([k, v]) => k !== "name" && typeof v === "number")?.[1]]));
const close = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));

checks.push({
  id: "boolean-values",
  title: "A true/false field in Values counts Yes, shows % Yes or counts No, in the data's own words",
  async run({ page, check, shot, table }) {
    await dashboardWith(page, "Clustered Column");
    await drag(page, await centre(page.locator(':text-is("Contract"):visible').first()), await wellAt(page, "Columns"));
    await drag(page, await centre(page.locator(':text-is("Churn"):visible').first()), await wellAt(page, "Rows"));
    await page.waitForTimeout(2500);
    await shot("yes-count");
    const byContract = new Map();
    for (const r of table.rows) {
      const e = byContract.get(r.Contract) ?? { yes: 0, no: 0 };
      e[r.Churn === "Yes" ? "yes" : "no"]++;
      byContract.set(r.Contract, e);
    }
    const names = [...byContract.keys()];
    const badge = page.locator("span", { hasText: /^Count of Yes \(Churn\)$/ }).first();
    check("the Values well names what it counts, in the data's words", (await badge.count()) > 0, (await page.locator("body").innerText()).split(NL).filter((l) => /Churn\)/.test(l)).slice(0, 3).join(" | "));
    let series = seriesOf(await chartData(page));
    check("by default it counts the Yes cells of each contract", names.every((n) => series[n] === byContract.get(n).yes), JSON.stringify(series));
    for (const [option, expected] of [["% Yes", (e) => (100 * e.yes) / (e.yes + e.no)], ["Count of No", (e) => e.no]]) {
      await page.locator("span", { hasText: /\(Churn\)$/ }).first().click();
      await page.waitForTimeout(500);
      await page.getByRole("button", { name: option, exact: true }).click();
      await page.waitForTimeout(2000);
      series = seriesOf(await chartData(page));
      check(`${option} is worked out from the rows`, names.every((n) => close(series[n], expected(byContract.get(n)))), JSON.stringify(series) + " vs " + JSON.stringify(Object.fromEntries(names.map((n) => [n, expected(byContract.get(n))]))));
    }
    await shot("count-no");
  },
});

checks.push({
  id: "quick-measure",
  title: "Right-click a number field: a quick measure (percent of total) is written for you and saved on the dataset",
  async run({ page, check, shot, table }) {
    await dashboardWith(page, "Clustered Column");
    const field = page.locator(':text-is("MonthlyCharges"):visible').first();
    await field.click({ button: "right" });
    await page.waitForTimeout(500);
    await page.getByText("New quick measure", { exact: true }).hover();
    await page.waitForTimeout(400);
    const items = await page.getByRole("menuitem").allInnerTexts();
    check("the menu offers the quick measures for a number", ["Percent of total", "Average per category", "Total", "Rows above the average", "Running total", "Difference from previous", "Rank"].every((t) => items.includes(t)), items.join(" | "));
    await page.getByRole("menuitem", { name: "Percent of total", exact: true }).click();
    await page.waitForTimeout(1500);
    const made = page.locator(':text-is("MonthlyCharges % of total"):visible').first();
    check("the measure appears in the field list", (await made.count()) > 0);
    await drag(page, await centre(page.locator(':text-is("Contract"):visible').first()), await wellAt(page, "Columns"));
    await drag(page, await centre(made), await wellAt(page, "Rows"));
    await page.waitForTimeout(2500);
    await shot("percent-of-total");
    const total = table.rows.reduce((s, r) => s + r.MonthlyCharges, 0);
    const share = new Map();
    for (const r of table.rows) share.set(r.Contract, (share.get(r.Contract) ?? 0) + r.MonthlyCharges / total);
    const series = seriesOf(await chartData(page));
    check("each bar is that contract's share of every customer's monthly charges", [...share.keys()].every((n) => close(series[n], share.get(n))), JSON.stringify(series) + " vs " + JSON.stringify(Object.fromEntries(share)));
    check("and the bars add up to the whole", close(Object.values(series).reduce((s, v) => s + v, 0), 1));
  },
});

checks.push({
  id: "d4-notice",
  title: "A dashboard saved before decision D4 says once which visuals may show other numbers, and why",
  async run({ page, check, shot, table }) {
    await dashboardWith(page, "Table");
    // a per-row formula that divides by SeniorCitizen, which is 0 for most customers
    await page.locator('[title="New calculated field"]').first().click();
    await page.waitForTimeout(500);
    await page.getByPlaceholder("Field name").fill("Tenure per senior");
    await page.locator("textarea:visible").first().fill("[tenure] / [SeniorCitizen]");
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(1200);
    // the table is the selected visual: its Columns well is the bar at the top
    await drag(page, await centre(page.locator(':text-is("Tenure per senior"):visible').first()), [800, 150]);
    await page.waitForTimeout(2500);
    await shot("table");
    const fresh = await page.getByRole("status", { name: /Some numbers on this dashboard may have changed/ }).count();
    check("a dashboard made now starts with the notice already dismissed", fresh === 0);
    // make it an old dashboard: a dashboard saved before the notice existed has no dismissal. In a project kept only in the browser the dashboard is not written anywhere a
    // page could edit, so the dismissal is taken out of the dashboard's own state (the React hook that holds it).
    await page.waitForTimeout(2000);
    const reset = await page.evaluate(() => {
      // start inside the dashboard (its field list), whose ancestors include the dashboard itself
      const start = Array.from(document.querySelectorAll('aside')).find((el) => /dimensions/i.test(el.textContent || ''));
      const key = start && Object.keys(start).find((k) => k.startsWith('__reactFiber$'));
      let fiber = key ? start[key] : null;
      while (fiber) {
        for (let hook = fiber.memoizedState; hook && typeof hook === 'object'; hook = hook.next) {
          const value = hook.memoizedState;
          if (Array.isArray(value) && value.length === 1 && value[0] === 'd4' && hook.queue && typeof hook.queue.dispatch === 'function') {
            hook.queue.dispatch([]);
            return true;
          }
        }
        fiber = fiber.return;
      }
      return false;
    });
    check("the dashboard's own record of dismissed notices was found and cleared", reset);
    await page.waitForTimeout(3000);
    await shot("reopened");
    const notice = page.getByRole("status", { name: /Some numbers on this dashboard may have changed/ });
    check("the reopened dashboard shows the notice", (await notice.count()) === 1, (await page.locator("body").innerText()).slice(0, 200));
    if ((await notice.count()) === 1) {
      const text = await notice.innerText();
      check("it says how many visuals and why, in plain words", /1 visual on this dashboard may show different numbers than before/.test(text) && /division by 0/.test(text), text.replace(/\s+/g, " ").slice(0, 200));
      await notice.getByRole("button", { name: /Which ones/ }).click();
      await page.waitForTimeout(500);
      const list = await notice.innerText();
      // the notice looks at the first 3,000 rows
      const zeros = table.rows.slice(0, 3000).filter((r) => r.SeniorCitizen === 0).length;
      check("the list names the page and the visual", /Dashboard 1 · table of Tenure per senior/.test(list), list.replace(/\s+/g, " ").slice(0, 300));
      check(`it counts the rows of the sample that divide by 0 (${zeros})`, list.replace(/,/g, "").includes(`divides by 0 in ${zeros} rows`), list.replace(/\s+/g, " ").slice(0, 400));
      await notice.getByRole("button", { name: "Got it" }).click();
      await page.waitForTimeout(800);
      check("Got it dismisses the notice", (await notice.count()) === 0);
      // away and back: it stays gone
      await page.locator('aside button[aria-label^="Data Hub"]').click();
      await page.waitForTimeout(1500);
      await page.locator('aside button[aria-label^="Dashboard"]').first().click();
      await page.waitForTimeout(2500);
      check("and it does not come back", (await notice.count()) === 0);
    }
  },
});

checks.push({
  id: "compare-page",
  title: "The Compare models dashboard page: slicers for version, target and part, charts of scores, feature impact after an Explain run, charts of numbers for a regression",
  csv: modelCsv,
  viewport: { width: 1500, height: 1000 },
  async run({ page, check, shot }) {
    await page.locator('aside button[aria-label^="Model"]').first().click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(3000);
    for (const [name, graph] of [["Logistic regression", GRAPHS["Logistic regression"]], ["Random forest", GRAPHS["Random forest"]], ["Linear regression", REGRESSION]]) {
      await loadGraph(page, graph);
      const dock = await train(page, name);
      const text = await dock.innerText();
      check(`${name} trained to the end`, /Run complete/.test(text) && !/Error|Traceback/i.test(text.slice(-400)), text.slice(-120).replace(/\s+/g, " "));
    }
    let assets = await projectAssets(page);
    for (let i = 0; i < 40 && assets.filter((a) => a.type === "evaluationRun").length < 6; i++) {
      await page.waitForTimeout(1000);
      assets = await projectAssets(page);
    }
    check("each of the three models was scored on its train and validation rows", assets.filter((a) => a.type === "evaluationRun").length >= 6, `${assets.filter((a) => a.type === "evaluationRun").length} records`);

    // an Explain run on the forest gives the page its feature impact
    await loadGraph(page, GRAPHS["Random forest"]);
    await page.locator("button", { hasText: /^Explain$/ }).last().click({ force: true });
    await page.waitForTimeout(2500);
    const panel = page.locator("[role=tabpanel][aria-label=Explain]");
    const forestValue = await panel.getByLabel("Model to explain").locator("option", { hasText: "Random forest" }).first().getAttribute("value", { timeout: 5000 }).catch(() => null);
    if (forestValue) await panel.getByLabel("Model to explain").selectOption(forestValue);
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "Explain with SHAP" }).click();
    await panel.locator("section[aria-label=SHAP]").waitFor({ timeout: 180000 });
    await page.waitForTimeout(1500);

    // the page
    await page.locator('aside button[aria-label^="Pipelines"]').click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(2500);
    await shot("pipelines");
    await page.getByRole("button", { name: /New pipeline/ }).first().click();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Compare models" }).first().click();
    await page.waitForTimeout(4000);
    await shot("compare-dialog");
    // The page was added by itself when the second model was scored, with only what there was then; it is left alone after that, so a page built from everything now is asked for.
    // Resetting builds the page again from everything scored now and opens the dashboard on it.
    await page.getByRole("button", { name: "Reset the page" }).click();
    let toasts = "";
    for (let i = 0; i < 12 && !/built again/.test(toasts); i++) {
      await page.waitForTimeout(500);
      toasts = (await page.locator("[data-sonner-toast]").allInnerTexts()).join(" | ").replace(/\s+/g, " ");
    }
    check("resetting says the page was built again", /built again/.test(toasts), toasts.slice(0, 200));
    await page.waitForTimeout(4000);
    await shot("page");
    // what the dashboard holds for the page (read from its own state)
    const held = await page.evaluate(() => {
      const start = Array.from(document.querySelectorAll("aside")).find((el) => /dimensions/i.test(el.textContent || ""));
      const key = start && Object.keys(start).find((k) => k.startsWith("__reactFiber$"));
      let fiber = key ? start[key] : null;
      while (fiber) {
        for (let hook = fiber.memoizedState; hook && typeof hook === "object"; hook = hook.next) {
          const value = hook.memoizedState;
          if (Array.isArray(value) && value.some((p) => p && p.name === "Compare models" && Array.isArray(p.widgets))) {
            const page = value.find((p) => p.name === "Compare models");
            return { widgets: page.widgets.map((w) => w.id + ":" + w.chartType + ":" + JSON.stringify(w.sliceSelection ?? null)) };
          }
        }
        fiber = fiber.return;
      }
      return null;
    });
    const ids = held?.widgets.map((w) => w.split(":")[0]) ?? [];
    check("the page was built again from everything scored: the target slicer starts on the first target, and the regression and feature impact charts are there", ids.includes("compare-regression-errors") && ids.includes("compare-feature-impact") && held.widgets.some((w) => w.startsWith("compare-slicer-target:slicer:") && w.includes("Churn")), JSON.stringify(held));
    const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    const frames = (await frameTexts(page)).flat();
    const everything = body + " | " + frames.join(" | ");
    check("the page has a slicer for the dataset version, one for the target and one for the part of the data", ["Dataset version", "Target", "Part of the data"].every((t) => everything.includes(t)), body.slice(0, 200));
    check("the target slicer offers both targets", ["Churn", "MonthlyCharges"].every((t) => everything.includes(t)));
    check("the part of the data starts on validation", /validation/i.test(everything));
    check("charts of scores are drawn", /Precision/.test(everything) && /Recall/.test(everything) && /Logistic regression/.test(everything));
    check("the feature impact chart is drawn once an Explain run exists", /Feature impact/i.test(everything), body.match(/Feature impact[^|]{0,60}/)?.[0] ?? "");
    // choosing the other target in the slicer turns the page to the regression: the classification charts have no models left and the regression ones show the linear model
    await page.getByRole("button", { name: "MonthlyCharges", exact: true }).first().click();
    await page.getByRole("button", { name: "Churn", exact: true }).first().click();
    await page.waitForTimeout(3000);
    const perFrame = await frameTexts(page);
    await shot("regression-target");
    const frameOf = (title) => perFrame.find((f) => f.some((t) => (t ?? "").includes(title)));
    const withScores = perFrame.filter((f) => f.some((t) => (t ?? "") === "Precision" || (t ?? "") === "Recall") && f.some((t) => t === "Random forest" || t === "Logistic regression"));
    const errors = frameOf("Regression") ?? frameOf("RMSE") ?? [];
    check("with MonthlyCharges as the only target no chart of precision and recall has a model left", withScores.length === 0, withScores.map((f) => f.join(" | ").slice(0, 120)).join(" || "));
    check("and the regression charts show the linear model", errors.includes("Linear regression"), errors.join(" | ").slice(0, 160));
    await shot("page-full");
  },
});

checks.push({
  id: "tune-neural-step",
  title: "The pipeline step Tune neural network: pick a model graph, then its form offers the search, trials, time limit, score, early stopping and seed",
  csv: modelCsv,
  viewport: { width: 1500, height: 1000 },
  async run({ page, check, shot }) {
    await page.locator('aside button[aria-label^="Model"]').first().click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(3000);
    await loadGraph(page, GRAPHS["Small network"]);
    await train(page, "Small network");
    await page.locator('aside button[aria-label^="Pipelines"]').click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: /New pipeline/ }).first().click();
    await page.waitForTimeout(2000);
    await page.getByRole("tab", { name: "Steps" }).click();
    await page.getByRole("button", { name: /Tune neural network/ }).first().click();
    await page.waitForTimeout(1500);
    const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    check("the step is on the canvas and says what it will do", /Tune Neural Network/i.test(body) && /Bayesian search, 12 trials/.test(body) && /test rows never used/.test(body), body.match(/Tune Neural Network[^|]{0,160}/i)?.[0] ?? "");
    check("without a model graph the pipeline says what is missing and cannot run", /missing a required input|Choose a model graph/.test(body));
    // choose the network the project has
    const choose = page.locator("select").filter({ has: page.locator("option", { hasText: "Choose a model graph" }) }).first();
    await choose.selectOption({ label: "Small network" }).catch(async () => {
      const options = await choose.locator("option").allInnerTexts();
      await choose.selectOption({ index: options.findIndex((t) => /Small network/.test(t)) });
    });
    await page.waitForTimeout(1500);
    await shot("tune-node-chosen");
    const after = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    check("with the network chosen the node names it", /Small network/.test(after) && !/unknown model graph/.test(after), after.match(/Tune Neural Network[^|]{0,120}/i)?.[0] ?? "");
    // the node sits in the middle of the empty canvas
    await page.mouse.dblclick(750, 570);
    await page.waitForTimeout(2000);
    await shot("tune-form");
    const form = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    check("the form says it is a neural-network graph and that the test rows are never used", /neural-network graph/.test(form) && /test rows are never used/.test(form), form.match(/neural-network graph[^|]{0,200}/)?.[0] ?? "");
    for (const label of ["Search", "Trials", "Time limit (minutes)", "Score each trial by", "Stop poor trials", "Random seed"]) // labels are drawn in capitals, so the text read from the screen is compared without case
    check(`the form has "${label}"`, form.toLowerCase().includes(label.toLowerCase()));
    check("early stopping offers the median rule, successive halving and never", ["When below the median of the earlier trials", "By successive halving (only the best third go on)", "Never"].every((t) => form.includes(t)));
    check("the score is a validation loss or accuracy", /Validation loss/.test(form) && /Validation accuracy/.test(form));
  },
});

checks.push({
  id: "deployment-classical",
  title: "Deployment says that a classical model is not listed, and why, rather than hiding it",
  csv: modelCsv,
  viewport: { width: 1500, height: 1000 },
  async run({ page, check, shot }) {
    await page.locator('aside button[aria-label^="Model"]').first().click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(3000);
    await loadGraph(page, GRAPHS["Random forest"]);
    await train(page, "Random forest");
    await loadGraph(page, GRAPHS["Small network"]);
    await train(page, "Small network");
    await page.locator('aside button[aria-label^="Deployment"]').click();
    await page.mouse.move(820, 420);
    await page.waitForTimeout(3000);
    const tab = page.getByText("Models You Trained", { exact: false }).first();
    await tab.click().catch(() => {});
    await page.waitForTimeout(1500);
    await shot("deployment");
    const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    const note = page.getByTestId("classical-models-note");
    check("one note says the classical model is not listed", (await note.count()) === 1 && /1 classical model is not listed here/.test(await note.innerText()), (await note.allInnerTexts()).join(" | ").slice(0, 200));
    check("the note says why: packages and deployments cover neural networks and Hugging Face models", /Packages and deployments cover neural networks and Hugging Face models/.test(await note.innerText()), (await note.innerText()).replace(/\s+/g, " ").slice(0, 300));
    check("the network is among the models Deployment offers", /Small network/.test(body.replace(/Model .Small network. saved in this browser/, "")), body.match(/Small network[^|]{0,80}/)?.[0] ?? "");
  },
});
