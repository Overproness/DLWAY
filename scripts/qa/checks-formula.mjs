// Browser checks for the formula language in the Transform window: a Custom column with a function of the rows around a row, one within groups, a text function, a regular
// expression, and the Python and SQL the window shows for them. Each is { id, title, run(ctx) }; `ctx.table` holds the churn rows.
import { gridOf, openTransform, NL } from "./harness.mjs";
import { cellOf } from "./checks-data.mjs";

/** Adds a Custom column through the ribbon and waits for the preview to take it. */
async function addCustomColumn(page, name, formula) {
  // A ribbon tab that is already open closes when it is clicked again.
  const custom = page.getByRole("button", { name: /^Custom column/ }).first();
  if (!(await custom.isVisible().catch(() => false))) await page.getByRole("tab", { name: "Add column", exact: true }).click();
  await custom.click();
  const box = page.getByPlaceholder("e.g. [price] * [quantity]");
  await box.waitFor({ timeout: 15000 });
  await page.getByText("Output column name").first().locator("xpath=following::input[1]").fill(name);
  await box.fill(formula);
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Add step", exact: true }).click();
  await page.waitForTimeout(1500);
}

const number = (text) => Number(String(text).replace(/,/g, ""));

export const checks = [
  {
    id: "formula-rows",
    title: "Custom columns with a running total, a rank within groups, PROPER and a regular expression: the cells are worked out from the rows, and the code view shows the helpers",
    async run({ page, context, check, shot, table }) {
      await openTransform(page);
      const { grid } = gridOf(page);

      // a step that has just been added is blank: the form says what is missing and nothing breaks
      await page.getByRole("tab", { name: "Add column", exact: true }).click();
      await page.getByRole("button", { name: /^Custom column/ }).first().click();
      await page.getByPlaceholder("e.g. [price] * [quantity]").waitFor({ timeout: 15000 });
      await page.waitForTimeout(1500);
      const blank = await page.locator("body").innerText();
      check("a blank Custom column step does not show a code error", !/Cannot read properties|undefined/.test(blank), blank.split(NL).filter((l) => /Cannot read|undefined/.test(l)).slice(0, 2).join(" | "));

      // RUNNINGTOTAL of a number column
      await page.getByText("Output column name").first().locator("xpath=following::input[1]").fill("Running charges");
      await page.getByPlaceholder("e.g. [price] * [quantity]").fill("RUNNINGTOTAL([MonthlyCharges])");
      await page.waitForTimeout(2500);
      await shot("running");
      await page.getByRole("button", { name: "Add step", exact: true }).click();
      await page.waitForTimeout(1500);
      let sum = 0;
      const expected = table.rows.slice(0, 4).map((r) => (sum += r.MonthlyCharges));
      const cells = [];
      for (let i = 0; i < 4; i++) {
        const cell = await cellOf(grid, "Running charges", i);
        cells.push(cell ? number(await cell.innerText()) : Number.NaN);
      }
      check("the running total of the first four rows is worked out from the rows", cells.every((v, i) => Math.abs(v - expected[i]) < 0.011), `${cells.join(", ")} vs ${expected.map((v) => v.toFixed(2)).join(", ")}`);

      // a rank within groups of rows
      await addCustomColumn(page, "Rank in contract", "RANK([MonthlyCharges]) OVER ([Contract])");
      const byContract = new Map();
      for (const r of table.rows) byContract.set(r.Contract, [...(byContract.get(r.Contract) ?? []), r.MonthlyCharges]);
      const rankOf = (r) => 1 + byContract.get(r.Contract).filter((v) => v > r.MonthlyCharges).length;
      const ranks = [];
      for (let i = 0; i < 4; i++) {
        const cell = await cellOf(grid, "Rank in contract", i);
        ranks.push(cell ? number(await cell.innerText()) : Number.NaN);
      }
      check("the rank within each contract is worked out from the rows", ranks.every((v, i) => v === rankOf(table.rows[i])), `${ranks.join(", ")} vs ${table.rows.slice(0, 4).map(rankOf).join(", ")}`);

      // a text function
      await addCustomColumn(page, "Contract words", "PROPER([Contract])");
      const proper = (t) => t.toLowerCase().replace(/(^|[^a-z0-9'])([a-z])/g, (_m, lead, letter) => lead + letter.toUpperCase());
      const words = [];
      for (let i = 0; i < 3; i++) {
        const cell = await cellOf(grid, "Contract words", i);
        words.push(cell ? (await cell.innerText()).trim() : "");
      }
      check("PROPER capitalises each word", words.every((v, i) => v === proper(table.rows[i].Contract)), words.join(" | "));

      // a regular expression
      await addCustomColumn(page, "Id number", 'REGEXEXTRACT([customerID], "^[0-9]+")');
      const digits = [];
      for (let i = 0; i < 3; i++) {
        const cell = await cellOf(grid, "Id number", i);
        digits.push(cell ? (await cell.innerText()).trim() : "");
      }
      check("REGEXEXTRACT takes the leading digits of the customer ID", digits.every((v, i) => v === table.rows[i].customerID.split("-")[0]), digits.join(" | "));

      // the code the window shows (the editor draws only the lines in view, so the whole text is read through Copy)
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
      await page.getByRole("button", { name: ".py", exact: true }).click();
      await page.waitForTimeout(600);
      const python = await page.evaluate(() => navigator.clipboard.readText());
      const has = (text, ...parts) => parts.every((part) => text.includes(part));
      check("the Python has the row helpers, the text helpers and each formula as a helper call", has(python, "def _f_across(", "def _f_fn_PROPER(", '_f_across("RUNNINGTOTAL"', '_f_over(df, ["Contract"]', "_f_regexextract("), python.length + " characters");
      await shot("python");
      await page.getByText("Copy:").locator("xpath=..").getByRole("button", { name: "SQL", exact: true }).click();
      await page.waitForTimeout(600);
      const sql = await page.evaluate(() => navigator.clipboard.readText());
      // The regular expression is the one formula the database does not take (RE2 reads a pattern differently), so the SQL stops before it and says nothing about it.
      check("the SQL folds the running total, the rank within groups and PROPER, numbering the rows once", has(sql, "row_number() OVER ()", "PARTITION BY", "list_transform"), sql.slice(0, 200).replace(/\s+/g, " "));
      await shot("sql");
    },
  },
];
