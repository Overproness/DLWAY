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
      const sourceNode = page.locator(".react-flow__node").filter({ has: page.getByRole("button", { name: "Add step after this", exact: true }) }).first();
      const sourceId = await sourceNode.getAttribute("data-id");
      await sourceNode.getByRole("button", { name: "Add step after this", exact: true }).click();
      await page.getByPlaceholder("Search nodes…").fill("Fill missing values with statistics");
      await page.getByRole("button", { name: /^Fill missing values with statistics/ }).click();
      const step = await page.locator(".react-flow__node").filter({ hasText: "Fill missing values with statistics" }).first().getAttribute("data-id");
      check("Add step after this explicitly connects the source", (await page.locator(".react-flow__edge").count()) === 1);

      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ timeout: 15000 });
      await dialog.getByRole("combobox", { name: "Fill method for TotalCharges", exact: true }).waitFor({ timeout: 120000 });
      await dialog.getByLabel("Search imputation columns").fill("TotalCharges");
      const form = (await dialog.innerText()).replace(/\s+/g, " ");
      check("the form lists TotalCharges with its empty cells", new RegExp(`TotalCharges[^a-z]*${blank}`).test(form), form.slice(0, 300));
      check("it shows the actual train-row mean and median", form.includes(fmt(mean(train))) && form.includes(fmt(median(train))) && /training rows/.test(form), `mean ${fmt(mean(train))} median ${fmt(median(train))}`);
      const evidence = dialog.getByRole("region", { name: "Data evidence" });
      await evidence.getByLabel("Search column profiles").fill("TotalCharges");
      await evidence.getByRole("button", { name: /TotalCharges/ }).click();
      const panel = (await evidence.innerText()).replace(/\s+/g, " ");
      check("the evidence shows complete-input median and mean", panel.includes(`Median ${fmt(median(all))}`) && panel.includes(`Mean ${fmt(mean(all))}`), `median ${fmt(median(all))} mean ${fmt(mean(all))}`);
      check("and a distribution with quartiles", await evidence.getByRole("img", { name: "Distribution of TotalCharges" }).isVisible() && /Lower quartile/.test(panel) && /Upper quartile/.test(panel));
      await dialog.getByRole("combobox", { name: "Fill method for TotalCharges", exact: true }).click();
      await page.getByRole("option", { name: "Median", exact: true }).click();
      await dialog.getByRole("button", { name: "Preview result", exact: true }).click();
      await dialog.getByRole("heading", { name: "What this step produces" }).waitFor({ timeout: 120000 });
      const change = (await dialog.getByTestId("step-change-summary").innerText()).replace(/\s+/g, " ");
      check("the explicit preview reports the missing cells filled", new RegExp(`TotalCharges.*${blank} cells changed.*empty ${blank} → 0`).test(change), change);
      await shot("impute");
      await dialog.getByRole("button", { name: "Apply settings", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Run flow", exact: true }).click();
      await page.locator(`[data-id="${step}"]`).getByText("Result available", { exact: true }).waitFor({ timeout: 120000 });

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
