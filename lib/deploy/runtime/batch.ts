// Scoring a CSV in the page: every row through the model, one table of answers to look at and to download. Nothing is uploaded; the file
// is read here and answered here.

import { fillString, type AppSpec } from "../app/spec";
import type { SignatureField } from "../signature/types";
import { toCsv, parseCsv } from "./csv";
import type { OutputResult } from "./decode";
import { el } from "./dom";
import type { LoadedModel } from "./model";
import type { FieldValues } from "./prep";

export interface ScoredCsv {
  header: string[];
  rows: (string | number | boolean | null)[][];
  /** Rows that could not be scored, with why. They stay in the table, with the reason in the last column. */
  failed: number;
}

const norm = (s: string) => s.trim().toLowerCase();

/** The column of the file for each field, by its name or its label. A field with no column and no starting value is a problem; with one, it takes its starting value. */
export function matchColumns(headers: string[], fields: SignatureField[]): { columns: Map<string, number>; missing: string[] } {
  const columns = new Map<string, number>();
  const missing: string[] = [];
  for (const field of fields) {
    const at = headers.findIndex((h) => norm(h) === norm(field.name) || norm(h) === norm(field.label));
    if (at >= 0) columns.set(field.name, at);
    else if (field.default === undefined) missing.push(field.name);
  }
  return { columns, missing };
}

function answerCells(outputsCount: number, result: OutputResult): { names: string[]; cells: (string | number)[] } {
  const prefix = outputsCount > 1 ? `${result.name} ` : "";
  switch (result.kind) {
    case "classes":
    case "binary":
      return {
        names: [`${prefix}prediction`, `${prefix}confidence`, ...result.top.slice(0, 20).map((t) => `${prefix}probability of ${t.label}`)],
        cells: [result.label, Number(result.confidence.toFixed(4)), ...result.top.slice(0, 20).map((t) => Number(t.score.toFixed(4)))],
      };
    case "number":
      return { names: [`${prefix}${result.name}`], cells: [Number(result.value.toFixed(6))] };
    default:
      return { names: [`${prefix}${result.name}`], cells: [JSON.stringify(result.values.slice(0, 8))] };
  }
}

/** Runs a CSV's rows through a tabular model. Throws when a column the model needs is missing, and says which. */
export async function scoreCsv(model: LoadedModel, text: string, onProgress?: (done: number, total: number) => void): Promise<ScoredCsv> {
  const input = model.signature.input;
  if (input.kind !== "tabular") throw new Error("Batch scoring is for models that take a row of values.");
  const parsed = parseCsv(text);
  if (parsed.length < 2) throw new Error("The file has no rows to score. The first line must name the columns.");
  const [headers, ...body] = parsed;
  const { columns, missing } = matchColumns(headers, input.fields);
  if (missing.length > 0) throw new Error(`The file has no column for: ${missing.join(", ")}.`);

  const header = [...headers];
  const out: ScoredCsv["rows"] = [];
  let failed = 0;
  let answerNames: string[] | null = null;
  let width = 0;
  for (let i = 0; i < body.length; i++) {
    // Every row the width of the header, so a short line cannot shift the answers into the wrong columns.
    const row = headers.map((_, c) => body[i][c] ?? "");
    const values: FieldValues = {};
    for (const field of input.fields) {
      const at = columns.get(field.name);
      if (at !== undefined) values[field.name] = row[at];
    }
    let cells: (string | number)[] = [];
    let error = "";
    try {
      const results = Object.values(await model.predict(values));
      const names: string[] = [];
      for (const result of results) {
        const one = answerCells(results.length, result);
        names.push(...one.names);
        cells.push(...one.cells);
      }
      answerNames ??= names;
      width = names.length;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      failed += 1;
      cells = [];
    }
    out.push([...row, ...(cells.length > 0 ? cells : new Array(width).fill("")), error]);
    onProgress?.(i + 1, body.length);
    if (i % 20 === 19) await new Promise((resolve) => setTimeout(resolve));
  }
  header.push(...(answerNames ?? []), "error");
  // Rows scored before the first answer had no cells to pad: make every row the width of the header.
  for (const row of out) {
    const error = row.pop() as string;
    while (row.length < header.length - 1) row.push("");
    row.push(error);
  }
  return { header, rows: out, failed };
}

/** The batch block: choose a file, watch it score, see the first rows, download all of them. */
export function batchBlock(model: LoadedModel, spec: AppSpec): HTMLElement {
  const input = model.signature.input;
  const fields = input.kind === "tabular" ? input.fields : [];
  const status = el("p", { class: "note", role: "status" });
  const progress = el("progress", { value: "0", max: "1" });
  progress.hidden = true;
  const result = el("div");
  const file = el("input", { type: "file", accept: ".csv,text/csv", class: "visually-hidden", tabindex: "-1", "aria-label": spec.strings.batchChoose, "data-input": "csv" });
  const choose = el("button", { type: "button", class: "secondary" }, spec.strings.batchChoose);
  choose.addEventListener("click", () => file.click());

  file.addEventListener("change", async () => {
    const picked = file.files?.[0];
    if (!picked) return;
    result.textContent = "";
    status.className = "note";
    progress.hidden = false;
    progress.value = 0;
    choose.disabled = true;
    try {
      const scored = await scoreCsv(model, await picked.text(), (done, total) => {
        progress.value = done / total;
        status.textContent = fillString(spec.strings.batchProgress, { done, total });
      });
      status.textContent = fillString(spec.strings.batchDone, { total: scored.rows.length, failed: scored.failed });
      const table = el("table", {}, el("thead", {}, el("tr", {}, ...scored.header.map((h) => el("th", {}, h)))));
      const tbody = el("tbody");
      for (const row of scored.rows.slice(0, 20)) tbody.append(el("tr", {}, ...row.map((cell) => el("td", {}, cell === null ? "" : String(cell)))));
      table.append(tbody);
      const download = el("button", { type: "button" }, spec.strings.batchDownload);
      download.addEventListener("click", () => {
        const url = URL.createObjectURL(new Blob([toCsv([scored.header, ...scored.rows])], { type: "text/csv" }));
        const link = el("a", { href: url, download: `${model.manifest.name.replace(/[^a-z0-9-_]+/gi, "-") || "results"}-scored.csv` });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      result.append(el("div", { class: "scroll" }, table), el("div", { class: "actions" }, download));
    } catch (error) {
      status.className = "error";
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      progress.hidden = true;
      choose.disabled = false;
      file.value = "";
    }
  });

  return el(
    "div",
    {},
    el("p", { class: "meta" }, fillString(spec.strings.batchHelp, { columns: fields.map((f) => f.name).join(", ") })),
    el("div", { class: "actions" }, choose, file),
    progress,
    status,
    result,
  );
}
