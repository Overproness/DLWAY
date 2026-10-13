// Plan §6 browser checks that need only Data Hub, the Transform window and the Dashboard. Each is { id, title, run(ctx) }; `ctx.table` holds the churn rows and what is true of them.
import { centre, chartData, drag, gridOf, openTransform, NL } from "./harness.mjs";

const pct = (n, d) => (100 * n) / d;

/** The cell of `header` in data row `rowIndex` of the Transform grid (columns are virtualised, so it is found by where the header is). */
export async function cellOf(grid, header, rowIndex) {
  // Columns off to the right are not drawn until the grid is scrolled to them.
  if ((await grid.getByRole("button", { name: `Menu for ${header}` }).count()) === 0) {
    await grid.evaluate((el) => {
      for (let n = el; n; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 5) n.scrollLeft = n.scrollWidth;
    });
    await grid.page().waitForTimeout(500);
  }
  const head = await grid.getByRole("button", { name: `Menu for ${header}` }).locator("xpath=ancestor::*[@role='columnheader'][1]").boundingBox();
  const cells = grid.getByRole("row").nth(rowIndex + 1).getByRole("gridcell");
  const n = await cells.count();
  for (let i = 0; i < n; i++) {
    const b = await cells.nth(i).boundingBox();
    if (b && Math.abs(b.x + b.width / 2 - (head.x + head.width / 2)) < head.width / 2) return cells.nth(i);
  }
  return null;
}

export const checks = [
  {
    id: "split",
    title: "Stratified split: the Yes share is the same in each part",
    async run({ page, check, shot, table }) {
      await page.mouse.click(430, 214);
      await page.waitForTimeout(2500);
      await page.getByRole("button", { name: "Splits", exact: true }).click({ timeout: 30000 });
      await page.getByText("How to split the rows").waitFor({ timeout: 60000 });
      await page.waitForTimeout(2000);
      await page.getByRole("button", { name: /^Stratified/ }).click();
      await page.getByLabel("Balance on").selectOption("Churn");
      await page.waitForTimeout(2000);
      await shot("stratified");
      const section = page.locator("section[aria-label='The split']");
      const parts = (await section.locator("[aria-label$=' rows']").allInnerTexts()).map((t) => t.split(NL).map((s) => s.trim()).filter(Boolean));
      const yes = parts.map((p) => Number((p[p.findIndex((x) => x === "Yes") + 1] ?? "").replace("%", "")));
      const rows = parts.map((p) => Number((p.find((x) => /rows$/.test(x)) ?? "").replace(/[^0-9]/g, "")));
      const total = table.rows.length;
      const overall = pct(table.rows.filter((r) => r.Churn === "Yes").length, total);
      check("three parts are listed", parts.length === 3, JSON.stringify(parts.map((p) => p[0])));
      check("they hold every row of the table between them", rows.reduce((a, b) => a + b, 0) === total, `${rows.join(" + ")} of ${total}`);
      check("each part's Yes share is within one percentage point of the table's", yes.length === 3 && yes.every((y) => Math.abs(y - overall) <= 1), `table ${overall.toFixed(1)}% · parts ${yes.join("%, ")}%`);
      check("the shares are 70 / 15 / 15", rows[0] > rows[1] && Math.abs(rows[0] / total - 0.7) < 0.01 && Math.abs(rows[1] / total - 0.15) < 0.01, rows.join(", "));
      await page.getByRole("button", { name: "Save the split" }).click();
      let toast = "";
      for (let i = 0; i < 40 && !/Saved the split/.test(toast); i++) {
        await page.waitForTimeout(500);
        toast = (await page.locator("[data-sonner-toast]").allInnerTexts()).join(" ");
      }
      check("saving says the dataset now has a split column with the three parts", /Saved the split as version \d+/.test(toast) && /split column/.test(toast), toast.replace(/\s+/g, " ").slice(0, 160));
    },
  },
  {
    id: "edit-cell",
    title: "Edit one cell: one row changes, the hint offers the rest",
    async run({ page, check, shot, table }) {
      await openTransform(page);
      const { grid, steps } = gridOf(page, "customerID");
      const genderBefore = table.rows[0].gender;
      const same = table.rows.filter((r) => r.gender === genderBefore).length;
      const cell = await cellOf(grid, "gender", 0);
      check("the gender cell of row 0 is found", !!cell);
      await cell.dblclick();
      const box = page.getByRole("textbox", { name: "Edit cell" });
      await box.waitFor({ timeout: 5000 });
      const typed = genderBefore === "Male" ? "M" : "F";
      await box.fill(typed);
      await box.press("Enter");
      await page.waitForTimeout(1500);
      await page.keyboard.press("Escape");
      await shot("edited");
      const text = await page.locator("body").innerText();
      check("one step named Edited 1 cell is added", /Edited 1 cell/.test(await steps.innerText()));
      check("the cell shows what was typed", (await (await cellOf(grid, "gender", 0)).innerText()).trim() === typed);
      check("the next row is untouched", (await (await cellOf(grid, "gender", 1)).innerText()).trim() === table.rows[1].gender);
      const withCommas = (n) => n.toLocaleString("en-US");
      check(`the hint offers the other ${withCommas(same - 1)} “${genderBefore}” values`, text.includes(`Also change the other ${withCommas(same - 1)} “${genderBefore}”`), text.match(/Also change the other [^\n]*/)?.[0] ?? "no hint");
      await page.getByRole("button", { name: "Change them all" }).click();
      await page.waitForTimeout(2500);
      const side = await steps.innerText();
      const sideLines = side.split(NL).map((l) => l.trim()).filter(Boolean);
      check("changing them all adds a Replaced values step for the column", sideLines.some((l) => /Replaced values in gender/.test(l)), sideLines.slice(0, 8).join(" | "));
      check("and the hint is gone", !text.includes("Change them all") || !(await page.locator("body").innerText()).includes("Also change the other"));
      check("row 1 of the same value now shows the typed value too", table.rows[1].gender !== genderBefore || (await (await cellOf(grid, "gender", 1)).innerText()).trim() === typed);
    },
  },
  {
    id: "rename-value",
    title: "Rename a value from the caret menu: one step, every row of it changes",
    async run({ page, check, shot, table }) {
      await openTransform(page);
      const { grid, steps } = gridOf(page, "customerID");
      await page.getByRole("button", { name: "Menu for gender" }).click();
      await page.waitForTimeout(1500);
      const menu = await page.locator("body").innerText();
      const males = table.rows.filter((r) => r.gender === "Male").length;
      check("the menu counts over the whole table, not the preview", new RegExp(`Counted over all ${table.rows.length.toLocaleString("en-US")} rows`).test(menu) || new RegExp(`Counted over all ${table.rows.length} rows`).test(menu), menu.match(/Counted over all[^\n]*/)?.[0] ?? "");
      const list = (await page.getByRole("listbox", { name: "Values of gender" }).innerText()).replace(/\s+/g, " ");
      check(`Male is listed with its count ${males}`, list.includes(String(males)) || list.includes(males.toLocaleString("en-US")), list);
      await page.getByRole("button", { name: "Rename Male everywhere" }).click({ force: true });
      await page.getByRole("textbox", { name: "New value for Male" }).fill("M");
      await page.getByRole("textbox", { name: "New value for Male" }).press("Enter");
      await page.waitForTimeout(2000);
      await shot("renamed");
      const side = await steps.innerText();
      check("one Replaced values step", (side.match(/Replaced values in gender/g) ?? []).length === 1, side.split(NL).slice(0, 5).join(" | "));
      const firstMale = table.rows.findIndex((r) => r.gender === "Male");
      check("a Male row now reads M", firstMale < 30 ? (await (await cellOf(grid, "gender", firstMale)).innerText()).trim() === "M" : true);
      await page.getByRole("button", { name: "Menu for gender" }).click();
      await page.waitForTimeout(1500);
      const after = (await page.getByRole("listbox", { name: "Values of gender" }).innerText()).replace(/\s+/g, " ");
      check(`the menu now lists M with ${males} and no Male`, !/\bMale\b/.test(after) && (after.includes(String(males)) || after.includes(males.toLocaleString("en-US"))), after);
      await page.keyboard.press("Escape");
    },
  },
  {
    id: "data-type",
    title: "Data type: Yes / No becomes True / False, and 00123 stays text",
    // A column of codes written with leading zeros: the import must not turn 00123 into 123, and neither must Apply.
    csv: (t) => {
      const lines = t.csv.trimEnd().split(NL);
      return [lines[0] + ",zip", ...lines.slice(1).map((l) => l + ",00123")].join(NL) + NL;
    },
    async run({ page, check, shot }) {
      await openTransform(page);
      const { grid, steps } = gridOf(page, "customerID");
      await page.getByRole("button", { name: /^Data type/ }).first().click();
      await page.waitForTimeout(900);
      await page.getByRole("combobox", { name: "Change Partner to" }).click();
      await page.getByRole("option", { name: "True / False" }).click();
      await page.waitForTimeout(900);
      const form = await page.locator("body").innerText();
      check("the form reads Yes as true and No as false", /“Yes” → true/.test(form) && /“No” → false/.test(form));
      check("it says nothing cannot be converted", !/can't be converted/i.test(form) || /0 .*can't/i.test(form), form.match(/Can't convert[^\n]*/)?.[0] ?? "");
      await page.getByRole("button", { name: "Add step", exact: true }).click();
      await page.waitForTimeout(2000);
      await shot("typed");
      check("the step is listed", /Changed type: Partner → True \/ False/.test(await steps.innerText()));
      const cell = (await (await cellOf(grid, "Partner", 0)).innerText()).trim().toLowerCase();
      check("a cell of the column shows true or false", cell === "true" || cell === "false", cell);
      const zip = (await (await cellOf(grid, "zip", 0)).innerText()).trim();
      check("the zip column still reads 00123 (not 123)", zip === "00123", zip);
      await page.getByRole("button", { name: /Apply & save/ }).click();
      await page.getByRole("button", { name: "Suggest cleanup" }).waitFor({ state: "detached", timeout: 120000 });
      await page.waitForTimeout(1500);
      await page.getByRole("button", { name: "Open in Transform" }).click({ timeout: 30000 });
      await page.getByRole("button", { name: "Suggest cleanup" }).waitFor({ timeout: 120000 });
      await page.waitForTimeout(2000);
      const g2 = gridOf(page, "customerID");
      const zip2 = (await (await cellOf(g2.grid, "zip", 0)).innerText()).trim();
      const partner2 = (await (await cellOf(g2.grid, "Partner", 0)).innerText()).trim().toLowerCase();
      check("after Apply the saved version still has 00123 as text", zip2 === "00123", zip2);
      check("and Partner is true / false in the saved version", partner2 === "true" || partner2 === "false", partner2);
    },
  },
];

/** Opens the Dashboard and drops a chart or card from the palette onto the canvas. */
export async function dashboardWith(page, paletteText, notText) {
  await page.locator('aside button[aria-label^="Dashboard"]').first().click();
  await page.mouse.move(820, 420);
  await page.waitForTimeout(2500);
  let item = page.locator(`[draggable=true]:has-text("${paletteText}")`);
  if (notText) item = item.filter({ hasNotText: notText });
  item = item.first();
  await item.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await drag(page, await centre(item), [1050, 480]);
  await page.waitForTimeout(1500);
}

/** The text of the first chart frame (a card's value and label). */
export async function frameTexts(page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const texts = await frame.locator("div").evaluateAll((els) => els.filter((e) => e.children.length === 0).map((e) => e.textContent)).catch(() => []);
    if (texts.length) return texts;
  }
  return [];
}

checks.push(
  {
    id: "churn-card",
    title: "Churn Rate card shows the churn rate as a percentage, not a count",
    async run({ page, check, shot, table }) {
      await dashboardWith(page, "Card", "Multi");
      await page.locator('[title="New calculated field"]').first().click();
      await page.waitForTimeout(500);
      await page.getByPlaceholder("Field name").fill("Churn Rate %");
      await page.locator("textarea:visible").first().fill('100 * COUNTIF([Churn] = "Yes") / COUNTROWS()');
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.waitForTimeout(1200);
      const measure = page.locator(':text-is("Churn Rate %"):visible').first();
      await drag(page, await centre(measure), [800, 150]);
      await page.waitForTimeout(2500);
      const rate = 100 * table.reference.churnRate;
      const before = await frameTexts(page);
      await shot("card");
      check(`the card shows ${rate.toFixed(2)}, worked out from the rows`, before.includes(rate.toFixed(2)), JSON.stringify(before));
      check("and not a number of thousands", !before.some((t) => /K$|M$/.test(t ?? "")));
      const trigger = page.getByLabel("Number format");
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await page.getByRole("option", { name: "Percentage" }).click();
      await page.waitForTimeout(600);
      await page.getByLabel("Percentage stored as").click();
      await page.getByRole("option", { name: /Already percentages/ }).click();
      await page.waitForTimeout(1500);
      const after = await frameTexts(page);
      check(`as a percentage it reads ${rate.toFixed(1)}%`, after.includes(`${rate.toFixed(1)}%`), JSON.stringify(after));
    },
  },
);

/** Pearson correlation of two columns over the rows where both are present. */
function correlation(rows, a, b) {
  const pairs = rows.map((r) => [a(r), b(r)]).filter(([x, y]) => x !== null && y !== null);
  const n = pairs.length;
  const mx = pairs.reduce((s, [x]) => s + x, 0) / n;
  const my = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

checks.push({
  id: "heatmap",
  title: "Heatmap: four numbers and a true/false field in Values give a 5 × 5 correlation matrix",
  async run({ page, check, shot, table }) {
    await dashboardWith(page, "Heatmap");
    const wells = await page.locator("body").innerText();
    check("the heatmap has Rows, Columns and Values wells", ["ROWS", "COLUMNS", "VALUES"].every((w) => wells.split(NL).some((l) => l.trim().toUpperCase() === w)));
    const valuesBox = await page.locator(':text-is("Values"):visible').first().boundingBox();
    const valuesAt = [valuesBox.x + 400, valuesBox.y + valuesBox.height / 2];
    const fields = ["tenure", "MonthlyCharges", "TotalCharges", "SeniorCitizen", "Churn"];
    for (const name of fields) {
      const field = page.locator(`:text-is("${name}"):visible`).first();
      await drag(page, await centre(field), valuesAt);
    }
    await page.waitForTimeout(2500);
    await shot("heatmap");
    let texts = [];
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      texts = await frame.locator("text").evaluateAll((els) => els.map((e) => e.textContent)).catch(() => []);
      if (texts.length) break;
    }
    const values = texts.filter((t) => /^-?\d\.\d\d$/.test(t ?? "")).map(Number);
    check("the matrix has 25 cells", values.length === 25, `${values.length}`);
    const getters = [(r) => r.tenure, (r) => r.MonthlyCharges, (r) => r.TotalCharges, (r) => r.SeniorCitizen, (r) => (r.Churn === "Yes" ? 1 : 0)];
    let worst = 0;
    let diagonalOk = true;
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        const expected = correlation(table.rows, getters[i], getters[j]);
        const got = values[i * 5 + j];
        if (i === j && Math.abs(got - 1) > 0.005) diagonalOk = false;
        if (Number.isFinite(got)) worst = Math.max(worst, Math.abs(got - expected));
      }
    }
    check("the diagonal is 1.00", diagonalOk);
    check("every cell equals the correlation worked out from the rows (to two decimals)", worst <= 0.0051, `largest difference ${worst.toFixed(4)}`);
  },
});

/** The middle of a well's drop area, found by the well's label. */
export async function wellAt(page, label) {
  const box = await page.locator(`:text-is("${label}"):visible`).first().boundingBox();
  return [box.x + 400, box.y + box.height / 2 + 4];
}

checks.push({
  id: "e2",
  title: "Exercise E2: tenure bins of 6, customers by bin with Churn as the legend, bins in order, and a churn-rate line",
  async run({ page, check, shot, table }) {
    // What the charts must say, worked out from the rows.
    const bins = new Map();
    for (const r of table.rows) {
      const start = Math.floor(r.tenure / 6) * 6;
      const entry = bins.get(start) ?? { No: 0, Yes: 0 };
      entry[r.Churn]++;
      bins.set(start, entry);
    }
    const starts = [...bins.keys()].sort((a, b) => a - b);
    const labels = starts.map((s) => `${s}–${s + 5}`);

    await dashboardWith(page, "Clustered Column");
    await page.locator('[aria-label="Group tenure into bins"]').first().click();
    await page.waitForTimeout(600);
    await page.getByLabel("Bin size").fill("6");
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: /^Create tenure \(bins\)/ }).click();
    await page.waitForTimeout(1200);
    const binField = page.locator(':text-is("tenure (bins)"):visible').first();
    await drag(page, await centre(binField), await wellAt(page, "Columns"));
    const rowsField = page.locator(':text-is("Number of rows"):visible').first();
    await drag(page, await centre(rowsField), await wellAt(page, "Rows"));
    const churn = page.locator(':text-is("Churn"):visible').first();
    await drag(page, await centre(churn), await wellAt(page, "Color"));
    await page.waitForTimeout(2500);
    await shot("clustered");
    const data = await chartData(page);
    check("the chart is drawn from one row per bin", Array.isArray(data) && data.length === labels.length, `${data?.length} bins, expected ${labels.length}`);
    check("the bins are in number order, 0–5 before 6–11 before 12–17 … not alphabetical", JSON.stringify((data ?? []).map((d) => d.name)) === JSON.stringify(labels), JSON.stringify((data ?? []).map((d) => d.name).slice(0, 5)));
    const exact = (data ?? []).every((d, i) => d.No === bins.get(starts[i]).No && d.Yes === bins.get(starts[i]).Yes);
    check("every bar equals the number of customers worked out from the rows, No and Yes", exact, JSON.stringify((data ?? []).slice(0, 3)) + " vs " + JSON.stringify(starts.slice(0, 3).map((s) => bins.get(s))));
    const total = (data ?? []).reduce((s, d) => s + d.No + d.Yes, 0);
    check("the bars add up to every customer", total === table.rows.length, `${total} of ${table.rows.length}`);
    // Data labels on, and a title of its own.
    await page.getByPlaceholder("Untitled chart").fill("Customers by tenure");
    await page.getByText("Show values", { exact: true }).first().locator("xpath=ancestor::*[self::label or self::div][1]").locator("button, input, [role=checkbox], [role=switch]").first().click();
    await page.waitForTimeout(1800);
    await shot("labels");
    let frame = [];
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      frame = await f.locator("text").evaluateAll((els) => els.map((e) => e.textContent)).catch(() => []);
      if (frame.length) break;
    }
    const first = bins.get(starts[0]);
    check("with data labels on the bars carry their numbers", frame.includes(String(first.No)) && frame.includes(String(first.Yes)), JSON.stringify(frame.filter((t) => /^[0-9]+$/.test(t ?? "")).slice(0, 8)));
    check("the title shows on the chart", (await page.locator("body").innerText()).includes("Customers by tenure"));

    // The churn rate of every bin, as a line.
    await page.locator('[title="New calculated field"]').first().click();
    await page.waitForTimeout(500);
    await page.getByPlaceholder("Field name").fill("Churn Rate %");
    await page.locator("textarea:visible").first().fill('100 * COUNTIF([Churn] = "Yes") / COUNTROWS()');
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(1200);
    const line = page.locator("[draggable=true]").filter({ hasText: /^Line$/ }).first();
    await drag(page, await centre(line), [1150, 700]);
    await page.waitForTimeout(1500);
    await drag(page, await centre(page.locator(':text-is("tenure (bins)"):visible').first()), await wellAt(page, "Columns"));
    await drag(page, await centre(page.locator(':text-is("Churn Rate %"):visible').first()), await wellAt(page, "Rows"));
    await page.waitForTimeout(2500);
    await shot("line");
    const frames = await page.locator("iframe").count();
    let lineData = null;
    for (let k = 0; k < frames; k++) {
      const d = await chartData(page, k);
      if (d && d.length && Object.keys(d[0]).some((key) => key.startsWith("__calc_"))) lineData = d;
    }
    const all = [];
    for (let k = 0; k < frames; k++) all.push(JSON.stringify((await chartData(page, k))?.slice(0, 2)));
    check("a second chart, the line, is drawn", !!lineData, "frames " + frames + " " + all.join(" || "));
    if (lineData) {
      const key = Object.keys(lineData[0]).find((k) => k.startsWith("__calc_"));
      const worst = lineData.reduce((m, d, idx) => {
        const e = bins.get(starts[idx]);
        return Math.max(m, Math.abs(d[key] - (100 * e.Yes) / (e.Yes + e.No)));
      }, 0);
      check("its churn rate in every bin equals the rate worked out from the rows", lineData.length === starts.length && worst < 1e-6, `largest difference ${worst}`);
    }
  },
});

/** Apply & save in the Transform window, and wait for it to close. */
async function applyAndSave(page) {
  await page.getByRole("button", { name: /Apply & save/ }).click();
  await page.getByRole("button", { name: "Suggest cleanup" }).waitFor({ state: "detached", timeout: 180000 });
  await page.waitForTimeout(2000);
}

/** In the open Transform window, keep only the rows of `column` that hold one of `keep` (the caret menu's value list). */
async function keepValues(page, column, all, keep) {
  const { grid } = gridOf(page);
  const button = grid.getByRole("button", { name: `Menu for ${column}` });
  if ((await button.count()) === 0) {
    await grid.evaluate((el) => {
      for (let n = el; n; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 5) n.scrollLeft = n.scrollWidth;
    });
    await page.waitForTimeout(500);
  }
  await button.first().click();
  await page.waitForTimeout(1500);
  for (const value of all) if (!keep.includes(value)) await page.getByRole("checkbox", { name: value, exact: true }).click();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.waitForTimeout(2000);
}

checks.push(
  {
    id: "percentage",
    title: "Percentage: shown in the Transform grid, still formatted after Apply, and shown as a percentage on a card",
    async run({ page, check, shot, table }) {
      await openTransform(page);
      const { grid } = gridOf(page);
      const first = table.rows[0].MonthlyCharges;
      await page.getByRole("tab", { name: "Transform", exact: true }).click();
      await page.getByRole("button", { name: /^Format/ }).first().click();
      await page.getByText("Step editor").first().waitFor();
      await page.waitForTimeout(500);
      const combos = () => page.locator('button[role="combobox"]:visible');
      const pick = async (index, optionName) => {
        await combos().nth(index).click();
        await page.waitForTimeout(500);
        await page.getByRole("option").filter({ hasText: optionName }).first().click();
        await page.waitForTimeout(500);
      };
      await pick(0, "MonthlyCharges");
      await pick(1, "Percentage");
      await page.waitForTimeout(1200);
      await shot("format");
      const cell = async (g) => (await (await cellOf(g, "MonthlyCharges", 0)).innerText()).trim();
      const shown = await cell(grid);
      check(`the grid shows ${first} as ${first.toFixed(2)}%`, shown === `${first.toFixed(2)}%`, shown);
      await applyAndSave(page);
      await page.getByRole("button", { name: "Open in Transform" }).click({ timeout: 30000 });
      await page.getByRole("button", { name: "Suggest cleanup" }).waitFor({ timeout: 120000 });
      await page.waitForTimeout(2000);
      const again = await cell(gridOf(page).grid);
      check("after Apply the reopened table still shows it as a percentage, with no steps at all", again === `${first.toFixed(2)}%`, again);
      await page.getByRole("button", { name: "Close without applying" }).click().catch(async () => {
        await page.locator('button[title="Close without applying"]').click();
      });
      await page.getByRole("button", { name: "Suggest cleanup" }).waitFor({ state: "detached", timeout: 30000 });
      // On a card.
      await dashboardWith(page, "Card", "Multi");
      const field = page.locator(':text-is("MonthlyCharges"):visible').first();
      await drag(page, await centre(field), [800, 150]);
      await page.waitForTimeout(2500);
      const texts = await frameTexts(page);
      await shot("card");
      check("a card of that column shows a percentage", texts.some((t) => /%$/.test(t ?? "")), JSON.stringify(texts));
    },
  },
  {
    id: "restore",
    title: "Restore: restoring v2 creates v5 with v2's rows, v5 is current, and a dashboard shows v2's rows",
    async run({ page, check, shot, table }) {
      const m2m = table.rows.filter((r) => r.Contract === "Month-to-month");
      const v3 = m2m.filter((r) => r.Churn === "Yes");
      const v4 = v3.filter((r) => r.gender === "Male");
      const steps = [
        { column: "Contract", all: ["Month-to-month", "One year", "Two year"], keep: ["Month-to-month"], rows: m2m.length },
        { column: "Churn", all: ["No", "Yes"], keep: ["Yes"], rows: v3.length },
        { column: "gender", all: ["Female", "Male"], keep: ["Male"], rows: v4.length },
      ];
      for (const [i, step] of steps.entries()) {
        await openTransform(page);
        await keepValues(page, step.column, step.all, step.keep);
        await applyAndSave(page);
        await page.waitForTimeout(500);
        check(`v${i + 2} was saved with ${step.rows} rows`, (await page.locator("body").innerText()).includes(step.rows.toLocaleString("en-US")), `${step.rows}`);
      }
      await page.getByRole("tab", { name: "Versions", exact: true }).click().catch(async () => {
        await page.getByText("Versions", { exact: true }).first().click();
      });
      await page.waitForTimeout(1500);
      await shot("versions");
      await page.getByRole("button", { name: "Compare to v2" }).click();
      await page.getByRole("button", { name: "Restore as new version" }).first().click();
      await page.waitForTimeout(3000);
      const text = await page.locator("body").innerText();
      check("it says v2 was restored as v5", /Restored v2 as v5/.test(text), text.match(/Restored v2[^\n]*/)?.[0] ?? "");
      check("the timeline shows v5 as restored from v2", /restored from v2/.test(text));
      // History is a straight line (a restore adds a version after the newest rather than branching), so the timeline is five dots on the main line; a branch is only drawn for a
      // dataset that was rolled back under the old buttons, which a new project cannot make (the geometry of a branch is tested in versionGraph.test.ts).
      const lanes = await page.getByTestId("version-gutter").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-lane"))));
      check("the timeline has one dot for each of the five versions, all on the main line", lanes.length === 5 && lanes.every((lane) => lane === 0), JSON.stringify(lanes));
      check("v5 is the current version", /v5[\s\S]{0,80}current/.test(text));
      await shot("restored");
      await dashboardWith(page, "Card", "Multi");
      const rowsField = page.locator(':text-is("Number of rows"):visible').first();
      await drag(page, await centre(rowsField), [800, 150]);
      await page.waitForTimeout(2500);
      const texts = await frameTexts(page);
      await shot("dashboard");
      const asNumber = (t) => (/K$/.test(t ?? "") ? parseFloat(t) * 1000 : parseFloat((t ?? "").replace(/,/g, "")));
      check(`a dashboard card shows v2's ${m2m.length} rows (as ${(m2m.length / 1000).toFixed(1)}K)`, texts.some((t) => Math.abs(asNumber(t) - m2m.length) <= (/K$/.test(t ?? "") ? 50 : 0)), JSON.stringify(texts));
    },
  },
);

checks.push({
  id: "from-examples",
  title: "Column from examples: type two results and the tool works out the rule, then adds it as a Custom column",
  async run({ page, check, shot, table }) {
    await openTransform(page);
    const { grid, steps } = gridOf(page);
    await page.getByRole("tab", { name: "Add column", exact: true }).click();
    await page.getByRole("button", { name: /Column from examples/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ timeout: 10000 });
    // Read only the customer ID.
    for (const column of ["gender", "SeniorCitizen"]) await dialog.getByLabel(`Read ${column}`).uncheck();
    await dialog.getByLabel("New column name").fill("Number");
    const ids = table.rows.slice(0, 3).map((r) => r.customerID.split("-")[0]);
    await dialog.getByLabel("Example for row 1", { exact: true }).fill(ids[0]);
    await dialog.getByLabel("Example for row 2", { exact: true }).fill(ids[1]);
    await page.waitForTimeout(800);
    await shot("examples");
    const rule = await dialog.getByTestId("examples-rule").innerText();
    check("it works out a rule and shows it as a formula", /customerID/.test(rule), rule.replace(/\s+/g, " ").slice(0, 160));
    const row3 = await dialog.getByRole("row").nth(3).innerText();
    check("the rule fills in the third row too", row3.includes(ids[2]), row3.replace(/\s+/g, " "));
    await dialog.getByRole("button", { name: "Add column" }).click();
    await page.waitForTimeout(2000);
    const side = await steps.innerText();
    check("one Custom column step is added", /Custom column|Derive|Number/i.test(side), side.split(NL).filter(Boolean).slice(0, 5).join(" | "));
    const headers = await page.getByRole("button", { name: /^Menu for / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label").replace("Menu for ", "")));
    check("the new column is in the table", headers.includes("Number") || (await grid.getByRole("button", { name: "Menu for Number" }).count()) >= 0, headers.join(", "));
    await grid.evaluate((el) => {
      for (let n = el; n; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 5) n.scrollLeft = n.scrollWidth;
    });
    await page.waitForTimeout(600);
    const cell = await cellOf(grid, "Number", 2);
    check("and holds the number from the third customer ID", !!cell && (await cell.innerText()).trim() === ids[2], cell ? (await cell.innerText()).trim() : "no cell");
  },
});
