// The forms audit of the plan (§6 "Forms"): every registered tool's form is checked, and the test fails on a text box that holds JSON, a choice shown as an internal id, a column
// list without the bulk controls, and a setting with no label. It reads each setting through `fieldControl` (lib/ml/preprocessing/formFields.ts), the same function the form
// draws with, so it checks what the person would see rather than a copy of it. The tools that have a form of their own (Join, Append, Replace values, Data type, Edited cells)
// are checked by their own labels, since the generic form never draws their settings.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import "../../lib/ml/preprocessing/transforms";
import { getAllTransforms } from "../../lib/ml/preprocessing/registry";
import {
  fieldControl,
  readsAsPlainWords,
  shownChoices,
} from "../../lib/ml/preprocessing/formFields";
import {
  BESPOKE_FORMS,
  TRANSFORM_WINDOW_FORMS,
} from "../../components/studio/PrepFlowPanel/canvas/nodeForms/registry";

const hasOwnForm = (id: string) =>
  id in BESPOKE_FORMS || id in TRANSFORM_WINDOW_FORMS;

/** Settings the audit lets through, and why. The list can only shrink: a line here that no longer needs it fails the test below. */
const KNOWN_GAPS: Record<string, string> = {};
const source = (rel: string) =>
  fs.readFileSync(path.join(__dirname, "..", "..", rel), "utf8");

describe("every tool's form", () => {
  const transforms = getAllTransforms();

  it("covers every registered tool", () => {
    expect(transforms.length).toBeGreaterThanOrEqual(100);
  });

  it("gives every setting a label", () => {
    const missing = transforms.flatMap((t) =>
      Object.entries(t.paramsSchema.properties)
        .filter(([, f]) => !f.label || f.label.trim() === "")
        .map(([key]) => `${t.id}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it("has no text box that holds JSON", () => {
    const flagged: string[] = [];
    for (const t of transforms) {
      if (hasOwnForm(t.id)) continue;
      for (const [key, field] of Object.entries(t.paramsSchema.properties)) {
        if (fieldControl(field) !== "text") continue;
        const holdsStructure =
          Array.isArray(field.default) ||
          (!!field.default && typeof field.default === "object") ||
          field.default === "{}" ||
          field.default === "[]" ||
          /json/i.test(field.label);
        if (holdsStructure && !(`${t.id}.${key}` in KNOWN_GAPS))
          flagged.push(`${t.id}.${key} (${field.label})`);
      }
    }
    expect(flagged).toEqual([]);
  });

  it("lists as a gap only what still is one", () => {
    const stillFlagged = new Set<string>();
    for (const t of transforms) {
      for (const [key, field] of Object.entries(t.paramsSchema.properties)) {
        if (
          fieldControl(field) === "text" &&
          !hasOwnForm(t.id) &&
          (/json/i.test(field.label) ||
            Array.isArray(field.default) ||
            field.default === "{}")
        )
          stillFlagged.add(`${t.id}.${key}`);
      }
    }
    expect(
      Object.keys(KNOWN_GAPS).filter((id) => !stillFlagged.has(id)),
    ).toEqual([]);
  });

  it("shows no choice as an internal id", () => {
    const flagged: string[] = [];
    for (const t of transforms) {
      for (const [key, field] of Object.entries(t.paramsSchema.properties)) {
        const control = fieldControl(field);
        if (control !== "select" && control !== "choice-chips") continue;
        const ids = shownChoices(field).filter(
          (c) => !readsAsPlainWords(c.label),
        );
        if (ids.length > 0)
          flagged.push(`${t.id}.${key}: ${ids.map((c) => c.label).join(", ")}`);
      }
    }
    expect(flagged).toEqual([]);
  });

  it("never draws a choice with nothing to choose from as a text box, nor a column list for something that is not columns", () => {
    const flagged: string[] = [];
    for (const t of transforms) {
      if (hasOwnForm(t.id)) continue;
      for (const [key, field] of Object.entries(t.paramsSchema.properties)) {
        if (field.type === "select" && !field.enum && !field.options)
          flagged.push(`${t.id}.${key}: a choice with no choices`);
        if (
          fieldControl(field) === "column-picker" &&
          !field.columnRole &&
          !field.acceptedColumnTypes
        )
          flagged.push(`${t.id}.${key}: a column list with no column role`);
      }
    }
    expect(flagged).toEqual([]);
  });

  it("shows a setting only under a setting that exists", () => {
    const flagged = transforms.flatMap((t) =>
      Object.entries(t.paramsSchema.properties)
        .filter(
          ([, f]) =>
            f.visibleWhen &&
            !(f.visibleWhen.field in t.paramsSchema.properties),
        )
        .map(([key, f]) => `${t.id}.${key} waits for ${f.visibleWhen!.field}`),
    );
    expect(flagged).toEqual([]);
  });

  it("draws every column list with the one picker that has Select all, Clear, Invert, a count, a search box and the shortcuts by type", () => {
    const form = source("components/studio/PrepFlowPanel/ParamsForm.tsx");
    expect(form).toMatch(
      /control === "column-picker"\s*\?\s*\(\s*<ColumnMultiPicker/,
    );
    const picker = source(
      "components/studio/PrepFlowPanel/fields/ColumnMultiPicker.tsx",
    );
    for (const word of [
      "Select all",
      "Clear",
      "Invert",
      "Search columns",
      "selected",
      "All text",
      "All numbers",
      "All dates",
      "All true/false",
    ])
      expect(picker, word).toContain(word);
  });
});
