// A what-if parameter: a numeric range as a table of its own (one row for each step) and a measure that reads the value the person picked, which other measures use. What Power BI's "New parameter" makes.

import type { CalculatedTableDef, MeasureDef } from "./types";

export interface WhatIfParameter {
  name: string;
  min: number;
  max: number;
  step: number;
  /** What the measure answers when nothing is selected. */
  defaultValue?: number;
  format?: string;
}

/** The calculated table and the measure that make the parameter. The table has one column named like the parameter. */
export function whatIfParameter(p: WhatIfParameter): { table: CalculatedTableDef; measure: MeasureDef } {
  if (!(p.step > 0)) throw new Error("A what-if parameter needs a step above 0.");
  if (p.max < p.min) throw new Error("A what-if parameter needs a maximum that is not below its minimum.");
  const column = `'${p.name}'[${p.name}]`;
  return {
    table: { name: p.name, expression: `SELECTCOLUMNS(GENERATESERIES(${p.min}, ${p.max}, ${p.step}), "${p.name}", [Value])` },
    measure: { name: `${p.name} Value`, expression: `SELECTEDVALUE(${column}, ${p.defaultValue ?? p.min})`, table: p.name, format: p.format },
  };
}
