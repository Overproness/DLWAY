// Browser checks for PrepFlow and the Columns tab of a dataset's profile: the numbers a step's form shows are the table's own numbers, a PrepFlow result is saved as a new VERSION of
// the dataset it came from (typed Parquet, far smaller than the CSV, same rows and columns) or as a new dataset, and a short window still draws the histogram.
const median = (xs) => (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** The form's own number format: two decimals at most, thousands separated. */
const fmt = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** The Columns tab's number format (components/studio/datahub/ui/format.ts formatNumber). */
const profileFmt = (n) => (Number.isInteger(n) ? n.toLocaleString() : Math.abs(n) >= 1000 ? Math.round(n).toLocaleString() : n.toFixed(Math.abs(n) >= 10 ? 1 : 2));

async function openProfile(page) {
  await page.locator("text=/7,043 × 11/ >> visible=true").first().click({ timeout: 30000 });
  await page.waitForTimeout(2500);
}

export const checks = [
  {
    id: "profile-columns",
    title: "Columns tab: the histogram is drawn in a short window, and the median is shown",
    viewport: { width: 1100, height: 520 },
    async run({ page, check, shot, table }) {
      await openProfile(page);
      await page.getByText("Columns", { exact: true }).first().click({ timeout: 30000 });
      await page.getByRole("button", { name: "Profile dataset" }).last().click({ timeout: 30000 });
      await page.getByText("MonthlyCharges", { exact: true }).first().waitFor({ timeout: 120000 });
      await page.getByText("MonthlyCharges", { exact: true }).first().click();
      await page.waitForTimeout(1500);
      await shot("columns");
      const bars = await page.evaluate(() => {
        const found = [...document.querySelectorAll("span[title*=':']")].filter((e) => e.className.includes("rounded-t-[3px]"));
        const box = found[0]?.parentElement?.getBoundingClientRect();
        return { count: found.length, box: box?.height ?? 0, heights: found.map((b) => Math.round(b.getBoundingClientRect().height)) };
      });
      check("the histogram has its eight bars", bars.count === 8, JSON.stringify(bars));
      check("and they are drawn (the box keeps its height, the bars are not squeezed to nothing)", bars.box >= 100 && bars.heights.filter((h) => h >= 20).length >= 6, JSON.stringify(bars));
      const values = table.rows.map((r) => r.MonthlyCharges).sort((a, b) => a - b);
      const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
      check("a median is shown beside min, mean and max", /\bmedian\b/i.test(text) && text.toLowerCase().includes(`median ${profileFmt(median(values)).toLowerCase()}`), `expected ${profileFmt(median(values))}`);
      check("and the mean is still there", text.toLowerCase().includes(`mean ${profileFmt(mean(values)).toLowerCase()}`), `expected ${profileFmt(mean(values))}`);
    },
  },
  {
    id: "prepflow-save",
    title: "PrepFlow: the imputation shows the real mean and median; Save result adds a version (Parquet, same rows) or a new dataset",
    async run({ page, check, shot, table }) {
      const blank = table.rows.filter((r) => r.TotalCharges === null).length;
      const all = table.rows.map((r) => r.TotalCharges).filter((v) => v !== null).sort((a, b) => a - b);
      const train = table.rows.filter((r) => r.split === "train" && r.TotalCharges !== null).map((r) => r.TotalCharges).sort((a, b) => a - b);

      await page.locator('aside button[aria-label^="PrepFlow"]').click({ timeout: 60000 });
      await page.mouse.move(820, 420);
      await page.locator(".react-flow:visible").first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(2500);
      const pane = page.locator(".react-flow:visible").first().locator(".react-flow__pane");
      await page.getByRole("tab", { name: "Nodes" }).click();
      await page.getByPlaceholder("Search nodes…").fill("Missing Value Imputation (Statistic)");
      await page.waitForTimeout(300);
      await page.locator("[draggable=true]", { hasText: "Missing Value Imputation (Statistic)" }).first().dragTo(pane, { targetPosition: { x: 640, y: 160 } });
      await page.waitForTimeout(600);
      const ids = await page.locator(".react-flow__node:visible").evaluateAll((els) => els.map((e) => e.getAttribute("data-id")));
      const sourceId = ids.find((n) => n.startsWith("source-"));
      const step = ids.find((n) => n.startsWith("step-"));
      await page.locator(".react-flow__controls-fitview:visible").first().click();
      await page.waitForTimeout(800);
      const a = await page.locator(`[data-id="${sourceId}"] .react-flow__handle.source`).first().boundingBox();
      const b = await page.locator(`[data-id="${step}"] .react-flow__handle.target`).first().boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(200);
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
      await page.waitForTimeout(200);
      await page.mouse.up();
      await page.waitForTimeout(500);
      check("the source is connected to the step", (await page.locator(".react-flow__edge:visible").count()) === 1);

      await page.locator(`[data-id="${step}"]`).dblclick();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ timeout: 15000 });
      await page.waitForTimeout(1200);
      const form = (await dialog.innerText()).replace(/\s+/g, " ");
      check("the form lists TotalCharges with its empty cells", new RegExp(`TotalCharges[^a-z]*${blank}`).test(form), form.slice(0, 300));
      check("it shows the train rows' mean and median, since the table is split", form.includes(fmt(mean(train))) && form.includes(fmt(median(train))) && /worked out from the [\d,]+ train rows/.test(form), `mean ${fmt(mean(train))} median ${fmt(median(train))}`);
      await dialog.getByTestId("column-stats-panel").getByRole("button").first().click();
      await dialog.getByRole("button", { name: /TotalCharges/ }).first().click();
      await page.waitForTimeout(500);
      const panel = (await dialog.getByTestId("column-stats-panel").innerText()).replace(/\s+/g, " ");
      check("the panel above shows the whole table's median and mean", panel.includes(`median ${fmt(median(all))}`) && panel.includes(`mean ${fmt(mean(all))}`), `median ${fmt(median(all))} mean ${fmt(mean(all))}`);
      check("and a chart of the spread with the quartiles", (await dialog.getByRole("img", { name: /spread/ }).count()) === 1 && /25%/.test(panel) && /75%/.test(panel));
      await dialog.getByTestId("column-stats-panel").getByRole("button").first().click();
      await dialog.getByRole("radio", { name: "Median" }).click();
      await page.waitForTimeout(1200);
      const chosen = (await dialog.innerText()).replace(/\s+/g, " ");
      check("it says the empty cells become the median", chosen.includes(`${blank} empty cells become ${fmt(median(train))}`), chosen.slice(300, 800));
      const change = (await page.getByTestId("step-change-summary").innerText()).replace(/\s+/g, " ");
      check("What this step changes says so for the whole table", new RegExp(`TotalCharges.*${blank} cells changed.*empty ${blank} → 0`).test(change), change);
      await shot("impute");
      await page.getByRole("button", { name: "Apply", exact: true }).click();
      await page.waitForTimeout(1500);

      await page.getByRole("button", { name: "Save result" }).click();
      await page.getByRole("dialog").waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      check("Save result offers a new version of the dataset first", /A new version of churn\.csv/.test((await page.getByRole("dialog").innerText()).replace(/\s+/g, " ")));
      await shot("save-dialog");
      await page.getByRole("button", { name: "Save as new version" }).click();
      let toast = "";
      for (let i = 0; i < 60 && !/Saved as v\d+/.test(toast); i++) {
        await page.waitForTimeout(500);
        toast = (await page.locator("[data-sonner-toast]").allInnerTexts()).join(" ");
      }
      check("it saved v2 of churn.csv, with the same rows and columns", new RegExp(`Saved as v2 of .churn\\.csv.\\s+${table.rows.length.toLocaleString()} rows × ${table.headers.length} columns`).test(toast.replace(/\s+/g, " ")), toast.replace(/\s+/g, " "));
      const bytes = /([\d.]+) (KB|MB)/.exec(toast);
      const csvBytes = Buffer.byteLength(table.csv);
      const savedBytes = bytes ? Number(bytes[1]) * (bytes[2] === "MB" ? 1024 * 1024 : 1024) : Number.NaN;
      check("as compressed Parquet, a fraction of the CSV's size", savedBytes < csvBytes * 0.5, `${bytes?.[0]} against a ${(csvBytes / 1024).toFixed(0)} KB CSV`);
      await page.waitForTimeout(3000);
      const source = (await page.locator(`[data-id="${sourceId}"]`).innerText()).replace(/\s+/g, " ");
      check("the Source node says it read v1 and that v2 is newer", /v1/.test(source) && /v2 is newer/.test(source), source);

      await page.getByRole("button", { name: "Save result" }).click();
      await page.getByRole("dialog").waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      check("saving again warns that the workflow read v1 and the dataset is at v2", /read v1.*moved on to v2/.test((await page.getByRole("dialog").innerText()).replace(/\s+/g, " ")));
      await page.getByText("A new dataset", { exact: true }).click();
      await page.getByLabel("New dataset name").fill("churn prepared");
      await page.getByRole("button", { name: "Save as new dataset" }).click();
      toast = "";
      for (let i = 0; i < 60 && !/Saved the new dataset/.test(toast); i++) {
        await page.waitForTimeout(500);
        toast = (await page.locator("[data-sonner-toast]").allInnerTexts()).join(" ");
      }
      check("a new dataset can be saved too", /Saved the new dataset .churn prepared./.test(toast), toast.replace(/\s+/g, " "));
      await page.waitForTimeout(4000);
      const sources = await page.locator(".react-flow__node:visible").evaluateAll((els) => els.map((e) => e.getAttribute("data-id")).filter((id) => id.startsWith("source-")));
      check("it joins the canvas as a Source", sources.length === 2, sources.join(", "));

      await page.locator('aside button[aria-label^="Data Hub"]').click();
      await page.mouse.move(820, 420);
      await page.waitForTimeout(2500);
      const library = (await page.locator("body").innerText()).replace(/\s+/g, " ");
      check("the library holds two datasets: the original (now v2) and the new one, from prepflow", /2 datasets/.test(library) && /churn prepared/.test(library) && /prepflow/.test(library));
      await shot("library");
    },
  },
];
