// lib/formula/engine.ts
// A small Tableau-style calculated-field expression language: arithmetic,
// comparisons, boolean logic, IF/THEN/ELSEIF/ELSE/END, a library of
// scalar functions (see lib/formula/catalog.ts for the documented list), and
// whole-column aggregates (SUM, AVG, ...) when the caller supplies the column. Fields are referenced as [Field Name] (or a bare
// identifier when the name has no spaces/keywords). Evaluated per-row
// against the raw dataset record — no external parser dependency.
import { binLabelFor, type BinLabelStyle } from "./binning";
import { isBlank, numbersIn, toBoolean, toNumber, toPlainNumber } from "./values";
import { DATE_FUNCTIONS, EXTRA_DATE_FUNCTIONS, TEXT_FUNCTIONS, toMs } from "./textDate";
import { COLUMN_ALIASES, COLUMN_FUNCTIONS, criterionMatcher, type ColumnArg } from "./library/columns";
import { DISTRIBUTION_ALIASES, DISTRIBUTION_FUNCTIONS } from "./library/distributions";
import { FINANCIAL_FUNCTIONS } from "./library/financial";
import { MATH_FUNCTIONS } from "./library/math";
import { TEXT_EXTRA_FUNCTIONS } from "./library/text";
import { correlationMatrix } from "./correlation";
import { roundDigits } from "./rounding";
import { parseBooleanLike } from "@/lib/ml/preprocessing/booleanWords";
/** The part of a calculated field the engine reads (the dashboard's CalculatedField satisfies it). */
export interface CalculatedField {
  id: string;
  name: string;
  expression: string;
  resultType: "measure" | "dimension";
  datasetId: string;
}

type TokenType = "num" | "str" | "field" | "ident" | "op" | "lparen" | "rparen" | "comma" | "dot" | "eof";
interface Token {
  type: TokenType;
  value: string;
}

const KEYWORDS = new Set(["if", "then", "elseif", "else", "end", "and", "or", "not", "true", "false"]);

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    // comments: // to the end of the line, and /* … */ (a comment never starts inside a string or a [column name], which are read whole below)
    if (c === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end === -1) throw new Error("Unterminated comment, missing */");
      i = end + 2;
      continue;
    }
    if (c === "[") {
      const end = src.indexOf("]", i);
      if (end === -1) throw new Error("Unterminated field reference, missing ]");
      tokens.push({ type: "field", value: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      let s = "";
      // A quote is written twice inside a string, as in Excel ("say ""hi"""), or after a backslash. A backslash before anything else stays, so a regular expression can be
      // written as it is in Excel and elsewhere: "\\d+" and "\\\\d+" both mean the pattern \d+.
      while (j < n) {
        if (src[j] === "\\" && j + 1 < n && (src[j + 1] === "\\" || src[j + 1] === '"' || src[j + 1] === "'")) {
          s += src[j + 1];
          j += 2;
          continue;
        }
        if (src[j] === quote) {
          if (src[j + 1] === quote) {
            s += quote;
            j += 2;
            continue;
          }
          break;
        }
        s += src[j];
        j++;
      }
      if (j >= n) throw new Error("Unterminated string literal");
      tokens.push({ type: "str", value: s });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      let j = i;
      while (j < n && /[0-9.]/.test(src[j])) j++;
      tokens.push({ type: "num", value: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      // A function whose name has dots in it (STDEV.S, T.DIST.2T) is one name; a dot before a column (orders.amount) is not.
      const dotted = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+(?=\s*\()/.exec(src.slice(i));
      if (dotted && isKnownFunction(dotted[0])) {
        tokens.push({ type: "ident", value: dotted[0] });
        i += dotted[0].length;
        continue;
      }
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      tokens.push({ type: "ident", value: src.slice(i, j) });
      i = j;
      continue;
    }
    if (c === "(") {
      tokens.push({ type: "lparen", value: c });
      i++;
      continue;
    }
    if (c === ")") {
      tokens.push({ type: "rparen", value: c });
      i++;
      continue;
    }
    if (c === ",") {
      tokens.push({ type: "comma", value: c });
      i++;
      continue;
    }
    // A dot before a name qualifies a column with its table: orders.amount (the way the data model writes it).
    if (c === "." && /[A-Za-z_]/.test(src[i + 1] ?? "")) {
      tokens.push({ type: "dot", value: c });
      i++;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<>", ">=", "<=", "&&", "||"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%=<>!&".includes(c)) {
      tokens.push({ type: "op", value: c });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${c}" at position ${i}`);
  }
  tokens.push({ type: "eof", value: "" });
  return tokens;
}

export type ExprNode =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "field"; name: string }
  | { t: "unary"; op: "-" | "not"; a: ExprNode }
  | { t: "bin"; op: string; a: ExprNode; b: ExprNode }
  | { t: "if"; branches: { cond: ExprNode; then: ExprNode }[]; else: ExprNode | null }
  | { t: "call"; name: string; args: ExprNode[]; /** Which RAND() or RANDBETWEEN() of the formula this is, so two of them give different numbers. */ slot?: number }
  /** A summary or a row function worked out per group: AVG([price]) OVER ([region]). */
  | { t: "over"; call: Extract<ExprNode, { t: "call" }>; by: string[] };

/** Replaces the names a LET gave with what they stand for, so `LET(x, [a] + 1, x * x)` is read as `([a] + 1) * ([a] + 1)`. The values are expressions, not worked-out numbers, so a name can
 *  stand for a column's worth of values and be summarised: LET(s, [sales], c, [cost], SUM(s - c)). A later name may use an earlier one. */
function substitute(node: ExprNode, bound: ReadonlyMap<string, ExprNode>): ExprNode {
  switch (node.t) {
    case "field":
      return bound.get(node.name) ?? node;
    case "unary":
      return { ...node, a: substitute(node.a, bound) };
    case "bin":
      return { ...node, a: substitute(node.a, bound), b: substitute(node.b, bound) };
    case "if":
      return { t: "if", branches: node.branches.map((b) => ({ cond: substitute(b.cond, bound), then: substitute(b.then, bound) })), else: node.else ? substitute(node.else, bound) : null };
    case "call":
      return { ...node, args: node.args.map((arg) => substitute(arg, bound)) };
    case "over":
      return { ...node, call: substitute(node.call, bound) as Extract<ExprNode, { t: "call" }> };
    default:
      return node;
  }
}

function expandLet(args: ExprNode[]): ExprNode {
  if (args.length < 3 || args.length % 2 === 0) throw new Error("LET takes names and values in pairs and then a formula. It is written LET(name, value, ..., formula). For example: LET(s, [sales], c, [cost], SUM(s - c)).");
  const bound = new Map<string, ExprNode>();
  for (let i = 0; i + 1 < args.length; i += 2) {
    const name = args[i];
    if (name.t !== "field") throw new Error("LET names its values with plain names, like LET(total, SUM([sales]), total / 2)");
    bound.set(name.name, substitute(args[i + 1], bound));
  }
  return substitute(args[args.length - 1], bound);
}

class Parser {
  private randomSlots = 0;
  private pos = 0;
  constructor(private tokens: Token[]) {}
  private peek() {
    return this.tokens[this.pos];
  }
  private next() {
    return this.tokens[this.pos++];
  }
  private isKeyword(kw: string) {
    const t = this.peek();
    return t.type === "ident" && t.value.toLowerCase() === kw;
  }
  /** IF(condition, a, b) written like a function, as in Excel, rather than IF ... THEN ... END: an IF followed by a bracket holding a comma. */
  private isIfCall(): boolean {
    if (!this.isKeyword("if") || this.tokens[this.pos + 1]?.type !== "lparen") return false;
    let depth = 0;
    for (let i = this.pos + 1; i < this.tokens.length; i++) {
      const type = this.tokens[i].type;
      if (type === "lparen") depth++;
      else if (type === "rparen") {
        depth--;
        if (depth === 0) return false;
      } else if (type === "comma" && depth === 1) return true;
    }
    return false;
  }
  private expectKeyword(kw: string) {
    if (!this.isKeyword(kw)) throw new Error(`Expected "${kw.toUpperCase()}"`);
    this.next();
  }

  parse(): ExprNode {
    const node = this.parseExpr();
    if (this.peek().type !== "eof") throw new Error(`Unexpected token "${this.peek().value}"`);
    return node;
  }

  private parseExpr(): ExprNode {
    if (this.isKeyword("if") && !this.isIfCall()) return this.parseIf();
    return this.parseOr();
  }

  private parseIf(): ExprNode {
    this.expectKeyword("if");
    const branches: { cond: ExprNode; then: ExprNode }[] = [];
    const cond = this.parseOr();
    this.expectKeyword("then");
    const then = this.parseExpr();
    branches.push({ cond, then });
    while (this.isKeyword("elseif")) {
      this.next();
      const c2 = this.parseOr();
      this.expectKeyword("then");
      const t2 = this.parseExpr();
      branches.push({ cond: c2, then: t2 });
    }
    let elseNode: ExprNode | null = null;
    if (this.isKeyword("else")) {
      this.next();
      elseNode = this.parseExpr();
    }
    this.expectKeyword("end");
    return { t: "if", branches, else: elseNode };
  }

  private parseOr(): ExprNode {
    let node = this.parseAnd();
    while (this.isKeyword("or") || (this.peek().type === "op" && this.peek().value === "||")) {
      this.next();
      node = { t: "bin", op: "or", a: node, b: this.parseAnd() };
    }
    return node;
  }

  private parseAnd(): ExprNode {
    let node = this.parseNot();
    while (this.isKeyword("and") || (this.peek().type === "op" && this.peek().value === "&&")) {
      this.next();
      node = { t: "bin", op: "and", a: node, b: this.parseNot() };
    }
    return node;
  }

  private parseNot(): ExprNode {
    if (this.isKeyword("not") || (this.peek().type === "op" && this.peek().value === "!")) {
      this.next();
      return { t: "unary", op: "not", a: this.parseNot() };
    }
    return this.parseComparison();
  }

  private parseComparison(): ExprNode {
    let node = this.parseConcat();
    const t = this.peek();
    if (t.type === "op" && ["=", "==", "!=", "<>", ">", ">=", "<", "<="].includes(t.value)) {
      this.next();
      const op = t.value === "=" ? "==" : t.value === "<>" ? "!=" : t.value;
      node = { t: "bin", op, a: node, b: this.parseConcat() };
    }
    return node;
  }

  /** `a & b`: the text of a followed by the text of b, binding looser than + and - and tighter than a comparison, as in Excel. */
  private parseConcat(): ExprNode {
    let node = this.parseAdditive();
    while (this.peek().type === "op" && this.peek().value === "&") {
      this.next();
      node = { t: "bin", op: "&", a: node, b: this.parseAdditive() };
    }
    return node;
  }

  private parseAdditive(): ExprNode {
    let node = this.parseMultiplicative();
    while (this.peek().type === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.next().value;
      node = { t: "bin", op, a: node, b: this.parseMultiplicative() };
    }
    return node;
  }

  private parseMultiplicative(): ExprNode {
    let node = this.parseUnary();
    while (this.peek().type === "op" && ["*", "/", "%"].includes(this.peek().value)) {
      const op = this.next().value;
      node = { t: "bin", op, a: node, b: this.parseUnary() };
    }
    return node;
  }

  private parseUnary(): ExprNode {
    if (this.peek().type === "op" && this.peek().value === "-") {
      this.next();
      return { t: "unary", op: "-", a: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  /** `call OVER ([column], ...)`: the call worked out for each group of rows that share those columns. */
  private parseOver(call: Extract<ExprNode, { t: "call" }>): ExprNode {
    const next = this.peek();
    if (next.type !== "ident" || next.value.toLowerCase() !== "over") return call;
    if (this.tokens[this.pos + 1]?.type !== "lparen") throw new Error("OVER takes its columns in brackets, like AVG([price]) OVER ([region])");
    this.next();
    this.next();
    const by: string[] = [];
    while (this.peek().type !== "rparen") {
      const part = this.next();
      if (part.type === "eof") throw new Error('Expected ")" to close OVER');
      if (part.type === "field" || part.type === "ident") by.push(part.value);
      else if (part.type !== "comma") throw new Error("OVER takes columns, like AVG([price]) OVER ([region])");
    }
    this.next();
    if (by.length === 0) throw new Error("OVER needs at least one column, like AVG([price]) OVER ([region])");
    return { t: "over", call, by };
  }

  private parsePrimary(): ExprNode {
    const t = this.peek();
    if (t.type === "num") {
      this.next();
      return { t: "num", v: Number(t.value) };
    }
    if (t.type === "str") {
      this.next();
      return { t: "str", v: t.value };
    }
    if (t.type === "field") {
      this.next();
      return { t: "field", name: t.value };
    }
    if (t.type === "lparen") {
      this.next();
      const node = this.parseExpr();
      if (this.peek().type !== "rparen") throw new Error('Expected ")"');
      this.next();
      return node;
    }
    if (t.type === "ident") {
      const lower = t.value.toLowerCase();
      // TRUE and FALSE, or TRUE() and FALSE() as Excel also writes them
      if (lower === "true" || lower === "false") {
        this.next();
        if (this.peek().type === "lparen" && this.tokens[this.pos + 1]?.type === "rparen") {
          this.next();
          this.next();
        }
        return { t: "bool", v: lower === "true" };
      }
      const calledLikeFunction = this.tokens[this.pos + 1]?.type === "lparen" && (lower === "and" || lower === "or" || this.isIfCall());
      if (KEYWORDS.has(lower) && !calledLikeFunction) throw new Error(`Unexpected keyword "${t.value}"`);
      this.next();
      if (this.peek().type === "lparen") {
        this.next();
        const args: ExprNode[] = [];
        if (this.peek().type !== "rparen") {
          args.push(this.parseExpr());
          while (this.peek().type === "comma") {
            this.next();
            args.push(this.parseExpr());
          }
        }
        if (this.peek().type !== "rparen") throw new Error('Expected ")"');
        this.next();
        const name = canonicalFunctionName(t.value);
        if (name === "LET") return expandLet(args);
        const call: Extract<ExprNode, { t: "call" }> = { t: "call", name, args, ...(RANDOM_FUNCTIONS.has(name) ? { slot: this.randomSlots++ } : {}) };
        return this.parseOver(call);
      }
      // Table[Column] and table.column are a column, written with its table's name as the data model writes it. The table name is not checked.
      if (this.peek().type === "field") return { t: "field", name: this.next().value };
      if (this.peek().type === "dot" && this.tokens[this.pos + 1]?.type === "ident") {
        this.next();
        return { t: "field", name: this.next().value };
      }
      // Bare identifier used as an unbracketed field reference (convenience).
      return { t: "field", name: t.value };
    }
    throw new Error(`Unexpected token "${t.value || "end of expression"}"`);
  }
}

export function parseExpression(src: string): ExprNode {
  // A leading = is accepted, as people type it from habit in a spreadsheet: "=SUM([price])". (A leading == is not one.)
  // A formula not written yet is the empty one.
  return new Parser(tokenize(String(src ?? "").replace(/^\s*=(?!=)/, ""))).parse();
}

type Row = Record<string, unknown>;

const toText = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
/** The characters of some text, an emoji counting as one. */
const characters = (text: string): string[] => Array.from(text);

/** Other names accepted for a function, so people can type the one they know from Excel, Power BI or SQL. */
const ALIASES: Record<string, string> = {
  AVERAGE: "AVG",
  MEAN: "AVG",
  TOTAL: "SUM",
  STD: "STDEV",
  STDDEV: "STDEV",
  COUNTD: "DISTINCTCOUNT",
  NUNIQUE: "DISTINCTCOUNT",
  COUNTA: "COUNT",
  CEILING: "CEIL",
  MID: "SUBSTRING",
  SUBSTR: "SUBSTRING",
  LENGTH: "LEN",
  CONCATENATE: "CONCAT",
  POW: "POWER",
  CORR: "CORREL",
  ROW: "ROWNUMBER",
  ROW_NUMBER: "ROWNUMBER",
  CUMSUM: "RUNNINGTOTAL",
  RUNNING_TOTAL: "RUNNINGTOTAL",
  LAG: "PREVIOUS",
  LEAD: "NEXT",
  MOVAVG: "MOVINGAVERAGE",
  PERCENT_RANK: "PERCENTRANK",
  SHARE: "PERCENTOFTOTAL",
  RANDOM: "RAND",
  ISBLANK: "ISNULL",
  ISEMPTY: "ISNULL",
  NVL: "IFNULL",
  UPPERCASE: "UPPER",
  LOWERCASE: "LOWER",
};

Object.assign(ALIASES, COLUMN_ALIASES, DISTRIBUTION_ALIASES, { CEILING: "CEIL" });

/** The name a function is run under: upper case, with an alias replaced by the name it stands for. */
export function canonicalFunctionName(name: string): string {
  const upper = name.toUpperCase();
  return ALIASES[upper] ?? upper;
}

// ---- reading cells -------------------------------------------------------------------------------------------------------------------------
// An empty cell is empty, not 0: arithmetic on one gives an empty result, a comparison with one is false, and an average leaves it out. Text that
// is not a number is treated the same way in arithmetic (decision D4 in transform_and_dashboard_plan.md).

/** What a formula did that it did differently before decision D4 (an empty cell is empty, not 0; text in a sum is empty; a division by zero is empty; empty cells are left out
 *  of an average), counted while `probeD4` runs. Used to tell a dashboard that its numbers may have moved. */
export interface D4Hits {
  divisionsByZero: number;
  textInArithmetic: number;
  blanksInArithmetic: number;
  blanksSkipped: number;
}

let d4Probe: D4Hits | null = null;

/** Run something that evaluates formulas and count the cases D4 changed. Nests safely. */
export function probeD4<T>(run: () => T): { value: T; hits: D4Hits } {
  const previous = d4Probe;
  const hits: D4Hits = { divisionsByZero: 0, textInArithmetic: 0, blanksInArithmetic: 0, blanksSkipped: 0 };
  d4Probe = hits;
  try {
    return { value: run(), hits };
  } finally {
    d4Probe = previous;
  }
}

function arithmetic(a: unknown, b: unknown, f: (x: number, y: number) => number | null): number | null {
  const x = toNumber(a);
  const y = toNumber(b);
  if (x === null || y === null) {
    // Once per sum, whichever operand it was: text takes the blame over an empty cell beside it.
    if (d4Probe) {
      const text = (x === null && !isBlank(a)) || (y === null && !isBlank(b));
      if (text) d4Probe.textInArithmetic++;
      else d4Probe.blanksInArithmetic++;
    }
    return null;
  }
  // A result too large to hold (1e300 * 1e300) is not a number either, and is empty, as it is when the database works it out.
  const result = f(x, y);
  return result === null || !Number.isFinite(result) ? null : result;
}

/** -1, 0 or 1; null when either side is empty, since an empty cell is neither greater nor smaller. Numbers compare as numbers, anything else as text. */
function compare(a: unknown, b: unknown): number | null {
  if (isBlank(a) || isBlank(b)) return null;
  const x = toPlainNumber(a);
  const y = toPlainNumber(b);
  if (x !== null && y !== null) return x < y ? -1 : x > y ? 1 : 0;
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Equality: numbers by value, true/false against Yes/No and 1/0 words, anything else as exact text. Two empty cells are equal. */
function equals(a: unknown, b: unknown): boolean {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  if (typeof a === "boolean" || typeof b === "boolean") {
    const x = parseBooleanLike(a);
    const y = parseBooleanLike(b);
    if (x !== null && y !== null) return x === y;
  }
  const x = toPlainNumber(a);
  const y = toPlainNumber(b);
  if (x !== null && y !== null) return x === y;
  return String(a) === String(b);
}

const roundHalfAway = (x: number, digits: number): number => roundDigits(x, digits, "nearest");
const roundAway = (x: number, digits: number): number => roundDigits(x, digits, "away");
const roundToward = (x: number, digits: number): number => roundDigits(x, digits, "toward");

/** A function of one number that gives an empty cell when its input is empty or not a number. */
const one =
  (f: (x: number) => number | null) =>
  (a: unknown[]): unknown => {
    const x = toNumber(a[0]);
    return x === null ? null : f(x);
  };
const two =
  (f: (x: number, y: number) => number | null) =>
  (a: unknown[]): unknown =>
    arithmetic(a[0], a[1], f);
const finite = (n: number): number | null => (Number.isFinite(n) ? n : null);

const FUNCTIONS: Record<string, (args: unknown[]) => unknown> = {
  // Math
  ABS: one((x) => Math.abs(x)),
  ROUND: (a) => {
    const x = toNumber(a[0]);
    return x === null ? null : roundHalfAway(x, a[1] === undefined ? 0 : Math.trunc(toNumber(a[1]) ?? 0));
  },
  ROUNDUP: (a) => {
    const x = toNumber(a[0]);
    return x === null ? null : roundAway(x, a[1] === undefined ? 0 : Math.trunc(toNumber(a[1]) ?? 0));
  },
  ROUNDDOWN: (a) => {
    const x = toNumber(a[0]);
    return x === null ? null : roundToward(x, a[1] === undefined ? 0 : Math.trunc(toNumber(a[1]) ?? 0));
  },
  TRUNC: (a) => {
    const x = toNumber(a[0]);
    return x === null ? null : roundToward(x, a[1] === undefined ? 0 : Math.trunc(toNumber(a[1]) ?? 0));
  },
  MROUND: two((x, m) => (m === 0 ? 0 : Math.round(x / m) * m)),
  FLOOR: one((x) => Math.floor(x)),
  INT: one((x) => Math.floor(x)),
  CEIL: one((x) => Math.ceil(x)),
  SQRT: one((x) => (x < 0 ? null : Math.sqrt(x))),
  POWER: two((x, y) => finite(x ** y)),
  EXP: one((x) => finite(Math.exp(x))),
  LN: one((x) => (x > 0 ? Math.log(x) : null)),
  LOG10: one((x) => (x > 0 ? Math.log10(x) : null)),
  LOG2: one((x) => (x > 0 ? Math.log2(x) : null)),
  LOG: (a) => {
    const x = toNumber(a[0]);
    const base = a[1] === undefined ? 10 : toNumber(a[1]);
    if (x === null || base === null || x <= 0 || base <= 0 || base === 1) return null;
    return Math.log(x) / Math.log(base);
  },
  SIGN: one((x) => Math.sign(x)),
  PI: () => Math.PI,
  SIN: one((x) => Math.sin(x)),
  COS: one((x) => Math.cos(x)),
  TAN: one((x) => finite(Math.tan(x))),
  // The result takes the sign of the divisor, as in Excel.
  MOD: two((x, y) => (y === 0 ? null : ((x % y) + y) % y)),
  QUOTIENT: two((x, y) => (y === 0 ? null : Math.trunc(x / y))),
  ADD: two((x, y) => x + y),
  SUBTRACT: two((x, y) => x - y),
  MULTIPLY: two((x, y) => x * y),
  // An empty cell when the divisor is 0 or empty, or the third value when one is given.
  DIVIDE: (a) => {
    const x = toNumber(a[0]);
    const y = toNumber(a[1]);
    if (d4Probe && y === 0 && a.length <= 2) d4Probe.divisionsByZero++;
    if (x === null || y === null || y === 0) return a.length > 2 ? a[2] : null;
    return x / y;
  },
  // BIN(value, size, [start], [style], [last]): the name of the bin a value falls in, such as "6–11" for a size of 6. See lib/formula/binning.ts. With `last`, the value that
  // equals it belongs to the bin just below it, so bins made to hold a column up to its largest value (equal widths from the smallest to the largest) need no bin of their own for it.
  BIN: (a) => {
    const value = toNumber(a[0]);
    const size = toNumber(a[1]);
    const start = a[2] === undefined || isBlank(a[2]) ? 0 : toNumber(a[2]);
    const style = toText(a[3] ?? "auto").toLowerCase();
    const last = a[4] === undefined || isBlank(a[4]) ? null : toNumber(a[4]);
    if (value === null || size === null || start === null) return null;
    const placed = last !== null && value === last && size > 0 ? value - size / 2 : value;
    return binLabelFor(placed, size, start, (["auto", "range", "to", "start"].includes(style) ? style : "auto") as BinLabelStyle);
  },
  CLAMP: (a) => {
    const x = toNumber(a[0]);
    const lo = toNumber(a[1]);
    const hi = toNumber(a[2]);
    return x === null || lo === null || hi === null ? null : Math.min(Math.max(x, lo), hi);
  },
  // With several values: the smallest or largest of the ones that are numbers. With one column: handled as a whole-column function.
  MIN: (a) => {
    const values = a.map(toNumber).filter((x): x is number => x !== null);
    return values.length === 0 ? null : Math.min(...values);
  },
  MAX: (a) => {
    const values = a.map(toNumber).filter((x): x is number => x !== null);
    return values.length === 0 ? null : Math.max(...values);
  },

  // Text
  // Length and position count characters, not UTF-16 halves: an emoji is one character, as it is in DuckDB when the same formula runs as SQL.
  LEN: (a) => characters(toText(a[0])).length,
  UPPER: (a) => toText(a[0]).toUpperCase(),
  LOWER: (a) => toText(a[0]).toLowerCase(),
  // Like Excel's and DAX's TRIM: the spaces at both ends go, and a run of spaces inside becomes one.
  TRIM: (a) => toText(a[0]).trim().replace(/ {2,}/g, " "),
  LEFT: (a) => characters(toText(a[0]))
    .slice(0, Math.max(0, toNumber(a[1]) ?? 0))
    .join(""),
  RIGHT: (a) => {
    const n = Math.max(0, toNumber(a[1]) ?? 0);
    const text = characters(toText(a[0]));
    return n === 0 ? "" : text.slice(-n).join("");
  },
  // 1-based start, like Excel and Tableau.
  SUBSTRING: (a) => {
    const start = Math.max(1, toNumber(a[1]) ?? 1) - 1;
    const text = characters(toText(a[0]));
    return (a[2] === undefined ? text.slice(start) : text.slice(start, start + Math.max(0, toNumber(a[2]) ?? 0))).join("");
  },
  // Replacing nothing puts the new text between the characters.
  REPLACE: (a) => (toText(a[1]) === "" ? characters(toText(a[0])) : toText(a[0]).split(toText(a[1]))).join(toText(a[2])),
  CONCAT: (a) => a.map(toText).join(""),
  CONTAINS: (a) => toText(a[0]).toLowerCase().includes(toText(a[1]).toLowerCase()),
  STARTSWITH: (a) => toText(a[0]).toLowerCase().startsWith(toText(a[1]).toLowerCase()),
  ENDSWITH: (a) => toText(a[0]).toLowerCase().endsWith(toText(a[1]).toLowerCase()),

  ...TEXT_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...EXTRA_DATE_FUNCTIONS,
  ...TEXT_EXTRA_FUNCTIONS,
  ...MATH_FUNCTIONS,
  ...FINANCIAL_FUNCTIONS,
  ...DISTRIBUTION_FUNCTIONS,

  // Logic
  ISNULL: (a) => isBlank(a[0]),
  IFNULL: (a) => (isBlank(a[0]) ? a[1] : a[0]),
  COALESCE: (a) => a.find((v) => !isBlank(v)) ?? null,
  AND: (a) => a.every(toBoolean),
  OR: (a) => a.some(toBoolean),
  XOR: (a) => a.filter(toBoolean).length % 2 === 1,
  ISNUMBER: (a) => typeof a[0] !== "boolean" && toNumber(a[0]) !== null,
  ISTEXT: (a) => typeof a[0] === "string" && !isBlank(a[0]) && toNumber(a[0]) === null,
  IN: (a) => a.slice(1).some((v) => equals(a[0], v)),
  BETWEEN: (a) => {
    const low = compare(a[0], a[1]);
    const high = compare(a[0], a[2]);
    return low !== null && high !== null && low >= 0 && high <= 0;
  },
  BLANK: () => null,
};

// ---- functions of the rows around this one -------------------------------------------------------------------------------------------------
/** The record a copy was made from (a row a caller built from a record to add columns to), so a function that needs the row's place in the table can find it. */
const ROW_ORIGIN = new WeakMap<object, object>();
export function linkRowToOriginal(copy: object, original: object): void {
  ROW_ORIGIN.set(copy, original);
}

/** Functions that compare a row with the other rows of its table, in the order the rows are in. */
const ACROSS_ROWS = new Set(["ROWNUMBER", "RANK", "PERCENTRANK", "NTILE", "RUNNINGTOTAL", "PERCENTOFTOTAL", "MOVINGAVERAGE", "PREVIOUS", "NEXT", "ZSCORE"]);
/** Random numbers that are repeatable: the same row gives the same number every time, so a result can be checked and a preview matches what is saved. */
const RANDOM_FUNCTIONS = new Set(["RAND", "RANDBETWEEN"]);
/** Summaries that are not numbers or counts of a column. */
const OTHER_SUMMARIES = new Set(["FIRST", "LAST", "CORREL"]);
/** What can stand before OVER. */
export function canBeOver(name: string): boolean {
  const upper = canonicalFunctionName(name);
  return ACROSS_ROWS.has(upper) || OTHER_SUMMARIES.has(upper) || upper === "COUNTROWS" || upper in CONDITIONAL || AGGREGATE_NAMES.has(upper) || upper in COLUMN_FUNCTIONS || upper in ITERATORS;
}

const lowerBound = (sorted: readonly number[], v: number): number => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
const upperBound = (sorted: readonly number[], v: number): number => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const keyOf = (v: unknown): string => (isBlank(v) ? "\u0000" : String(v));

/** A number from 0 up to (not including) 1 for a row and a RAND() of the formula: a fixed hash, not a random generator. */
function randomUnit(position: number, slot: number): number {
  let t = (Math.imul(position + 1, 0x9e3779b1) ^ Math.imul(slot + 1, 0x85ebca6b) ^ 0x1b873593) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  t ^= t >>> 16;
  return (t >>> 0) / 4294967296;
}

function columnNumbers(ctx: AggregateContext, field: string): (number | null)[] {
  return ctx.memo(`numbers\u0000${field}`, () => ctx.rows.map((r) => toNumber(r[field])));
}

function sortedNumbers(ctx: AggregateContext, field: string): number[] {
  return ctx.memo(`sorted\u0000${field}`, () => columnNumbers(ctx, field).filter((x): x is number => x !== null).sort((a, b) => a - b));
}

export const ACROSS_ARITY: Record<string, [number, number]> = { ROWNUMBER: [0, 0], RANK: [1, 2], PERCENTRANK: [1, 1], NTILE: [2, 2], RUNNINGTOTAL: [1, 1], PERCENTOFTOTAL: [1, 1], MOVINGAVERAGE: [2, 2], PREVIOUS: [1, 2], NEXT: [1, 2], ZSCORE: [1, 1] };

function acrossRows(name: string, node: Extract<ExprNode, { t: "call" }>, row: Row, ctx?: AggregateContext): unknown {
  if (!ctx) throw new Error(`${name}() compares a row with the others of its table, which isn't available here`);
  const [min, max] = ACROSS_ARITY[name];
  if (node.args.length < min || node.args.length > max) throw new Error(name === "ROWNUMBER" ? "ROWNUMBER() takes nothing" : `${name} takes a column${max > 1 ? " and a number" : ""}, like ${name}([Column]${max > 1 ? ", 2" : ""})`);
  const position = ctx.positionOf(row);
  if (position < 0) return null;
  if (name === "ROWNUMBER") return position + 1;
  const column = node.args[0];
  if (column.t !== "field") throw new Error(`${name} takes a column, like ${name}([Column])`);
  const field = column.name;
  const numbers = columnNumbers(ctx, field);
  const own = numbers[position];
  const whole = (arg: ExprNode | undefined, fallback: number): number => {
    const n = arg === undefined ? fallback : toNumber(evalNode(arg, row, ctx));
    return n === null ? Number.NaN : Math.floor(n);
  };

  switch (name) {
    case "RANK": {
      if (own === null) return null;
      const sorted = sortedNumbers(ctx, field);
      const descending = node.args[1] === undefined ? true : toBoolean(evalNode(node.args[1], row, ctx));
      // Equal values share a rank and leave a gap: 1, 2, 2, 4.
      return descending ? sorted.length - upperBound(sorted, own) + 1 : lowerBound(sorted, own) + 1;
    }
    case "PERCENTRANK": {
      if (own === null) return null;
      const sorted = sortedNumbers(ctx, field);
      return sorted.length <= 1 ? 0 : lowerBound(sorted, own) / (sorted.length - 1);
    }
    case "NTILE": {
      const tiles = whole(node.args[1], 1);
      if (own === null || !(tiles >= 1)) return null;
      const order = ctx.memo(`ntile\u0000${field}`, () => {
        const indexed = numbers.map((n, i) => ({ n, i })).filter((x): x is { n: number; i: number } => x.n !== null).sort((a, b) => a.n - b.n || a.i - b.i);
        const place = new Map<number, number>();
        indexed.forEach((x, k) => place.set(x.i, k));
        return { place, total: indexed.length };
      });
      const k = order.place.get(position) ?? 0;
      // Like SQL's NTILE: the first (N mod t) groups are one row larger.
      const small = Math.floor(order.total / tiles);
      const extra = order.total % tiles;
      const big = small + 1;
      return k < extra * big ? Math.floor(k / big) + 1 : extra + Math.floor((k - extra * big) / Math.max(1, small)) + 1;
    }
    case "RUNNINGTOTAL": {
      // An empty cell stays empty and does not change the total.
      const totals = ctx.memo(`running\u0000${field}`, () => {
        let sum = 0;
        return numbers.map((n) => (n === null ? null : (sum += n)));
      });
      return totals[position];
    }
    case "PERCENTOFTOTAL": {
      if (own === null) return null;
      const total = ctx.memo(`total\u0000${field}`, () => numbers.reduce<number>((sum, n) => (n === null ? sum : sum + n), 0));
      return total === 0 ? null : own / total;
    }
    case "MOVINGAVERAGE": {
      const size = whole(node.args[1], 1);
      if (!(size >= 1)) return null;
      const prefix = ctx.memo(`prefix\u0000${field}`, () => {
        const sums = [0];
        const counts = [0];
        for (const n of numbers) {
          sums.push(sums[sums.length - 1] + (n ?? 0));
          counts.push(counts[counts.length - 1] + (n === null ? 0 : 1));
        }
        return { sums, counts };
      });
      const from = Math.max(0, position - size + 1);
      const count = prefix.counts[position + 1] - prefix.counts[from];
      return count === 0 ? null : (prefix.sums[position + 1] - prefix.sums[from]) / count;
    }
    case "PREVIOUS":
    case "NEXT": {
      const by = whole(node.args[1], 1);
      if (!(by >= 0)) return null;
      const target = name === "PREVIOUS" ? position - by : position + by;
      return target < 0 || target >= ctx.rows.length ? null : (ctx.rows[target][field] ?? null);
    }
    default: {
      // ZSCORE
      if (own === null) return null;
      const stats = ctx.memo(`zscore\u0000${field}`, () => {
        const values = numbers.filter((x): x is number => x !== null);
        return { mean: values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length, sd: Math.sqrt(variance(values, false)) };
      });
      return stats.sd === 0 ? null : (own - stats.mean) / stats.sd;
    }
  }
}

/** `AVG([price]) OVER ([region])`: the call, worked out on the rows that share this row's value of each column named. */
const overGroups = new WeakMap<AggregateContext, WeakMap<object, { rows: Map<string, Row[]>; contexts: Map<string, AggregateContext> }>>();
function evalOver(node: Extract<ExprNode, { t: "over" }>, row: Row, ctx?: AggregateContext): unknown {
  if (!ctx) throw new Error("OVER works over the rows of a table, which isn't available here");
  if (!canBeOver(node.call.name)) throw new Error(`OVER goes after a summary such as SUM([x]) or a row function such as RANK([x]), not ${node.call.name}`);
  let perContext = overGroups.get(ctx);
  if (!perContext) overGroups.set(ctx, (perContext = new WeakMap()));
  let groups = perContext.get(node);
  if (!groups) {
    const rows = new Map<string, Row[]>();
    for (const candidate of ctx.rows) {
      const key = node.by.map((field) => keyOf(candidate[field])).join("\u0001");
      const bucket = rows.get(key);
      if (bucket) bucket.push(candidate);
      else rows.set(key, [candidate]);
    }
    perContext.set(node, (groups = { rows, contexts: new Map() }));
  }
  const key = node.by.map((field) => keyOf(row[field])).join("\u0001");
  let derived = groups.contexts.get(key);
  if (!derived) {
    derived = aggregateContextFor(groups.rows.get(key) ?? [], ctx.measureMap, ctx.allRows);
    groups.contexts.set(key, derived);
  }
  return evalCall(node.call, row, derived);
}

/** The rows each CALCULATE in a formula works on, per context (see CALCULATE below). */
const derivedContexts = new WeakMap<AggregateContext, WeakMap<object, AggregateContext>>();

/** Functions whose arguments are not all worked out first: only the branch that is chosen runs. */
const LAZY: Record<string, (node: Extract<ExprNode, { t: "call" }>, row: Row, ctx?: AggregateContext) => unknown> = {
  IF: (node, row, ctx) => (toBoolean(evalNode(node.args[0], row, ctx)) ? evalNode(node.args[1], row, ctx) : node.args[2] ? evalNode(node.args[2], row, ctx) : null),
  IIF: (node, row, ctx) => LAZY.IF(node, row, ctx),
  // IFS(condition, value, condition, value, ...): the value after the first true condition.
  IFS: (node, row, ctx) => {
    for (let i = 0; i + 1 < node.args.length; i += 2) {
      if (toBoolean(evalNode(node.args[i], row, ctx))) return evalNode(node.args[i + 1], row, ctx);
    }
    return null;
  },
  // SWITCH(value, match, result, match, result, ..., [otherwise])
  SWITCH: (node, row, ctx) => {
    const value = evalNode(node.args[0], row, ctx);
    let i = 1;
    for (; i + 1 < node.args.length; i += 2) {
      if (equals(value, evalNode(node.args[i], row, ctx))) return evalNode(node.args[i + 1], row, ctx);
    }
    return i < node.args.length ? evalNode(node.args[i], row, ctx) : null;
  },
  // CALCULATE(measure, filter, ...): the measure worked out on other rows. Each filter is a condition (only the rows that meet it are used) or ALL(), which
  // goes back to every row of the table, before the filters and slicers of the chart: the way to a share of the total.
  CALCULATE: (node, row, ctx) => {
    if (!ctx) throw new Error("CALCULATE() works over the rows of a table, which isn't available here");
    if (node.args.length < 1) throw new Error("CALCULATE needs a measure, like CALCULATE(COUNT([id]), ALL())");
    // The rows a CALCULATE works on do not depend on the row being calculated, so they are chosen once per context and kept, with their own cache of
    // totals: a filter such as [x] > CALCULATE(AVG([x]), ALL()) is asked of every row and must not re-add the whole table each time.
    let perContext = derivedContexts.get(ctx);
    if (!perContext) derivedContexts.set(ctx, (perContext = new WeakMap()));
    // ALLEXCEPT keeps the filters on its columns. In a calculated column those are the row's own values (the context transition of a row in DAX), so the rows differ from row to row
    // and are kept per value; in a measure there is no row and the filters are the ones on the rows in view.
    const exceptColumns = node.args.slice(1).flatMap((f) => (f.t === "call" && canonicalFunctionName(f.name) === "ALLEXCEPT" ? f.args.map((arg) => (arg.t === "field" ? arg.name : "")) : []));
    const transition = exceptColumns.length > 0 && ctx.positionOf(row) >= 0;
    const rowKey = transition ? sameKeyRows(row, exceptColumns) : "";
    let variants = perContext.get(node) as unknown as Map<string, AggregateContext> | undefined;
    if (!variants) perContext.set(node, (variants = new Map()) as unknown as AggregateContext);
    let derived = variants.get(rowKey);
    if (!derived) {
      let rows = ctx.rows;
      for (const filter of node.args.slice(1)) {
        if (filter.t === "call" && canonicalFunctionName(filter.name) === "ALL") {
          if (filter.args.length > 0) throw new Error("ALL() takes no columns here. Write ALL() for every row of the table, before any filter.");
          rows = ctx.allRows ? ctx.allRows() : ctx.rows;
        } else if (filter.t === "call" && canonicalFunctionName(filter.name) === "ALLEXCEPT") {
          // Every row of the table, but only those that share a value with the rows now in view in each column named: the filters on those columns stay.
          const columns = filter.args.map((arg) => {
            if (arg.t !== "field") throw new Error("ALLEXCEPT takes columns, like ALLEXCEPT([Contract])");
            return arg.name;
          });
          const kept = columns.map((column) => (transition ? new Set([keyOf(row[column])]) : new Set(ctx.rows.map((r) => keyOf(r[column])))));
          rows = (ctx.allRows ? ctx.allRows() : ctx.rows).filter((candidate) => columns.every((column, i) => kept[i].has(keyOf(candidate[column]))));
        } else {
          const keep = rows;
          rows = keep.filter((candidate) => toBoolean(evalNode(filter, candidate, ctx)));
        }
      }
      derived = aggregateContextFor(rows, ctx.measureMap, ctx.allRows);
      variants.set(rowKey, derived);
    }
    return evalNode(node.args[0], row, derived);
  },
  ALL: () => {
    throw new Error("ALL() is a filter for CALCULATE, like CALCULATE(COUNT([id]), ALL())");
  },
  ALLEXCEPT: () => {
    throw new Error("ALLEXCEPT() is a filter for CALCULATE, like CALCULATE(COUNT([id]), ALLEXCEPT([region]))");
  },
  // ISERROR(value): true when the value could not be worked out (an empty result). The language has no error values, so an error is an empty result.
  ISERROR: (node, row, ctx) => {
    try {
      return isBlank(evalNode(node.args[0], row, ctx));
    } catch {
      return true;
    }
  },
  // IFERROR(value, fallback): the fallback when the value could not be worked out (an empty result).
  IFERROR: (node, row, ctx) => {
    let value: unknown;
    try {
      value = evalNode(node.args[0], row, ctx);
    } catch {
      value = null;
    }
    return isBlank(value) ? evalNode(node.args[1], row, ctx) : value;
  },
};

// ---- whole-column functions ---------------------------------------------------------------------------------------------------------------
/** Functions that summarise a whole column. They need every row, so they only work where the caller hands evalNode an AggregateContext.
 *  MIN and MAX are also here: with a single column argument they mean the column's smallest/largest value, with several arguments they
 *  stay the per-row versions. */
export type AggregateName =
  | "SUM"
  | "AVG"
  | "COUNT"
  | "COUNTBLANK"
  | "DISTINCTCOUNT"
  | "MEDIAN"
  | "MODE"
  | "STDEV"
  | "STDEVP"
  | "VAR"
  | "VARP"
  | "PRODUCT"
  | "PERCENTILE"
  | "MIN"
  | "MAX";
const AGGREGATE_NAMES = new Set<string>(["SUM", "AVG", "COUNT", "COUNTBLANK", "DISTINCTCOUNT", "MEDIAN", "MODE", "STDEV", "STDEVP", "VAR", "VARP", "PRODUCT", "PERCENTILE", "MIN", "MAX"]);

/** A whole-column function over the rows that meet a condition: COUNTIF(condition), SUMIF(column, condition), and so on. */
const CONDITIONAL: Record<string, { summary: AggregateName | "ROWS"; column: boolean }> = {
  COUNTIF: { summary: "ROWS", column: false },
  SUMIF: { summary: "SUM", column: true },
  AVERAGEIF: { summary: "AVG", column: true },
  MINIF: { summary: "MIN", column: true },
  MAXIF: { summary: "MAX", column: true },
  DISTINCTCOUNTIF: { summary: "DISTINCTCOUNT", column: true },
};

export interface AggregateContext {
  /** The rows every whole-column function works over: the whole table, or the rows of one bar of a chart. */
  rows: Row[];
  aggregate(fn: AggregateName, field: string, arg?: number): number | null;
  /** A saved measure, worked out on these same rows; undefined when `name` is not a measure. */
  measure?(name: string): unknown;
  /** Every row of the table before any filter or slicer, for ALL() inside CALCULATE (a share of the total). Read on demand: it can be large. */
  allRows?: () => Row[];
  /** The saved measures by name, so CALCULATE can work one out on a different set of rows. */
  measureMap?: ReadonlyMap<string, ExprNode>;
  /** Where a row is among `rows` (0 for the first), or -1 when it is not one of them. A row that is a copy of one (see linkRowToOriginal) is found too. */
  positionOf(row: Row): number;
  /** Work something out once for these rows and keep it, for the functions that look at a whole column for every row. */
  memo<T>(key: string, build: () => T): T;
}

/** Whether `name` is something a formula can call. */
export function isKnownFunction(name: string): boolean {
  const upper = canonicalFunctionName(name);
  // LET is worked out as the formula is read (its names are replaced by their values), so it has no function to run
  return upper === "LET" || upper in FUNCTIONS || upper in LAZY || upper === "COUNTROWS" || upper in CONDITIONAL || AGGREGATE_NAMES.has(upper) || ACROSS_ROWS.has(upper) || RANDOM_FUNCTIONS.has(upper) || OTHER_SUMMARIES.has(upper) || upper in COLUMN_FUNCTIONS || upper in ITERATORS;
}

/** Every function name the engine runs, for the test that keeps the catalogue in step with it. Aliases are not included. */
export function engineFunctionNames(): string[] {
  return [...new Set([...Object.keys(FUNCTIONS), ...Object.keys(LAZY), "COUNTROWS", ...Object.keys(CONDITIONAL), ...AGGREGATE_NAMES, ...ACROSS_ROWS, ...RANDOM_FUNCTIONS, ...OTHER_SUMMARIES, ...Object.keys(COLUMN_FUNCTIONS), ...Object.keys(ITERATORS)])];
}

function variance(values: number[], population: boolean): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const sumSquares = values.reduce((s, v) => s + (v - mean) ** 2, 0);
  if (population) return sumSquares / values.length;
  return values.length > 1 ? sumSquares / (values.length - 1) : 0;
}

function summarise(fn: AggregateName, rows: Row[], field: string, arg?: number): number | null {
  const cells = rows.map((row) => row[field]);
  // Averages, middles, smallest and largest, counts and spreads leave empty cells out now; before they counted them as 0.
  if (d4Probe && fn !== "SUM" && fn !== "PRODUCT" && fn !== "COUNTBLANK" && fn !== "DISTINCTCOUNT" && fn !== "MODE") d4Probe.blanksSkipped += cells.reduce<number>((n, cell) => (isBlank(cell) ? n + 1 : n), 0);
  if (fn === "COUNT") return cells.reduce<number>((n, cell) => (isBlank(cell) ? n : n + 1), 0);
  if (fn === "COUNTBLANK") return cells.reduce<number>((n, cell) => (isBlank(cell) ? n + 1 : n), 0);
  if (fn === "DISTINCTCOUNT") {
    const seen = new Set<string>();
    for (const cell of cells) if (!isBlank(cell)) seen.add(String(cell));
    return seen.size;
  }
  const values = numbersIn(cells);
  if (values.length === 0) return null;
  switch (fn) {
    case "SUM":
      return values.reduce((s, v) => s + v, 0);
    case "AVG":
      return values.reduce((s, v) => s + v, 0) / values.length;
    case "MIN":
      return values.reduce((m, v) => (v < m ? v : m), Infinity);
    case "MAX":
      return values.reduce((m, v) => (v > m ? v : m), -Infinity);
    case "PRODUCT":
      return values.reduce((p, v) => p * v, 1);
    case "MEDIAN":
    case "PERCENTILE": {
      const sorted = [...values].sort((a, b) => a - b);
      const k = fn === "MEDIAN" ? 0.5 : Math.min(1, Math.max(0, arg ?? 0.5));
      const position = k * (sorted.length - 1);
      const low = Math.floor(position);
      const high = Math.ceil(position);
      return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
    }
    case "MODE": {
      const counts = new Map<number, number>();
      for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
      let best = values[0];
      for (const [v, n] of counts) if (n > (counts.get(best) ?? 0) || (n === counts.get(best) && v < best)) best = v;
      return best;
    }
    case "VAR":
      return variance(values, false);
    case "VARP":
      return variance(values, true);
    case "STDEV":
      return Math.sqrt(variance(values, false));
    default:
      return Math.sqrt(variance(values, true));
  }
}

/** A summary of some cells that are not a column of the table (an expression worked out for every row). */
function summariseCells(fn: AggregateName, cells: readonly unknown[], arg?: number): unknown {
  const value = summarise(fn, cells.map((c) => ({ x: c })), "x", arg);
  if (value === null && (fn === "MIN" || fn === "MAX")) return extremeOfCells(cells, fn);
  return value;
}

/** Whole-column functions over `rows`, each worked out once per (function, column). `measures` are saved measures a formula may name, like
 *  [Total Customers]; each is worked out on these same rows. */
export function aggregateContextFor(rows: Row[], measures?: ReadonlyMap<string, ExprNode>, allRows?: () => Row[]): AggregateContext {
  const cache = new Map<string, number | null>();
  const measureValues = new Map<string, unknown>();
  const resolving: string[] = [];
  const kept = new Map<string, unknown>();
  let positions: Map<object, number> | null = null;
  const context: AggregateContext = {
    rows,
    allRows,
    measureMap: measures,
    positionOf(row) {
      if (!positions) {
        positions = new Map();
        rows.forEach((r, i) => positions!.set(r, i));
      }
      return positions.get(ROW_ORIGIN.get(row) ?? row) ?? -1;
    },
    memo<T>(key: string, build: () => T): T {
      if (kept.has(key)) return kept.get(key) as T;
      const value = build();
      kept.set(key, value);
      return value;
    },
    aggregate(fn, field, arg) {
      const key = `${fn}\u0000${field}\u0000${arg ?? ""}`;
      if (cache.has(key)) return cache.get(key) ?? null;
      const result = summarise(fn, rows, field, arg);
      cache.set(key, result);
      return result;
    },
  };
  if (measures && measures.size > 0) {
    context.measure = (name) => {
      const ast = measures.get(name);
      if (!ast) return undefined;
      if (measureValues.has(name)) return measureValues.get(name);
      const at = resolving.indexOf(name);
      if (at !== -1) {
        const through = resolving.slice(at + 1);
        throw new Error(`${name} refers to itself${through.length > 0 ? ` through ${through.join(", ")}` : ""}`);
      }
      resolving.push(name);
      try {
        const value = evalNode(ast, {}, context);
        measureValues.set(name, value);
        return value;
      } finally {
        resolving.pop();
      }
    };
  }
  return context;
}

/** DAX's iterators: SUMX(expression) worked out for every row and then summed. A table may come first, as in DAX (SUMX(Orders, [qty] * [price])); it is not needed here, since a formula
 *  already works on one table. */
const ITERATORS: Record<string, AggregateName | "CONCAT"> = {
  SUMX: "SUM",
  AVERAGEX: "AVG",
  MINX: "MIN",
  MAXX: "MAX",
  COUNTX: "COUNT",
  COUNTAX: "COUNT",
  PRODUCTX: "PRODUCT",
  MEDIANX: "MEDIAN",
  CONCATENATEX: "CONCAT",
};

const nodeIds = new WeakMap<object, number>();
let lastNodeId = 0;
const nodeId = (node: object): number => {
  let id = nodeIds.get(node);
  if (id === undefined) {
    id = ++lastNodeId;
    nodeIds.set(node, id);
  }
  return id;
};

/** Whether an expression reads any column (so it is a value for every row rather than one number). */
export function readsColumns(node: ExprNode): boolean {
  switch (node.t) {
    case "field":
      return true;
    case "unary":
      return readsColumns(node.a);
    case "bin":
      return readsColumns(node.a) || readsColumns(node.b);
    case "if":
      return node.branches.some((b) => readsColumns(b.cond) || readsColumns(b.then)) || (node.else ? readsColumns(node.else) : false);
    case "call":
      return node.args.some(readsColumns);
    case "over":
      return true;
    default:
      return false;
  }
}

/** The cells of a column over the rows of the context, read once. */
const columnCells = (ctx: AggregateContext, name: string): unknown[] => ctx.memo(`cells\u0000${name}`, () => ctx.rows.map((r) => r[name]));

/** An expression worked out for every row of the context (an empty cell where it cannot be), read once. */
function expressionCells(ctx: AggregateContext, node: ExprNode): unknown[] {
  return ctx.memo(`expression\u0000${nodeId(node)}`, () =>
    ctx.rows.map((r) => {
      try {
        return evalNode(node, r, ctx);
      } catch {
        return null;
      }
    }),
  );
}

/** The smallest or largest of cells that are not numbers: dates, or else text (Tableau and DAX take the MIN of a date column; text goes alphabetically). */
function extremeOfCells(cells: readonly unknown[], which: "MIN" | "MAX"): unknown {
  const filled = cells.filter((c) => !isBlank(c));
  if (filled.length === 0) return null;
  const dated = filled.map((c) => ({ c, t: toMs(c) }));
  const pick = <T,>(items: T[], key: (x: T) => number | string): T => items.reduce((best, x) => (which === "MIN" ? (key(x) < key(best) ? x : best) : key(x) > key(best) ? x : best));
  if (dated.every((d) => d.t !== null)) return pick(dated, (d) => d.t as number).c;
  return pick(filled, (c) => String(c).toLowerCase());
}

const sameKeyRows = (row: Row, columns: string[]): string => columns.map((c) => keyOf(row[c])).join("\u0001");

function evalCall(node: Extract<ExprNode, { t: "call" }>, row: Row, ctx?: AggregateContext): unknown {
  const name = node.name;
  const lazy = LAZY[name];
  if (lazy) return lazy(node, row, ctx);

  if (name === "COUNTROWS") {
    if (!ctx) throw new Error("COUNTROWS() counts the rows of the whole table, which isn't available here");
    return ctx.rows.length;
  }

  // Excel's own forms of functions that also have one of this tool's own: RANK(number, column, [order]), PERCENTRANK(column, x, [digits]) and STANDARDIZE([column]), which is ZSCORE.
  if (name === "RANK" && node.args[1]?.t === "field") return evalCall({ ...node, name: "RANK.EQ" }, row, ctx);
  if (name === "PERCENTRANK" && node.args.length >= 2) return evalCall({ ...node, name: "PERCENTRANK.INC" }, row, ctx);
  if (name === "STANDARDIZE" && node.args.length === 1) return evalCall({ ...node, name: "ZSCORE" }, row, ctx);

  if (ACROSS_ROWS.has(name)) return acrossRows(name, node, row, ctx);

  if (RANDOM_FUNCTIONS.has(name)) {
    const position = ctx ? Math.max(0, ctx.positionOf(row)) : 0;
    const unit = randomUnit(position, node.slot ?? 0);
    if (name === "RAND") return unit;
    const low = toNumber(evalNode(node.args[0] ?? { t: "num", v: 0 }, row, ctx));
    const high = toNumber(evalNode(node.args[1] ?? { t: "num", v: 0 }, row, ctx));
    if (low === null || high === null || node.args.length !== 2) return null;
    const from = Math.ceil(Math.min(low, high));
    const to = Math.floor(Math.max(low, high));
    return to < from ? null : from + Math.floor(unit * (to - from + 1));
  }

  if (name === "FIRST" || name === "LAST") {
    const column = node.args[0];
    if (node.args.length !== 1 || column.t !== "field") throw new Error(`${name}() takes one column, like ${name}([Column])`);
    if (!ctx) throw new Error(`${name}() reads a whole column, which isn't available here`);
    const cells = ctx.rows;
    // The first (or last) cell that has a value, in the order the rows are in.
    for (let i = name === "FIRST" ? 0 : cells.length - 1; name === "FIRST" ? i < cells.length : i >= 0; i += name === "FIRST" ? 1 : -1) {
      if (!isBlank(cells[i][column.name])) return cells[i][column.name];
    }
    return null;
  }

  if (name === "CORREL") {
    const [x, y] = node.args;
    if (node.args.length !== 2 || x.t !== "field" || y.t !== "field") throw new Error("CORREL takes two columns, like CORREL([height], [weight])");
    if (!ctx) throw new Error("CORREL() reads whole columns, which aren't available here");
    return ctx.memo(`correl\u0000${x.name}\u0000${y.name}`, () => correlationMatrix(ctx.rows, [x.name, y.name]).r[0][1]);
  }

  const iterator = ITERATORS[name];
  if (iterator) {
    if (!ctx) throw new Error(`${name}() works over the whole table, which isn't available here`);
    const [first, second] = node.args;
    // SUMX(table, expression): the table is a name, not a column.
    const hasTable = node.args.length >= 2 && first.t === "field" && ctx.rows.length > 0 && !(first.name in ctx.rows[0]);
    const expression = hasTable ? second : first;
    if (!expression || (iterator !== "CONCAT" && node.args.length > (hasTable ? 2 : 1))) throw new Error(`${name} takes an expression worked out for each row, like ${name}([qty] * [price])`);
    if (iterator === "CONCAT") {
      const rest = node.args.slice(hasTable ? 2 : 1);
      const delimiter = rest[0] ? toText(evalNode(rest[0], row, ctx)) : "";
      return expressionCells(ctx, expression).filter((v) => !isBlank(v)).map(toText).join(delimiter);
    }
    const cells = expressionCells(ctx, expression);
    return summariseCells(iterator, cells);
  }

  const columnFn = COLUMN_FUNCTIONS[name];
  if (columnFn) {
    if (!ctx) throw new Error(`${name}() summarises whole columns, which isn't available here`);
    const [min, max] = columnFn.arity;
    if (node.args.length < min || node.args.length > max) throw new Error(`${name} takes ${min === max ? min : `${min} to ${max === Infinity || max >= 255 ? "any number of" : max}`} values, got ${node.args.length}`);
    const keys: string[] = [];
    const args: ColumnArg[] = node.args.map((arg, i) => {
      const isColumnPosition = columnFn.columnAt ? columnFn.columnAt(i, node.args.length) : true;
      if (isColumnPosition && arg.t === "field") {
        keys.push(`c:${arg.name}`);
        return { kind: "column", name: arg.name, cells: columnCells(ctx, arg.name) };
      }
      // an expression over columns in a column position is a value for every row, as an array expression is in Excel: SUMPRODUCT([qty] * [price], [fx])
      if (isColumnPosition && arg.t !== "field" && readsColumns(arg)) {
        keys.push(`e:${nodeId(arg)}`);
        return { kind: "column", name: "", cells: expressionCells(ctx, arg) };
      }
      const value = evalNode(arg, row, ctx);
      keys.push(`v:${typeof value}:${String(value)}`);
      return { kind: "value", value };
    });
    // the same call on the same columns and values gives the same answer for every row, so it is worked out once
    return ctx.memo(`columnFunction\u0000${name}\u0000${keys.join("\u0001")}`, () => columnFn.run(args));
  }

  const conditional = CONDITIONAL[name];
  if (conditional) {
    if (!ctx) throw new Error(`${name}() works over the whole table, which isn't available here`);
    // Excel's form: SUMIF(range, criterion, [sum range]) and COUNTIF(range, criterion), with a value such as ">5" or "a*" rather than a test.
    const second = node.args[1];
    const excelForm = name === "COUNTIF" ? node.args.length === 2 && node.args[0].t === "field" : name === "SUMIF" || name === "AVERAGEIF" ? node.args.length === 3 || second?.t === "str" || second?.t === "num" : false;
    if (excelForm) {
      const range = node.args[0];
      const target = node.args[2] ?? node.args[0];
      if (range.t !== "field" || target.t !== "field") throw new Error(`${name} takes a column and a criterion, like ${name}([Column], ">5")`);
      const matches = criterionMatcher(evalNode(second, row, ctx));
      const matching = ctx.rows.filter((candidate) => matches(candidate[range.name]));
      if (name === "COUNTIF") return matching.length;
      return aggregateContextFor(matching).aggregate(conditional.summary as AggregateName, target.name);
    }
    const wanted = conditional.column ? 2 : 1;
    if (node.args.length !== wanted || (conditional.column && node.args[0].t !== "field")) {
      throw new Error(conditional.column ? `${name} takes a column and a condition, like ${name}([Column], [Other] = "x")` : `${name} needs a condition, like ${name}([Churn] = "Yes")`);
    }
    const condition = node.args[wanted - 1];
    const matching = ctx.rows.filter((candidate) => toBoolean(evalNode(condition, candidate, ctx)));
    if (conditional.summary === "ROWS") return matching.length;
    return aggregateContextFor(matching).aggregate(conditional.summary, (node.args[0] as { name: string }).name);
  }

  const wholeColumn = AGGREGATE_NAMES.has(name) && (name !== "MIN" && name !== "MAX" ? true : node.args.length === 1 && node.args[0].t === "field");
  if (wholeColumn && node.args.length >= 1 && node.args[0].t !== "field" && readsColumns(node.args[0]) && (name !== "PERCENTILE" ? node.args.length === 1 : node.args.length === 2)) {
    // SUM([sales] - [cost]): an expression worked out for every row, then summarised (DAX's SUMX)
    if (!ctx) throw new Error(`${name}() summarises a whole column, which isn't available here`);
    const fraction = name === "PERCENTILE" ? (toNumber(evalNode(node.args[1], row, ctx)) ?? undefined) : undefined;
    return summariseCells(name as AggregateName, expressionCells(ctx, node.args[0]), fraction);
  }
  if (wholeColumn) {
    const arg = node.args[0];
    if (name === "PERCENTILE") {
      if (node.args.length !== 2 || arg.t !== "field") throw new Error("PERCENTILE takes a column and a fraction, like PERCENTILE([Column], 0.9)");
    } else if (node.args.length !== 1 || arg?.t !== "field") {
      throw new Error(`${name}() takes one column, like ${name}([Column])`);
    }
    if (!ctx) throw new Error(`${name}() summarises a whole column, which isn't available here`);
    const fraction = name === "PERCENTILE" ? (toNumber(evalNode(node.args[1], row, ctx)) ?? undefined) : undefined;
    const value = ctx.aggregate(name as AggregateName, arg.name, fraction);
    // the smallest and largest of dates or words (a column that holds no numbers)
    if (value === null && (name === "MIN" || name === "MAX")) return extremeOfCells(columnCells(ctx, arg.name), name);
    return value;
  }

  const fn = FUNCTIONS[name];
  if (!fn) throw new Error(`Unknown function "${name}"`);
  return fn(node.args.map((a) => evalNode(a, row, ctx)));
}

export function evalNode(node: ExprNode, row: Row, ctx?: AggregateContext): unknown {
  switch (node.t) {
    case "num":
      return node.v;
    case "str":
      return node.v;
    case "bool":
      return node.v;
    case "field": {
      const value = row[node.name];
      if (value === undefined && ctx?.measure) {
        const measure = ctx.measure(node.name);
        if (measure !== undefined) return measure;
      }
      return value;
    }
    case "unary": {
      if (node.op === "-") {
        const x = toNumber(evalNode(node.a, row, ctx));
        return x === null ? null : -x;
      }
      return !toBoolean(evalNode(node.a, row, ctx));
    }
    case "bin": {
      if (node.op === "and") return toBoolean(evalNode(node.a, row, ctx)) && toBoolean(evalNode(node.b, row, ctx));
      if (node.op === "or") return toBoolean(evalNode(node.a, row, ctx)) || toBoolean(evalNode(node.b, row, ctx));
      const a = evalNode(node.a, row, ctx);
      const b = evalNode(node.b, row, ctx);
      switch (node.op) {
        case "+": {
          // Text on either side joins; anything else adds.
          const textA = typeof a === "string" && !isBlank(a) && toNumber(a) === null;
          const textB = typeof b === "string" && !isBlank(b) && toNumber(b) === null;
          if (textA || textB) return toText(a) + toText(b);
          return arithmetic(a, b, (x, y) => x + y);
        }
        case "&":
          return toText(a) + toText(b);
        case "-":
          return arithmetic(a, b, (x, y) => x - y);
        case "*":
          return arithmetic(a, b, (x, y) => x * y);
        // Dividing by 0 gives an empty cell, not 0. DIVIDE(a, b, 0) gives 0 when that is what you want.
        case "/":
          return arithmetic(a, b, (x, y) => {
            if (y === 0) {
              if (d4Probe) d4Probe.divisionsByZero++;
              return null;
            }
            return x / y;
          });
        case "%":
          return arithmetic(a, b, (x, y) => (y === 0 ? null : x % y));
        case "==":
          return equals(a, b);
        case "!=":
          return !equals(a, b);
        case ">": {
          const c = compare(a, b);
          return c !== null && c > 0;
        }
        case ">=": {
          const c = compare(a, b);
          return c !== null && c >= 0;
        }
        case "<": {
          const c = compare(a, b);
          return c !== null && c < 0;
        }
        case "<=": {
          const c = compare(a, b);
          return c !== null && c <= 0;
        }
        default:
          throw new Error(`Unknown operator "${node.op}"`);
      }
    }
    case "if": {
      for (const br of node.branches) {
        if (toBoolean(evalNode(br.cond, row, ctx))) return evalNode(br.then, row, ctx);
      }
      return node.else ? evalNode(node.else, row, ctx) : null;
    }
    case "call":
      return evalCall(node, row, ctx);
    case "over":
      return evalOver(node, row, ctx);
  }
}

export function evaluateCalculatedField(expr: string, row: Row): unknown {
  return evalNode(parseExpression(expr), row);
}

// ---- measures ---------------------------------------------------------------------------------------------------------------------------
// A measure is a formula built from whole-column functions (and other measures). It gives ONE number for whichever rows are in view: the whole
// table on a card, one tenure bin on a column chart. A formula that reads the current row's own cells is a calculated column instead.

const isSummaryCall = (node: Extract<ExprNode, { t: "call" }>): boolean =>
  node.name === "COUNTROWS" || OTHER_SUMMARIES.has(node.name) || node.name in CONDITIONAL || node.name in COLUMN_FUNCTIONS || node.name in ITERATORS || (AGGREGATE_NAMES.has(node.name) && (node.name !== "MIN" && node.name !== "MAX" ? true : node.args.length === 1 && node.args[0].t === "field"));

/** Whether a formula is a measure: it summarises columns (or names other measures) and reads no cell of the current row outside a summary.
 *  `measureNames` are the measures it may refer to by name. */
export function isMeasureExpression(ast: ExprNode, measureNames: ReadonlySet<string> = new Set()): boolean {
  let summarises = false;
  let readsRow = false;
  const visit = (node: ExprNode): void => {
    switch (node.t) {
      case "field":
        if (measureNames.has(node.name)) summarises = true;
        else readsRow = true;
        return;
      case "unary":
        return visit(node.a);
      case "bin":
        visit(node.a);
        return visit(node.b);
      case "if":
        for (const branch of node.branches) {
          visit(branch.cond);
          visit(branch.then);
        }
        if (node.else) visit(node.else);
        return;
      case "over":
        // A value for each group of rows, worked out for the row: it reads the current row.
        readsRow = true;
        return;
      case "call":
        if (ACROSS_ROWS.has(node.name) || RANDOM_FUNCTIONS.has(node.name)) {
          readsRow = true;
          return;
        }
        if (isSummaryCall(node)) {
          summarises = true;
          // PERCENTILE's second value and a condition's own columns are inside the summary; a plain value there reads no row.
          return;
        }
        // CALCULATE(measure, filter, ...): its filters are tested against each row of the table, so the columns they name are not a read of the current row.
        if (canonicalFunctionName(node.name) === "CALCULATE") {
          visit(node.args[0]);
          summarises = true;
          return;
        }
        node.args.forEach(visit);
        return;
      default:
    }
  };
  visit(ast);
  return summarises && !readsRow;
}

export interface CompiledMeasures {
  /** By the id a visual's field carries. */
  byId: Map<string, { name: string; ast: ExprNode }>;
  /** By name, for one measure to refer to another. */
  byName: Map<string, ExprNode>;
}

/** The measures among some calculated fields: those that summarise columns. A measure may refer to another by name, so this settles them
 *  in rounds until no more can be added. */
export function compileMeasures(fields: readonly Pick<CalculatedField, "id" | "name" | "expression" | "resultType">[]): CompiledMeasures {
  const parsed: { id: string; name: string; ast: ExprNode }[] = [];
  for (const field of fields) {
    if (field.resultType !== "measure") continue;
    try {
      parsed.push({ id: calculatedFieldColumnId(field.id), name: field.name, ast: parseExpression(field.expression) });
    } catch {
      // A formula that does not parse is not a measure; the calculated column path reports it.
    }
  }
  const names = new Set<string>();
  const accepted = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of parsed) {
      if (accepted.has(item.id) || !isMeasureExpression(item.ast, names)) continue;
      accepted.add(item.id);
      names.add(item.name);
      changed = true;
    }
  }
  const result: CompiledMeasures = { byId: new Map(), byName: new Map() };
  for (const item of parsed) {
    if (!accepted.has(item.id)) continue;
    result.byId.set(item.id, { name: item.name, ast: item.ast });
    result.byName.set(item.name, item.ast);
  }
  return result;
}

/** The number a measure gives on `rows`, or null when it cannot be worked out (nothing to summarise, a divisor of 0, a reference loop). */
export function evaluateMeasure(ast: ExprNode, rows: Row[], measures?: ReadonlyMap<string, ExprNode>, allRows?: () => Row[]): number | null {
  try {
    const value = evalNode(ast, {}, aggregateContextFor(rows, measures, allRows));
    return typeof value === "boolean" ? (value ? 1 : 0) : toNumber(value);
  } catch {
    return null;
  }
}

export type InferResult =
  | { ok: true; resultType: "measure" | "dimension" }
  | { ok: false; error: string };

/** Validates an expression and infers whether it produces numbers (measure) or
 *  text (dimension) by evaluating it against a small sample of real rows. */
export function inferResultType(expr: string, sampleRows: Record<string, unknown>[]): InferResult {
  let ast: ExprNode;
  try {
    ast = parseExpression(expr);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const sample = sampleRows.slice(0, 25);
  if (sample.length === 0) return { ok: true, resultType: "measure" };
  const aggregates = aggregateContextFor(sampleRows);
  let numericCount = 0;
  for (const row of sample) {
    try {
      const v = evalNode(ast, row, aggregates);
      if (typeof v === "number" || typeof v === "boolean") numericCount++;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return { ok: true, resultType: numericCount === sample.length ? "measure" : "dimension" };
}

/** Every field an expression reads, by name — `[Field Name]` references and bare identifiers alike.
 *  Empty when the expression doesn't parse. */
export function expressionFieldNames(src: string): string[] {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return void node.forEach(walk);
    const n = node as { t?: string; name?: string; by?: string[] };
    if (n.t === "field" && typeof n.name === "string") names.add(n.name);
    if (n.t === "over" && Array.isArray(n.by)) n.by.forEach((field) => names.add(field));
    Object.values(node).forEach(walk);
  };
  try {
    walk(parseExpression(src));
  } catch {
    return [];
  }
  return [...names];
}

export function calculatedFieldColumnId(calcId: string): string {
  return `__calc_${calcId}`;
}

/** Adds one computed column per calculated field — keyed by both its stable
 *  storage id (calculatedFieldColumnId) and its display name — to every row.
 *  Keying by name too lets later calculated fields reference earlier ones
 *  (evaluated in array order) and lets shelf/filter code that already reads
 *  `row[field.id]` work unchanged, since a dropped calc Field's `id` is its
 *  calculatedFieldColumnId. Used before grouping/aggregation so calculated
 *  fields behave exactly like real columns downstream. */
export function augmentRecordsWithCalculatedFields(
  records: Record<string, unknown>[],
  calcFields: CalculatedField[],
): Record<string, unknown>[] {
  if (calcFields.length === 0) return records;
  const compiled = calcFields.map((cf) => {
    try {
      return { cf, ast: parseExpression(cf.expression) as ExprNode | null };
    } catch {
      return { cf, ast: null as ExprNode | null };
    }
  });
  const aggregates = aggregateContextFor(records, compileMeasures(calcFields).byName, () => records);
  return records.map((row) => {
    const merged: Record<string, unknown> = { ...row };
    linkRowToOriginal(merged, row);
    for (const { cf, ast } of compiled) {
      let value: unknown = null;
      if (ast) {
        try {
          value = evalNode(ast, merged, aggregates);
        } catch {
          value = null;
        }
      }
      merged[calculatedFieldColumnId(cf.id)] = value;
      merged[cf.name] = value;
    }
    return merged;
  });
}
