// The functions a formula can call, described for people: what each one is for, what it takes and
// an example. The formula editor's suggestions, the signature hint and the Formulas window all read
// from this one list. components/studio/dashboard/calculatedFields.ts is the engine that runs them,
// and a test keeps the two in step.

export type FormulaCategory = "math" | "text" | "logic" | "column";

export const FORMULA_CATEGORIES: { id: FormulaCategory; label: string; hint: string }[] = [
  { id: "math", label: "Math", hint: "Work out a number from other numbers, one row at a time." },
  { id: "text", label: "Text", hint: "Cut, join and compare text." },
  { id: "logic", label: "Logic", hint: "Choose a value by a condition, or deal with empty cells." },
  { id: "column", label: "Whole column", hint: "Summarise every row of a column into one number." },
];

export type ArgKind =
  /** A column in the dataset, written [Column]. */
  | "column"
  /** Anything: a column, a number, a piece of text or another formula. */
  | "any"
  | "number"
  | "text"
  | "condition";

export interface FormulaArg {
  name: string;
  kind: ArgKind;
  optional?: boolean;
  /** The last argument can be repeated: CONCAT(a, b, c, ...). */
  repeat?: boolean;
  hint?: string;
}

export interface FormulaFunction {
  name: string;
  category: FormulaCategory;
  args: FormulaArg[];
  summary: string;
  /** A complete formula using this function, shown in the Formulas window. */
  example: string;
  /** What the example gives, for the first row of an imagined table. */
  exampleResult?: string;
  /** Other names people look for it by. */
  aliases?: string[];
}

const a = (name: string, kind: ArgKind = "any", extra: Partial<FormulaArg> = {}): FormulaArg => ({ name, kind, ...extra });

export const FORMULA_FUNCTIONS: FormulaFunction[] = [
  // Math
  { name: "ABS", category: "math", args: [a("number", "number")], summary: "The number without its sign, so -5 becomes 5.", example: "ABS([change])", exampleResult: "ABS(-5) is 5" },
  { name: "ROUND", category: "math", args: [a("number", "number"), a("decimals", "number", { optional: true, hint: "Decimal places. Leave out for a whole number." })], summary: "Round a number to a number of decimal places.", example: "ROUND([price] * 1.2, 2)", exampleResult: "ROUND(3.14159, 2) is 3.14" },
  { name: "FLOOR", category: "math", args: [a("number", "number")], summary: "Round down to the nearest whole number.", example: "FLOOR([age])", exampleResult: "FLOOR(4.9) is 4" },
  { name: "CEIL", category: "math", args: [a("number", "number")], summary: "Round up to the nearest whole number.", example: "CEIL([hours])", exampleResult: "CEIL(4.1) is 5", aliases: ["CEILING"] },
  { name: "SQRT", category: "math", args: [a("number", "number")], summary: "The square root of a number.", example: "SQRT([area])", exampleResult: "SQRT(16) is 4" },
  { name: "POWER", category: "math", args: [a("base", "number"), a("exponent", "number")], summary: "Raise a number to a power.", example: "POWER([side], 2)", exampleResult: "POWER(3, 2) is 9", aliases: ["POW", "EXPONENT"] },
  { name: "EXP", category: "math", args: [a("number", "number")], summary: "e raised to a power.", example: "EXP([rate])", exampleResult: "EXP(0) is 1" },
  { name: "LN", category: "math", args: [a("number", "number")], summary: "The natural logarithm. Empty for zero or negative numbers.", example: "LN([income])", exampleResult: "LN(1) is 0", aliases: ["LOG"] },
  { name: "SIGN", category: "math", args: [a("number", "number")], summary: "-1 for a negative number, 0 for zero, 1 for a positive number.", example: "SIGN([profit])", exampleResult: "SIGN(-8) is -1" },
  { name: "MIN", category: "math", args: [a("a", "number"), a("b", "number", { repeat: true })], summary: "The smallest of several values in the same row. With one column, the smallest value in that whole column.", example: "MIN([price], [cap])", exampleResult: "MIN(4, 9) is 4", aliases: ["SMALLEST", "LEAST"] },
  { name: "MAX", category: "math", args: [a("a", "number"), a("b", "number", { repeat: true })], summary: "The largest of several values in the same row. With one column, the largest value in that whole column.", example: "MAX([score], 0)", exampleResult: "MAX(4, 9) is 9", aliases: ["LARGEST", "GREATEST"] },

  // Text
  { name: "LEN", category: "text", args: [a("text", "text")], summary: "How many characters a piece of text has.", example: "LEN([name])", exampleResult: "LEN(\"hello\") is 5", aliases: ["LENGTH"] },
  { name: "UPPER", category: "text", args: [a("text", "text")], summary: "Make text capital letters.", example: "UPPER([country])", exampleResult: "UPPER(\"pk\") is PK" },
  { name: "LOWER", category: "text", args: [a("text", "text")], summary: "Make text small letters.", example: "LOWER([email])", exampleResult: "LOWER(\"AB\") is ab" },
  { name: "TRIM", category: "text", args: [a("text", "text")], summary: "Remove spaces from the start and end of text.", example: "TRIM([city])", exampleResult: "TRIM(\"  Lahore \") is Lahore" },
  { name: "LEFT", category: "text", args: [a("text", "text"), a("count", "number")], summary: "The first characters of text.", example: "LEFT([code], 3)", exampleResult: "LEFT(\"PAK-12\", 3) is PAK" },
  { name: "RIGHT", category: "text", args: [a("text", "text"), a("count", "number")], summary: "The last characters of text.", example: "RIGHT([code], 2)", exampleResult: "RIGHT(\"PAK-12\", 2) is 12" },
  { name: "SUBSTRING", category: "text", args: [a("text", "text"), a("start", "number", { hint: "The first character is 1." }), a("length", "number", { optional: true })], summary: "Part of a text, from a position, for a number of characters.", example: "SUBSTRING([code], 5, 2)", exampleResult: "SUBSTRING(\"PAK-12\", 5, 2) is 12", aliases: ["MID", "SUBSTR"] },
  { name: "REPLACE", category: "text", args: [a("text", "text"), a("find", "text"), a("replacement", "text")], summary: "Replace every occurrence of some text with other text.", example: "REPLACE([phone], \"-\", \"\")", exampleResult: "REPLACE(\"1-2-3\", \"-\", \"\") is 123", aliases: ["SUBSTITUTE"] },
  { name: "CONCAT", category: "text", args: [a("a", "any"), a("b", "any", { repeat: true })], summary: "Join values into one piece of text. You can also join with +.", example: "CONCAT([first], \" \", [last])", exampleResult: "CONCAT(\"Ada\", \" \", \"Lovelace\") is Ada Lovelace", aliases: ["JOIN", "CONCATENATE"] },
  { name: "CONTAINS", category: "text", args: [a("text", "text"), a("search", "text")], summary: "True when the text includes the search text. Ignores capitals.", example: "CONTAINS([notes], \"urgent\")", exampleResult: "CONTAINS(\"Urgent fix\", \"urgent\") is true", aliases: ["INCLUDES", "FIND"] },
  { name: "STARTSWITH", category: "text", args: [a("text", "text"), a("prefix", "text")], summary: "True when the text begins with the given text.", example: "STARTSWITH([sku], \"AB\")", exampleResult: "STARTSWITH(\"AB12\", \"AB\") is true" },
  { name: "ENDSWITH", category: "text", args: [a("text", "text"), a("suffix", "text")], summary: "True when the text ends with the given text.", example: "ENDSWITH([file], \".csv\")", exampleResult: "ENDSWITH(\"a.csv\", \".csv\") is true" },

  // Logic
  { name: "IIF", category: "logic", args: [a("condition", "condition"), a("if true", "any"), a("if false", "any")], summary: "One value when a condition is true, another when it is not. The short form of IF ... THEN ... ELSE ... END.", example: "IIF([score] >= 50, \"Pass\", \"Fail\")", exampleResult: "IIF(70 >= 50, \"Pass\", \"Fail\") is Pass", aliases: ["IF", "SWITCH", "CASE"] },
  { name: "ISNULL", category: "logic", args: [a("value", "any")], summary: "True when a cell is empty.", example: "ISNULL([email])", exampleResult: "ISNULL(\"\") is true", aliases: ["ISBLANK", "ISEMPTY"] },
  { name: "IFNULL", category: "logic", args: [a("value", "any"), a("fallback", "any")], summary: "The value, or a fallback when the cell is empty.", example: "IFNULL([discount], 0)", exampleResult: "IFNULL(\"\", 0) is 0", aliases: ["NVL", "FILLNA", "DEFAULT"] },
  { name: "COALESCE", category: "logic", args: [a("a", "any"), a("b", "any", { repeat: true })], summary: "The first value that is not empty.", example: "COALESCE([mobile], [home], \"none\")", exampleResult: "COALESCE(\"\", \"x\", \"y\") is x" },

  // Whole column
  { name: "SUM", category: "column", args: [a("column", "column")], summary: "The total of a column, the same on every row. Handy for a share of the total: [sales] / SUM([sales]).", example: "[sales] / SUM([sales])", exampleResult: "SUM of 2, 3, 5 is 10", aliases: ["TOTAL"] },
  { name: "AVG", category: "column", args: [a("column", "column")], summary: "The average of a column, the same on every row.", example: "[price] - AVG([price])", exampleResult: "AVG of 2, 3, 7 is 4", aliases: ["AVERAGE", "MEAN"] },
  { name: "COUNT", category: "column", args: [a("column", "column")], summary: "How many rows of a column are not empty.", example: "COUNT([email])", exampleResult: "COUNT of 4 cells, 1 empty, is 3" },
  { name: "MEDIAN", category: "column", args: [a("column", "column")], summary: "The middle value of a column, the same on every row.", example: "[income] - MEDIAN([income])", exampleResult: "MEDIAN of 1, 9, 4 is 4" },
  { name: "STDEV", category: "column", args: [a("column", "column")], summary: "The standard deviation of a column, the same on every row.", example: "([score] - AVG([score])) / STDEV([score])", exampleResult: "A z-score for each row", aliases: ["STD", "STDDEV"] },
];

/** MIN and MAX are both a per-row function and a whole-column one. The Formulas window lists them
 *  once, under Math, and the text says both. These names also work as whole-column functions. */
export const WHOLE_COLUMN_NAMES = new Set(["SUM", "AVG", "AVERAGE", "COUNT", "MEDIAN", "STDEV", "MIN", "MAX"]);

/** Names the engine accepts that are not listed separately (aliases the parser maps). */
const ENGINE_ALIASES: Record<string, string> = { AVERAGE: "AVG", CEILING: "CEIL" };

const byName = new Map(FORMULA_FUNCTIONS.map((f) => [f.name, f]));

export function getFormulaFunction(name: string): FormulaFunction | undefined {
  const upper = name.toUpperCase();
  return byName.get(ENGINE_ALIASES[upper] ?? upper);
}

/** `ROUND(number, [decimals])`. */
export function signatureOf(fn: FormulaFunction): string {
  const parts = fn.args.map((arg) => {
    const label = arg.repeat ? `${arg.name}, ...` : arg.name;
    return arg.optional ? `[${label}]` : label;
  });
  return `${fn.name}(${parts.join(", ")})`;
}

/** The fewest and most arguments a call may have. Infinity when the last argument repeats. */
export function arityOf(fn: FormulaFunction): { min: number; max: number } {
  const required = fn.args.filter((arg) => !arg.optional && !arg.repeat).length;
  const min = fn.args.some((arg) => arg.repeat) ? required + 1 : required;
  return { min, max: fn.args.some((arg) => arg.repeat) ? Infinity : fn.args.length };
}

function matchScore(fn: FormulaFunction, query: string): number {
  const name = fn.name.toLowerCase();
  if (name === query) return 100;
  if (name.startsWith(query)) return 80;
  if (fn.aliases?.some((alias) => alias.toLowerCase() === query)) return 75;
  if (fn.aliases?.some((alias) => alias.toLowerCase().startsWith(query))) return 60;
  if (name.includes(query)) return 50;
  if (fn.summary.toLowerCase().includes(query)) return 20;
  return 0;
}

/** Functions matching a search, best match first. Every word must match somewhere in the name,
 *  an alias or the description, so "total column" finds SUM. All functions for an empty search. */
export function searchFormulaFunctions(query: string, category?: FormulaCategory | "all"): FormulaFunction[] {
  const pool = FORMULA_FUNCTIONS.filter((fn) => !category || category === "all" || fn.category === category);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return pool;
  return pool
    .map((fn) => {
      const scores = words.map((word) => matchScore(fn, word));
      return { fn, score: scores.every((s) => s > 0) ? scores.reduce((sum, s) => sum + s, 0) : 0 };
    })
    .filter((entry) => entry.score > 0)
    .sort((x, y) => y.score - x.score || x.fn.name.localeCompare(y.fn.name))
    .map((entry) => entry.fn);
}

/** Writes `NAME(arg, arg)` from the arguments a person filled in. Empty trailing optional
 *  arguments are dropped, so ROUND with no decimals is ROUND(x) rather than ROUND(x, ). */
export function buildCall(fn: FormulaFunction, values: string[]): string {
  const filled = [...values];
  while (filled.length > 0 && filled[filled.length - 1].trim() === "") filled.pop();
  const kept = Math.max(filled.length, fn.args.filter((arg) => !arg.optional && !arg.repeat).length);
  const args = Array.from({ length: kept }, (_, i) => (values[i] ?? "").trim());
  return `${fn.name}(${args.join(", ")})`;
}
