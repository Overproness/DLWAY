// The rules a workbook already holds: Excel's Data Validation (a whole number between 1 and 100, a dropdown list, text no longer than 20 characters) read out of the .xlsx file as this
// tool's own rules, so a workbook whose cells were guarded in Excel is guarded the same way here. A rule that has no equal here (a custom formula, a date window, "not between") is
// listed as skipped with the reason, never dropped silently.

import { unzipSync, strFromU8 } from "fflate";
import { newConstraintId, type Constraint } from "./constraints";

export interface SkippedValidation {
  sheet: string;
  ref: string;
  type: string;
  reason: string;
}

export interface ExcelValidationResult {
  constraints: Constraint[];
  skipped: SkippedValidation[];
  /** The sheet each constraint came from, by constraint id. */
  sheetOf: Record<string, string>;
}

const attr = (tag: string, name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const unescapeXml = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** A column letter as a number (A = 1). */
function columnNumber(letters: string): number {
  return letters.toUpperCase().split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unescapeXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
}

/** The cells of a sheet as { "B2": value }, strings resolved through the shared strings. */
function readCells(xml: string, shared: string[]): Map<string, string> {
  const cells = new Map<string, string>();
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const ref = attr(m[1], "r");
    if (!ref || m[2] === undefined) continue;
    const type = attr(m[1], "t");
    const v = /<v>([\s\S]*?)<\/v>/.exec(m[2])?.[1];
    if (type === "s" && v !== undefined) cells.set(ref, shared[Number(v)] ?? "");
    else if (type === "inlineStr") cells.set(ref, unescapeXml([...m[2].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
    else if (v !== undefined) cells.set(ref, unescapeXml(v));
  }
  return cells;
}

/** The cells of a range ("$A$2:$A$9", or "Lists!$A$2:$A$9") in reading order, empty ones left out. */
function rangeValues(ref: string, ownSheet: string, sheets: Map<string, Map<string, string>>): string[] {
  const bang = ref.lastIndexOf("!");
  const sheet = bang >= 0 ? ref.slice(0, bang).replace(/^'|'$/g, "").replace(/''/g, "'") : ownSheet;
  const cells = sheets.get(sheet);
  const m = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(bang >= 0 ? ref.slice(bang + 1) : ref);
  if (!cells || !m) return [];
  const c1 = columnNumber(m[1]);
  const r1 = Number(m[2]);
  const c2 = m[3] ? columnNumber(m[3]) : c1;
  const r2 = m[4] ? Number(m[4]) : r1;
  const out: string[] = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
      let letters = "";
      for (let n = c; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
      const v = cells.get(`${letters}${r}`);
      if (v !== undefined && v !== "") out.push(v);
    }
  }
  return out;
}

export function readExcelValidations(bytes: Uint8Array): ExcelValidationResult {
  const files = unzipSync(bytes);
  const text = (name: string): string | undefined => (files[name] ? strFromU8(files[name]) : undefined);
  const workbook = text("xl/workbook.xml") ?? "";
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  const shared = parseSharedStrings(text("xl/sharedStrings.xml"));
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attr(m[1], "Id");
    const to = attr(m[1], "Target");
    if (id && to) target.set(id, to.startsWith("/") ? to.slice(1) : `xl/${to}`);
  }
  const sheetFiles: { name: string; file: string }[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = attr(m[1], "name");
    const rid = /r:id="([^"]*)"/.exec(m[1])?.[1];
    const file = rid ? target.get(rid) : undefined;
    if (name && file) sheetFiles.push({ name: unescapeXml(name), file });
  }
  const xmlOf = new Map(sheetFiles.map((s) => [s.name, text(s.file) ?? ""]));
  const cellsOf = new Map([...xmlOf].map(([name, xml]) => [name, readCells(xml, shared)]));
  const constraints: Constraint[] = [];
  const skipped: SkippedValidation[] = [];
  const sheetOf: Record<string, string> = {};

  for (const { name: sheet } of sheetFiles) {
    const xml = xmlOf.get(sheet)!;
    const cells = cellsOf.get(sheet)!;
    for (const m of xml.matchAll(/<dataValidation\b([^>]*?)(?:\/>|>([\s\S]*?)<\/dataValidation>)/g)) {
      const type = attr(m[1], "type") ?? "none";
      const operator = attr(m[1], "operator") ?? "between";
      const sqref = unescapeXml(attr(m[1], "sqref") ?? "");
      const f1 = unescapeXml(/<formula1>([\s\S]*?)<\/formula1>/.exec(m[2] ?? "")?.[1] ?? "");
      const f2 = unescapeXml(/<formula2>([\s\S]*?)<\/formula2>/.exec(m[2] ?? "")?.[1] ?? "");
      // The column header is what the rule is called on: the text in row 1 of each column the rule covers.
      const columns = new Set<number>();
      for (const part of sqref.split(/\s+/).filter(Boolean)) {
        const r = /^\$?([A-Z]+)\$?\d*(?::\$?([A-Z]+)\$?\d*)?$/i.exec(part);
        if (!r) continue;
        const a = columnNumber(r[1]);
        const b = r[2] ? columnNumber(r[2]) : a;
        for (let c = Math.min(a, b); c <= Math.max(a, b); c++) columns.add(c);
      }
      const skip = (reason: string) => skipped.push({ sheet, ref: sqref, type, reason });
      if (columns.size === 0) {
        skip("it covers no column");
        continue;
      }
      const add = (column: string, make: (base: { id: string; column: string }) => Constraint) => {
        const c = make({ id: newConstraintId(), column });
        constraints.push(c);
        sheetOf[c.id] = sheet;
      };
      for (const col of columns) {
        let letters = "";
        for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
        const header = cells.get(`${letters}1`)?.trim();
        if (!header) {
          skip(`column ${letters} has no header in row 1`);
          continue;
        }
        if (type === "list") {
          const quoted = /^"([\s\S]*)"$/.exec(f1);
          const values = quoted ? quoted[1].split(",").map((v) => v.trim()).filter(Boolean) : rangeValues(f1, sheet, cellsOf);
          if (values.length === 0) skip("the list is empty or is made by a formula");
          else add(header, (b) => ({ ...b, kind: "in-list", values }));
        } else if (type === "whole" || type === "decimal" || type === "textLength") {
          const lo = Number(f1);
          const hi = Number(f2);
          if (!Number.isFinite(lo)) {
            skip("its limit is a formula or a cell reference");
            continue;
          }
          const whole = type !== "decimal";
          let min: number | undefined;
          let max: number | undefined;
          switch (operator) {
            case "between":
              if (!Number.isFinite(hi)) {
                skip("its upper limit is a formula or a cell reference");
                continue;
              }
              (min = lo), (max = hi);
              break;
            case "equal":
              (min = lo), (max = lo);
              break;
            case "greaterThanOrEqual":
              min = lo;
              break;
            case "lessThanOrEqual":
              max = lo;
              break;
            case "greaterThan":
              if (!whole) {
                skip('"greater than" a decimal has no inclusive equal here');
                continue;
              }
              min = lo + 1;
              break;
            case "lessThan":
              if (!whole) {
                skip('"less than" a decimal has no inclusive equal here');
                continue;
              }
              max = lo - 1;
              break;
            default:
              skip(`"${operator}" has no equal here`);
              continue;
          }
          if (type === "textLength") add(header, (b) => ({ ...b, kind: "length", min, max }));
          else add(header, (b) => ({ ...b, kind: "range", min, max }));
        } else {
          skip(type === "custom" ? "a custom formula has no equal here" : `a ${type} rule compares dates and times, which this tool's range rules do not`);
        }
      }
    }
  }
  return { constraints, skipped, sheetOf };
}
