// dashboard/calculatedFields.ts
// A small Tableau-style calculated-field expression language: arithmetic,
// comparisons, boolean logic, IF/THEN/ELSEIF/ELSE/END, and a handful of
// scalar functions. Fields are referenced as [Field Name] (or a bare
// identifier when the name has no spaces/keywords). Evaluated per-row
// against the raw dataset record — no external parser dependency.
import type { CalculatedField } from "./types";

type TokenType = "num" | "str" | "field" | "ident" | "op" | "lparen" | "rparen" | "comma" | "eof";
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
    if (c === "[") {
      const end = src.indexOf("]", i);
      if (end === -1) throw new Error("Unterminated field reference — missing ]");
      tokens.push({ type: "field", value: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      let s = "";
      while (j < n && src[j] !== quote) {
        if (src[j] === "\\" && j + 1 < n) {
          s += src[j + 1];
          j += 2;
          continue;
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
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<>", ">=", "<=", "&&", "||"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%=<>!".includes(c)) {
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
  | { t: "call"; name: string; args: ExprNode[] };

class Parser {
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
    if (this.isKeyword("if")) return this.parseIf();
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
    let node = this.parseAdditive();
    const t = this.peek();
    if (t.type === "op" && ["=", "==", "!=", "<>", ">", ">=", "<", "<="].includes(t.value)) {
      this.next();
      const op = t.value === "=" ? "==" : t.value === "<>" ? "!=" : t.value;
      node = { t: "bin", op, a: node, b: this.parseAdditive() };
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
      if (lower === "true") {
        this.next();
        return { t: "bool", v: true };
      }
      if (lower === "false") {
        this.next();
        return { t: "bool", v: false };
      }
      if (KEYWORDS.has(lower)) throw new Error(`Unexpected keyword "${t.value}"`);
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
        return { t: "call", name: t.value.toUpperCase(), args };
      }
      // Bare identifier used as an unbracketed field reference (convenience).
      return { t: "field", name: t.value };
    }
    throw new Error(`Unexpected token "${t.value || "end of expression"}"`);
  }
}

export function parseExpression(src: string): ExprNode {
  return new Parser(tokenize(src)).parse();
}

function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function toBool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (v == null) return false;
  return String(v).length > 0;
}
function isNumeric(v: unknown): boolean {
  return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)));
}

const FUNCTIONS: Record<string, (args: unknown[]) => unknown> = {
  ABS: (a) => Math.abs(toNum(a[0])),
  ROUND: (a) => {
    const num = toNum(a[0]);
    const d = a[1] !== undefined ? toNum(a[1]) : 0;
    const f = Math.pow(10, d);
    return Math.round(num * f) / f;
  },
  SQRT: (a) => Math.sqrt(toNum(a[0])),
  LEN: (a) => String(a[0] ?? "").length,
  UPPER: (a) => String(a[0] ?? "").toUpperCase(),
  LOWER: (a) => String(a[0] ?? "").toLowerCase(),
  CONTAINS: (a) => String(a[0] ?? "").toLowerCase().includes(String(a[1] ?? "").toLowerCase()),
  ISNULL: (a) => a[0] === null || a[0] === undefined || a[0] === "",
  IFNULL: (a) => (a[0] === null || a[0] === undefined || a[0] === "" ? a[1] : a[0]),
  MIN: (a) => Math.min(...a.map(toNum)),
  MAX: (a) => Math.max(...a.map(toNum)),
};

export function evalNode(node: ExprNode, row: Record<string, unknown>): unknown {
  switch (node.t) {
    case "num":
      return node.v;
    case "str":
      return node.v;
    case "bool":
      return node.v;
    case "field":
      return row[node.name];
    case "unary":
      if (node.op === "-") return -toNum(evalNode(node.a, row));
      return !toBool(evalNode(node.a, row));
    case "bin": {
      if (node.op === "and") return toBool(evalNode(node.a, row)) && toBool(evalNode(node.b, row));
      if (node.op === "or") return toBool(evalNode(node.a, row)) || toBool(evalNode(node.b, row));
      const a = evalNode(node.a, row);
      const b = evalNode(node.b, row);
      switch (node.op) {
        case "+":
          if (typeof a === "string" && !isNumeric(a)) return a + String(b);
          if (typeof b === "string" && !isNumeric(b)) return String(a) + b;
          return toNum(a) + toNum(b);
        case "-":
          return toNum(a) - toNum(b);
        case "*":
          return toNum(a) * toNum(b);
        case "/": {
          const d = toNum(b);
          return d === 0 ? 0 : toNum(a) / d;
        }
        case "%": {
          const d = toNum(b);
          return d === 0 ? 0 : toNum(a) % d;
        }
        case "==":
          return isNumeric(a) && isNumeric(b) ? toNum(a) === toNum(b) : String(a) === String(b);
        case "!=":
          return isNumeric(a) && isNumeric(b) ? toNum(a) !== toNum(b) : String(a) !== String(b);
        case ">":
          return toNum(a) > toNum(b);
        case ">=":
          return toNum(a) >= toNum(b);
        case "<":
          return toNum(a) < toNum(b);
        case "<=":
          return toNum(a) <= toNum(b);
        default:
          throw new Error(`Unknown operator "${node.op}"`);
      }
    }
    case "if": {
      for (const br of node.branches) {
        if (toBool(evalNode(br.cond, row))) return evalNode(br.then, row);
      }
      return node.else ? evalNode(node.else, row) : null;
    }
    case "call": {
      const fn = FUNCTIONS[node.name];
      if (!fn) throw new Error(`Unknown function "${node.name}"`);
      return fn(node.args.map((a) => evalNode(a, row)));
    }
  }
}

export function evaluateCalculatedField(expr: string, row: Record<string, unknown>): unknown {
  return evalNode(parseExpression(expr), row);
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
  let numericCount = 0;
  for (const row of sample) {
    try {
      const v = evalNode(ast, row);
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
    const n = node as { t?: string; name?: string };
    if (n.t === "field" && typeof n.name === "string") names.add(n.name);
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
  return records.map((row) => {
    const merged: Record<string, unknown> = { ...row };
    for (const { cf, ast } of compiled) {
      let value: unknown = null;
      if (ast) {
        try {
          value = evalNode(ast, merged);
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
