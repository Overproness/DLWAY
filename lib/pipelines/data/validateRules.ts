// The checks a Validate data step runs over a dataset's rows, as pure functions. Range / unique /
// not-null rules are Data Hub's own constraints (lib/dataHub/schema/constraints.ts) — the same
// definitions the Schema Editor saves on a dataset — so a rule written there is enforced here with
// the same meaning. Two step-level checks are added: required columns, and a minimum row count.

import { checkConstraintsJs, describeConstraint, type Constraint } from "@/lib/dataHub/schema/constraints";
import type { DataHubCell } from "@/lib/dataHub/types";

export interface RuleSet {
  requiredColumns: string[];
  minRows?: number;
  constraints: Constraint[];
}

export type CheckKind = "required-column" | "min-rows" | Constraint["kind"];

export interface CheckResult {
  kind: CheckKind;
  /** A short name, e.g. "age in 0–120" or "has column \"id\"". */
  name: string;
  passed: boolean;
  /** Rows that broke the rule (0 when it passed); for a missing column or too few rows, 1. */
  violations: number;
  detail: string;
}

export interface ValidationOutcome {
  passed: boolean;
  checks: CheckResult[];
  failed: CheckResult[];
  rows: number;
}

/** A range or uniqueness rule on a column the data doesn't have can't be checked: that is a failure
 *  in its own right, never a silent pass. */
export function evaluateRules(headers: string[], rows: DataHubCell[][], rules: RuleSet): ValidationOutcome {
  const checks: CheckResult[] = [];

  for (const column of rules.requiredColumns) {
    const present = headers.includes(column);
    checks.push({
      kind: "required-column",
      name: `has column "${column}"`,
      passed: present,
      violations: present ? 0 : 1,
      detail: present ? `Column "${column}" is present.` : `Column "${column}" is missing (the data has: ${headers.slice(0, 8).join(", ")}${headers.length > 8 ? ", …" : ""}).`,
    });
  }

  if (rules.minRows !== undefined) {
    const enough = rows.length >= rules.minRows;
    checks.push({
      kind: "min-rows",
      name: `at least ${rules.minRows.toLocaleString()} row${rules.minRows === 1 ? "" : "s"}`,
      passed: enough,
      violations: enough ? 0 : 1,
      detail: enough ? `${rows.length.toLocaleString()} rows.` : `Only ${rows.length.toLocaleString()} row${rows.length === 1 ? "" : "s"}; at least ${rules.minRows.toLocaleString()} needed.`,
    });
  }

  const checkable = rules.constraints.filter((c) => headers.includes(c.column));
  for (const constraint of rules.constraints.filter((c) => !headers.includes(c.column))) {
    checks.push({ kind: constraint.kind, name: describeConstraint(constraint), passed: false, violations: 1, detail: `Column "${constraint.column}" isn't in the data, so this rule can't be checked.` });
  }
  for (const violation of checkConstraintsJs(headers, rows, checkable)) {
    const passed = violation.count === 0;
    checks.push({
      kind: violation.constraint.kind,
      name: describeConstraint(violation.constraint),
      passed,
      violations: violation.count,
      detail: passed ? "No violations." : violation.constraint.kind === "unique" ? `${violation.count.toLocaleString()} duplicate value${violation.count === 1 ? "" : "s"}.` : `${violation.count.toLocaleString()} row${violation.count === 1 ? "" : "s"} break${violation.count === 1 ? "s" : ""} it.`,
    });
  }

  const failed = checks.filter((c) => !c.passed);
  return { passed: failed.length === 0, checks, failed, rows: rows.length };
}

export function summarizeOutcome(outcome: ValidationOutcome): string {
  if (outcome.checks.length === 0) return "No rules to check.";
  if (outcome.passed) return `All ${outcome.checks.length} check${outcome.checks.length === 1 ? "" : "s"} passed on ${outcome.rows.toLocaleString()} rows.`;
  return `${outcome.failed.length} of ${outcome.checks.length} check${outcome.checks.length === 1 ? "" : "s"} failed: ${outcome.failed[0].name}: ${outcome.failed[0].detail}`;
}
