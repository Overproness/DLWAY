// Looking inside a formula: what it reads (precedents) and what reads it (dependents) across a set of calculated columns or measures, and a step-by-step evaluation of one row, the way
// Excel's Evaluate Formula shows it — each step replaces one part of the formula by its value, until one value is left.

import { aggregateContextFor, canBeOver, evalNode, parseExpression, type ExprNode } from "./engine";

type Row = Record<string, unknown>;

// ── writing a formula out again ─────────────────────────────────────────────────────────────────────────────────────────────

const PRECEDENCE: Record<string, number> = { or: 1, and: 2, "==": 3, "!=": 3, "<": 3, "<=": 3, ">": 3, ">=": 3, "&": 4, "+": 4, "-": 4, "*": 5, "/": 5, "%": 5, "^": 6 };
const SHOWN: Record<string, string> = { "==": "=", "!=": "<>", and: "AND", or: "OR" };

/** A formula as text: what the engine reads back as the same formula. A literal text is quoted, a column is [bracketed], and a bracket is added where the order of the operators needs it. */
export function formatExpression(node: ExprNode, parentPrecedence = 0, right = false): string {
  switch (node.t) {
    case "num":
      return String(node.v);
    case "str":
      return JSON.stringify(node.v);
    case "bool":
      return node.v ? "TRUE" : "FALSE";
    case "field":
      return `[${node.name}]`;
    case "unary":
      return node.op === "-" ? `-${formatExpression(node.a, 7)}` : `NOT ${formatExpression(node.a, 7)}`;
    case "bin": {
      const p = PRECEDENCE[node.op] ?? 4;
      const text = `${formatExpression(node.a, p)} ${SHOWN[node.op] ?? node.op} ${formatExpression(node.b, p, true)}`;
      return p < parentPrecedence || (right && p === parentPrecedence) ? `(${text})` : text;
    }
    case "if": {
      if (node.branches.length === 1) return `IF(${formatExpression(node.branches[0].cond)}, ${formatExpression(node.branches[0].then)}, ${node.else ? formatExpression(node.else) : "NA()"})`;
      return `IFS(${node.branches.map((b) => `${formatExpression(b.cond)}, ${formatExpression(b.then)}`).join(", ")}, TRUE, ${node.else ? formatExpression(node.else) : "NA()"})`;
    }
    case "call":
      return `${node.name}(${node.args.map((a) => formatExpression(a)).join(", ")})`;
    case "over":
      return `${formatExpression(node.call)} OVER (${node.by.map((b) => `[${b}]`).join(", ")})`;
    case "lod":
      return `{${node.kind === "table" ? "" : `${node.kind.toUpperCase()} ${node.dims.map((d) => `[${d}]`).join(", ")} : `}${formatExpression(node.body)}}`;
  }
}

// ── precedents and dependents ──────────────────────────────────────────────────────────────────────────────────────────────

/** The columns a formula reads, in the order it first reads them. A formula that does not parse reads none. */
export function precedentsOf(expression: string): string[] {
  const found: string[] = [];
  const walk = (n: ExprNode): void => {
    switch (n.t) {
      case "field":
        if (!found.includes(n.name)) found.push(n.name);
        return;
      case "unary":
        return walk(n.a);
      case "bin":
        walk(n.a);
        return walk(n.b);
      case "if":
        for (const b of n.branches) (walk(b.cond), walk(b.then));
        return n.else ? walk(n.else) : undefined;
      case "call":
        return n.args.forEach(walk);
      case "over":
        walk(n.call);
        for (const b of n.by) if (!found.includes(b)) found.push(b);
        return;
      case "lod":
        for (const d of n.dims) if (!found.includes(d)) found.push(d);
        return walk(n.body);
      default:
    }
  };
  try {
    walk(parseExpression(expression));
  } catch {
    return [];
  }
  return found;
}

export interface NamedFormula {
  name: string;
  expression: string;
}

export interface DependencyTrace {
  /** What the formula reads directly. */
  direct: string[];
  /** Everything it depends on, through the other formulas as well, nearest first. Names that no formula defines are columns of the table. */
  all: string[];
  /** The columns of the table (names no formula defines) at the bottom of it. */
  columns: string[];
}

/** What a calculated column rests on, however many calculated columns away. */
export function tracePrecedents(formulas: readonly NamedFormula[], name: string): DependencyTrace {
  const byName = new Map(formulas.map((f) => [f.name, f]));
  const direct = precedentsOf(byName.get(name)?.expression ?? "");
  const all: string[] = [];
  const queue = [...direct];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (all.includes(next) || next === name) continue;
    all.push(next);
    const formula = byName.get(next);
    if (formula) queue.push(...precedentsOf(formula.expression));
  }
  return { direct, all, columns: all.filter((n) => !byName.has(n)) };
}

/** What would change if a column or calculated column changed: the formulas that read it, and those that read those. */
export function traceDependents(formulas: readonly NamedFormula[], name: string): { direct: string[]; all: string[] } {
  const reads = new Map(formulas.map((f) => [f.name, precedentsOf(f.expression)]));
  const direct = formulas.filter((f) => reads.get(f.name)!.includes(name)).map((f) => f.name);
  const all: string[] = [];
  const queue = [...direct];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (all.includes(next) || next === name) continue;
    all.push(next);
    queue.push(...formulas.filter((f) => reads.get(f.name)!.includes(next)).map((f) => f.name));
  }
  return { direct, all };
}

/** Formulas that depend on each other in a circle, as the names that cannot be worked out. Empty when the formulas can all be worked out. */
export function circularFormulas(formulas: readonly NamedFormula[]): string[] {
  const reads = new Map(formulas.map((f) => [f.name, precedentsOf(f.expression)]));
  const reaches = (start: string): boolean => {
    const seen = new Set<string>();
    const stack = [...(reads.get(start) ?? [])];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (next === start) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...(reads.get(next) ?? []));
    }
    return false;
  };
  return formulas.filter((f) => reaches(f.name)).map((f) => f.name);
}

// ── evaluating step by step ───────────────────────────────────────────────────────────────────────────────────────────────────

const EMPTY: ExprNode = { t: "call", name: "NA", args: [] };
const isEmptyLiteral = (n: ExprNode): boolean => n.t === "call" && n.name === "NA" && n.args.length === 0;
const isLiteral = (n: ExprNode): boolean => n.t === "num" || n.t === "str" || n.t === "bool" || isEmptyLiteral(n);

function literalOf(value: unknown): ExprNode {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return EMPTY;
  if (typeof value === "number") return { t: "num", v: value };
  if (typeof value === "boolean") return { t: "bool", v: value };
  return { t: "str", v: String(value) };
}

export interface EvaluationStep {
  /** The formula as it stands at this step. */
  formula: string;
  /** What this step did, in a few words. */
  did: string;
}

/** The evaluation of a formula for one row, a step at a time: the columns are replaced by their values, left to right, then the innermost part that can be worked out is, and so on until a single value
 *  is left. An IF picks its branch as soon as its condition is known; a summary of a whole column (SUM, AVG, RANK…) is one step. The last step is the value. */
export function evaluationSteps(expression: string, rows: Row[], index: number): { steps: EvaluationStep[]; value: unknown } {
  const row = rows[index] ?? {};
  const ctx = aggregateContextFor(rows);
  const value = (n: ExprNode): unknown => {
    try {
      return evalNode(n, row, ctx);
    } catch {
      return null;
    }
  };
  let ast = parseExpression(expression);
  const steps: EvaluationStep[] = [{ formula: formatExpression(ast), did: "The formula" }];
  const reduce = (node: ExprNode): { node: ExprNode; did: string } | null => {
    if (node.t === "num" || node.t === "str" || node.t === "bool" || isEmptyLiteral(node)) return null;
    if (node.t === "field") return { node: literalOf(row[node.name]), did: `Read ${node.name}` };
    if (node.t === "over" || (node.t === "call" && canBeOver(node.name))) {
      const label = node.t === "over" ? node.call.name : node.name;
      return { node: literalOf(value(node)), did: `Worked out ${label} over the whole column` };
    }
    if (node.t === "lod") return { node: literalOf(value(node)), did: "Worked out the level of detail" };
    if (node.t === "if") {
      const first = node.branches[0];
      if (!isLiteral(first.cond)) {
        const r = reduce(first.cond)!;
        return { node: { ...node, branches: [{ cond: r.node, then: first.then }, ...node.branches.slice(1)] }, did: r.did };
      }
      const known = first.cond.t === "bool" ? first.cond.v : first.cond.t === "num" ? first.cond.v !== 0 : first.cond.t === "str" ? first.cond.v !== "" : false;
      if (known) return { node: first.then, did: "The condition is true: take its value" };
      return node.branches.length > 1 ? { node: { ...node, branches: node.branches.slice(1) }, did: "The condition is false: try the next" } : { node: node.else ?? EMPTY, did: "The condition is false: take the otherwise value" };
    }
    // IF(condition, a, b) and IFS(condition, a, condition, b, …) written as calls pick their branch the same way.
    if (node.t === "call" && (node.name === "IF" || node.name === "IFS") && node.args.length >= 2) {
      const cond = node.args[0];
      if (!isLiteral(cond)) {
        const r = reduce(cond)!;
        return { node: { ...node, args: [r.node, ...node.args.slice(1)] }, did: r.did };
      }
      const truthy = cond.t === "bool" ? cond.v : cond.t === "num" ? cond.v !== 0 : cond.t === "str" ? cond.v !== "" : false;
      if (truthy) return { node: node.args[1], did: "The condition is true: take its value" };
      if (node.name === "IF") return { node: node.args[2] ?? EMPTY, did: "The condition is false: take the otherwise value" };
      const rest = node.args.slice(2);
      return rest.length >= 2 ? { node: { ...node, args: rest }, did: "The condition is false: try the next" } : { node: EMPTY, did: "No condition is true" };
    }
    const children = node.t === "unary" ? [node.a] : node.t === "bin" ? [node.a, node.b] : node.args;
    for (let i = 0; i < children.length; i++) {
      if (isLiteral(children[i])) continue;
      const r = reduce(children[i])!;
      const next = node.t === "unary" ? { ...node, a: r.node } : node.t === "bin" ? { ...node, ...(i === 0 ? { a: r.node } : { b: r.node }) } : { ...node, args: node.args.map((a, k) => (k === i ? r.node : a)) };
      return { node: next as ExprNode, did: r.did };
    }
    return { node: literalOf(value(node)), did: node.t === "call" ? `Worked out ${node.name}` : node.t === "bin" ? `Worked out ${SHOWN[node.op] ?? node.op}` : "Worked out" };
  };
  for (let guard = 0; guard < 500; guard++) {
    const r = reduce(ast);
    if (!r) break;
    ast = r.node;
    steps.push({ formula: formatExpression(ast), did: r.did });
  }
  return { steps, value: value(parseExpression(expression)) };
}
