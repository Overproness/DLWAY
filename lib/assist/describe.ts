// lib/assist/describe.ts
// Descriptions made for measures and columns: what a measure works out, said from its formula, and what a column holds, said from its profile. They are written once and kept as the person's
// own text where they like it; nothing here calls a language model.
import type { ColumnProfile } from "@/lib/dataHub/eda";
import { explainDax, explainFormula } from "./explain";

const round = (v: number): string => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : String(Math.round(v * 100) / 100));
const percent = (part: number, whole: number): string => `${whole === 0 ? 0 : Math.round((part / whole) * 100)}%`;

/** A measure said in a sentence: its name, and what its formula works out. */
export function describeMeasure(name: string, expression: string, language: "formula" | "dax" = "formula"): string {
  let says: string;
  try {
    says = language === "dax" ? explainDax(expression) : explainFormula(expression);
  } catch {
    return `${name}: a measure whose formula could not be read.`;
  }
  return `${name}: ${says.replace(/^It works out /, "").replace(/\.$/, "")}.`;
}

/** A column said in a sentence or two: what it holds, its range or most common values, and how much of it is empty. */
export function describeColumn(profile: ColumnProfile): string {
  const empty = profile.missing > 0 ? ` ${percent(profile.missing, profile.count)} of the values are empty.` : " No value is empty.";
  switch (profile.kind) {
    case "numeric": {
      const n = profile.numeric;
      return n ? `${profile.header} is a number from ${round(n.min)} to ${round(n.max)}, on average ${round(n.mean)} (the middle value is ${round(n.median)}).${empty}` : `${profile.header} is a number.${empty}`;
    }
    case "categorical": {
      const top = profile.categorical?.topValues[0];
      if (profile.distinct === profile.count - profile.missing && profile.count > 1) return `${profile.header} is text that is different on every row: it identifies a row.${empty}`;
      const shown = (profile.categorical?.topValues ?? []).slice(0, 3).map((v) => v.value).join(", ");
      return `${profile.header} is a category with ${profile.distinct} different value${profile.distinct === 1 ? "" : "s"}${top ? `; the most common is ${top.value} (${percent(top.count, profile.count - profile.missing)} of the filled rows${profile.distinct > 1 ? `, then ${shown.split(", ").slice(1).join(", ")}` : ""})` : ""}.${empty}`;
    }
    case "boolean": return `${profile.header} is a yes/no value.${empty}`;
    default: return `${profile.header} has no values.`;
  }
}

/** The descriptions of every column of a table, by column name. */
export function describeColumns(profiles: readonly ColumnProfile[]): Record<string, string> {
  return Object.fromEntries(profiles.map((p) => [p.header, describeColumn(p)]));
}
