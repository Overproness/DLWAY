// Quick measures: the calculations people reach for again and again, written as the DAX a measure holds, from a few choices (which measure, along which field). The result is an ordinary
// measure the model can keep and edit: nothing here is evaluated, it is only written.

export type QuickMeasureKind =
  | "running-total"
  | "percent-of-total"
  | "percent-of-grand-total"
  | "difference-from-previous"
  | "year-over-year"
  | "year-over-year-percent"
  | "month-over-month"
  | "rolling-average"
  | "weighted-average"
  | "star-rating"
  | "rank";

export interface QuickMeasureInput {
  kind: QuickMeasureKind;
  /** The measure it is made from, as written in DAX: [Sales]. For a weighted average, the column of values: Orders[unit_price]. */
  base: string;
  /** The field it runs along or splits by, written in DAX: 'Date'[Year-Month], Product[category]. */
  field?: string;
  /** The date column of the model's date table: 'Date'[Date]. Needed by the comparisons with an earlier year or month and by the rolling average. */
  dateColumn?: string;
  /** For a weighted average, the column of weights: Orders[qty]. */
  weight?: string;
  /** For a rolling average, how many months. */
  periods?: number;
  /** For a star rating, the lowest and highest value of the scale and how many stars. */
  scale?: { min: number; max: number; stars?: number };
  /** The name to give it; one is made from the choices when left out. */
  name?: string;
}

export interface QuickMeasure {
  name: string;
  expression: string;
  /** A format string for the measure. */
  format?: string;
}

const bare = (ref: string): string => ref.replace(/^\[|\]$/g, "").replace(/^.*\[(.*)\]$/, "$1");
const tableOf = (column: string): string | null => /^('?)([^'[\]]+)\1\[[^\]]+\]$/.exec(column.trim())?.[2] ?? null;

/** What a quick measure needs and does not have yet, or null. */
export function quickMeasureProblem(input: QuickMeasureInput): string | null {
  if (!input.base.trim()) return "Choose the measure to build on.";
  const needsField: QuickMeasureKind[] = ["running-total", "percent-of-total", "percent-of-grand-total", "difference-from-previous", "rank"];
  if (needsField.includes(input.kind) && !input.field?.trim()) return "Choose the field it runs along or is split by.";
  const needsDate: QuickMeasureKind[] = ["year-over-year", "year-over-year-percent", "month-over-month", "rolling-average"];
  if (needsDate.includes(input.kind) && !input.dateColumn?.trim()) return "Choose the date column of the date table.";
  if (input.kind === "weighted-average") {
    if (!input.weight?.trim()) return "Choose the column of weights.";
    if (!tableOf(input.base) || !tableOf(input.weight)) return "A weighted average needs table columns, such as Orders[unit_price] and Orders[qty].";
    if (tableOf(input.base) !== tableOf(input.weight)) return "The values and the weights have to be in the same table.";
  }
  if (input.kind === "star-rating" && (!input.scale || !(input.scale.max > input.scale.min))) return "Give the lowest and the highest value of the scale.";
  if (input.kind === "rolling-average" && !(Number(input.periods) >= 1)) return "Say how many months to average.";
  return null;
}

export function quickMeasure(input: QuickMeasureInput): QuickMeasure {
  const problem = quickMeasureProblem(input);
  if (problem) throw new Error(problem);
  const base = input.base.trim();
  const field = input.field?.trim() ?? "";
  const date = input.dateColumn?.trim() ?? "";
  const label = bare(base);
  const named = (name: string, expression: string, format?: string): QuickMeasure => ({ name: input.name?.trim() || name, expression, ...(format ? { format } : {}) });
  switch (input.kind) {
    case "running-total":
      return named(`${label} running total over ${bare(field)}`, `CALCULATE(${base}, FILTER(ALLSELECTED(${field}), ${field} <= MAX(${field})))`);
    case "percent-of-total":
      return named(`${label} % of total by ${bare(field)}`, `DIVIDE(${base}, CALCULATE(${base}, ALLSELECTED(${field})))`, "0.00%");
    case "percent-of-grand-total":
      return named(`${label} % of grand total by ${bare(field)}`, `DIVIDE(${base}, CALCULATE(${base}, ALL(${field})))`, "0.00%");
    case "difference-from-previous":
      return named(`${label} difference from previous ${bare(field)}`, `VAR current = ${base}\nVAR previous = CALCULATE(${base}, OFFSET(-1, ALLSELECTED(${field}), ORDERBY(${field})))\nRETURN IF(ISBLANK(previous), BLANK(), current - previous)`);
    case "year-over-year":
      return named(`${label} change from last year`, `${base} - CALCULATE(${base}, SAMEPERIODLASTYEAR(${date}))`);
    case "year-over-year-percent":
      return named(`${label} % change from last year`, `VAR last = CALCULATE(${base}, SAMEPERIODLASTYEAR(${date}))\nRETURN DIVIDE(${base} - last, last)`, "0.00%");
    case "month-over-month":
      return named(`${label} change from last month`, `${base} - CALCULATE(${base}, DATEADD(${date}, -1, MONTH))`);
    case "rolling-average":
      return named(`${label} ${input.periods}-month rolling average`, `AVERAGEX(DATESINPERIOD(${date}, MAX(${date}), -${Math.floor(Number(input.periods))}, MONTH), ${base})`);
    case "weighted-average": {
      const table = tableOf(base)!;
      const weight = input.weight!.trim();
      return named(`${bare(base)} weighted by ${bare(weight)}`, `DIVIDE(SUMX(${table}, ${base} * ${weight}), SUMX(${table}, ${weight}))`);
    }
    case "star-rating": {
      const { min, max, stars = 5 } = input.scale!;
      return named(`${label} star rating`, `VAR share = DIVIDE(${base} - ${min}, ${max - min})\nVAR filled = MAX(0, MIN(${stars}, ROUND(share * ${stars}, 0)))\nRETURN REPT("★", filled) & REPT("☆", ${stars} - filled)`);
    }
    case "rank":
      return named(`${label} rank by ${bare(field)}`, `RANKX(ALLSELECTED(${field}), ${base}, , DESC, DENSE)`, "0");
  }
}
