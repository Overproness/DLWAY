// A pipeline's write to a database table, from "may it?" to "done". Everything an engine does not do for us is decided here, in the order that keeps a mistake cheap:
//
//   1. Is the request well-formed? (rows and columns line up, the values are plain, the write is not empty or enormous)
//   2. Is the target a real, ordinary table the connection allows? (not a view, not a system schema, on the list when there is one)
//   3. Do the columns exist, and for an upsert, are the key columns really a unique key of the table?
//   4. Has this exact write already been applied (a replay) — or started and never finished (nobody knows)?
//   5. Does it come with the evidence the connection's mode asks for? (a click, the table's name, a preview of exactly these rows)
//   6. Run it in ONE transaction: all of it or none of it. A dry run does the same and rolls back.
//
// The engines are behind `WriteBackend`, so the rules can be tested without one and the engines tested against the same rules.

import crypto from "node:crypto";
import { redactErrorMessage } from "../crypto";
import {
  approvalProblem,
  confirmationText,
  decideWrite,
  MAX_WRITE_CELLS,
  WRITE_KINDS,
  type WriteApproval,
  type WriteKind,
  type WriteMode,
  type WritePolicy,
  type WriteRequirement,
  type WriteTarget,
} from "./policy";
import type { WriteCounts, WriteLogEntry, WriteLogStore } from "./log";
import { chunk, deleteAllStatement, existingKeysStatement, insertStatement, keyRowsPerCheck, rowsPerStatement, upsertStatement, type Cell, type Statement, type WriteDialect } from "./sql";

export type { WriteCounts } from "./log";

/** How long a dry run stays good for applying exactly what it previewed. */
export const DRY_RUN_VALID_MS = 30 * 60_000;
const MAX_COLUMNS = 500;
const MAX_CELL_CHARS = 1_000_000;

export interface WriteRequest {
  table: WriteTarget;
  kind: WriteKind;
  keyColumns?: string[];
  columns: string[];
  rows: Cell[][];
  dryRun: boolean;
  /** Names this write so asking again after a lost reply answers with what happened instead of writing twice. */
  writeId: string;
  approval?: WriteApproval;
}

export interface WriteResult {
  status: "applied" | "dryrun";
  counts: WriteCounts;
  /** Identifies exactly these rows going to exactly this table: what a dry run's approval is checked against. */
  fingerprint: string;
  /** schema.table. */
  table: string;
  mode: WriteMode;
  /** True when this is the recorded answer to a write that had already been applied, not a new write. */
  replayed?: boolean;
}

/** A refusal or failure that has a status and a reason a person can act on. */
export class WriteError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly extra: { needs?: WriteRequirement; code?: string; confirmationText?: string } = {},
  ) {
    super(message);
    this.name = "WriteError";
  }
}

export interface TargetInfo {
  kind: "table" | "view";
  columns: { name: string; nullable: boolean }[];
}

export interface WriteSession {
  exec(statement: Statement): Promise<{ rowCount: number; rows: Record<string, unknown>[] }>;
}

/** What an engine has to offer for writing. The three real ones are in backends.ts. */
export interface WriteBackend {
  dialect: WriteDialect;
  /** The schema a table with no schema is in. */
  defaultSchema: string | undefined;
  /** Schemas a pipeline may never write to (lower case). */
  systemSchemas: string[];
  describe(target: WriteTarget): Promise<TargetInfo | null>;
  /** Each primary key and unique index of the table, as its column names. */
  uniqueKeys(target: WriteTarget): Promise<string[][]>;
  /** Runs `fn` in a transaction; commits when `commit` is true, rolls back when it is false or `fn` throws. */
  transaction<T>(commit: boolean, fn: (session: WriteSession) => Promise<T>): Promise<T>;
}

export interface WriteDeps {
  backend: WriteBackend;
  policy: WritePolicy;
  log: WriteLogStore;
  identity: { userId: string; connectionId: string };
  now?: () => number;
}

function validateShape(req: WriteRequest, policy: WritePolicy): void {
  if (!(WRITE_KINDS as readonly string[]).includes(req.kind)) throw new WriteError(`Unknown kind of write "${String(req.kind)}".`, 400, { code: "bad_request" });
  if (!req.writeId || typeof req.writeId !== "string" || req.writeId.length > 200) throw new WriteError("A write needs an id.", 400, { code: "bad_request" });
  if (!req.table?.name?.trim()) throw new WriteError("Choose the table to write to.", 400, { code: "bad_request" });
  if (req.columns.length === 0) throw new WriteError("There are no columns to write.", 400, { code: "bad_request" });
  if (req.columns.length > MAX_COLUMNS) throw new WriteError(`A write can have up to ${MAX_COLUMNS} columns.`, 400, { code: "bad_request" });
  if (req.rows.length === 0) throw new WriteError("There are no rows to write.", 400, { code: "no_rows" });
  if (req.rows.length > policy.maxRows)
    throw new WriteError(`This write has ${req.rows.length.toLocaleString()} rows; this connection allows up to ${policy.maxRows.toLocaleString()} in one write.`, 403, { code: "too_many_rows" });
  if (req.rows.length * req.columns.length > MAX_WRITE_CELLS) {
    throw new WriteError(
      `This write has ${(req.rows.length * req.columns.length).toLocaleString()} values (${req.rows.length.toLocaleString()} rows × ${req.columns.length.toLocaleString()} columns); one write can carry up to ${MAX_WRITE_CELLS.toLocaleString()}.`,
      403,
      { code: "too_many_values" },
    );
  }
  const names = new Set<string>();
  for (const column of req.columns) {
    if (typeof column !== "string" || !column.trim() || column.length > 300) throw new WriteError("A column name is empty or too long.", 400, { code: "bad_request" });
    const lower = column.toLowerCase();
    if (names.has(lower)) throw new WriteError(`The column "${column}" appears twice.`, 400, { code: "bad_request" });
    names.add(lower);
  }
  for (let r = 0; r < req.rows.length; r++) {
    const row = req.rows[r];
    if (!Array.isArray(row) || row.length !== req.columns.length)
      throw new WriteError(`Row ${r + 1} has ${Array.isArray(row) ? row.length : 0} values for ${req.columns.length} columns.`, 400, { code: "bad_request" });
    for (const cell of row) {
      if (cell === null || typeof cell === "boolean") continue;
      if (typeof cell === "number") {
        if (!Number.isFinite(cell)) throw new WriteError(`Row ${r + 1} holds a number that isn't finite (NaN or infinity), which a database column can't store.`, 400, { code: "bad_value" });
        continue;
      }
      if (typeof cell === "string") {
        if (cell.length > MAX_CELL_CHARS) throw new WriteError(`Row ${r + 1} holds a value of more than ${MAX_CELL_CHARS.toLocaleString()} characters.`, 400, { code: "bad_value" });
        continue;
      }
      throw new WriteError(`Row ${r + 1} holds a value that isn't text, a number, true/false or empty.`, 400, { code: "bad_value" });
    }
  }
}

function resolveTarget(backend: WriteBackend, target: WriteTarget): WriteTarget {
  const schema = target.schema?.trim() || backend.defaultSchema;
  const resolved: WriteTarget = { ...(schema ? { schema } : {}), name: target.name.trim() };
  if (!resolved.schema && backend.dialect === "mysql")
    throw new WriteError("Name the database as well as the table (database.table): this connection has no default database.", 400, { code: "bad_request" });
  if (resolved.schema && backend.systemSchemas.includes(resolved.schema.toLowerCase()))
    throw new WriteError(`"${confirmationText(resolved)}" is in a system schema; a pipeline can't write there.`, 403, { code: "system_schema" });
  return resolved;
}

/** The table's own spelling of each column. Postgres names are exact; MySQL and SQL Server ignore case, so a column typed in another case still finds its own. */
function resolveColumns(dialect: WriteDialect, info: TargetInfo, asked: string[]): { resolved: string[]; unknown: string[] } {
  const exact = new Map(info.columns.map((c) => [c.name, c.name]));
  const folded = new Map<string, string | null>();
  for (const c of info.columns) {
    const key = c.name.toLowerCase();
    folded.set(key, folded.has(key) ? null : c.name);
  }
  const resolved: string[] = [];
  const unknown: string[] = [];
  for (const name of asked) {
    const match = exact.get(name) ?? (dialect === "postgres" ? undefined : (folded.get(name.toLowerCase()) ?? undefined));
    if (match) resolved.push(match);
    else unknown.push(name);
  }
  return { resolved, unknown };
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

function fingerprintOf(identity: { connectionId: string }, target: WriteTarget, kind: WriteKind, columns: string[], keyColumns: string[], rows: Cell[][]): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ connection: identity.connectionId, table: confirmationText(target).toLowerCase(), kind, columns, keyColumns, rows }))
    .digest("hex");
}

/** Does exactly the write, inside the transaction it was given, and says what it did. */
async function runStatements(
  session: WriteSession,
  plan: { dialect: WriteDialect; target: WriteTarget; kind: WriteKind; columns: string[]; keyColumns: string[]; rows: Cell[][]; duplicatesDropped: number },
): Promise<WriteCounts> {
  const { dialect, target, kind, columns, keyColumns, rows } = plan;
  let deleted = 0;
  let updated = 0;
  if (kind === "replace") deleted = (await session.exec(deleteAllStatement(dialect, target))).rowCount;
  if (kind === "upsert") {
    // Counted before writing, in the same transaction: the rows an upsert will replace are the ones whose key is already there.
    const keyIndexes = keyColumns.map((key) => columns.indexOf(key));
    const keyRows = rows.map((row) => keyIndexes.map((i) => row[i]));
    for (const part of chunk(keyRows, keyRowsPerCheck(dialect, keyColumns.length))) {
      const result = await session.exec(existingKeysStatement(dialect, target, keyColumns, part));
      updated += Number(result.rows[0]?.n ?? 0);
    }
  }
  for (const part of chunk(rows, rowsPerStatement(dialect, columns.length))) {
    await session.exec(kind === "upsert" ? upsertStatement(dialect, target, columns, keyColumns, part) : insertStatement(dialect, target, columns, part));
  }
  return { rows: rows.length, inserted: kind === "upsert" ? rows.length - updated : rows.length, updated, deleted, duplicatesDropped: plan.duplicatesDropped };
}

export async function performWrite(deps: WriteDeps, req: WriteRequest): Promise<WriteResult> {
  const { backend, policy, log, identity } = deps;
  const now = deps.now ?? Date.now;

  validateShape(req, policy);
  const target = resolveTarget(backend, req.table);
  const label = confirmationText(target);

  const decision = decideWrite(policy, { kind: req.kind, target, rows: req.rows.length });
  if (!decision.allowed) throw new WriteError(decision.reason, 403, { code: "not_allowed" });

  const info = await backend.describe(target);
  if (!info) throw new WriteError(`The table "${label}" doesn't exist. A pipeline writes to a table that is already there; it doesn't create one.`, 400, { code: "no_table" });
  if (info.kind !== "table") throw new WriteError(`"${label}" isn't an ordinary table (it is a view or another kind of object). A pipeline writes to tables.`, 400, { code: "not_a_table" });

  const { resolved: columns, unknown } = resolveColumns(backend.dialect, info, req.columns);
  if (unknown.length > 0) {
    throw new WriteError(
      `The table "${label}" has no column${unknown.length === 1 ? "" : "s"} named ${unknown.map((c) => `"${c}"`).join(", ")}. Its columns are ${info.columns.map((c) => c.name).join(", ")}.`,
      400,
      { code: "unknown_columns" },
    );
  }

  let rows = req.rows;
  let keyColumns: string[] = [];
  let duplicatesDropped = 0;
  if (req.kind === "upsert") {
    const askedKeys = req.keyColumns ?? [];
    if (askedKeys.length === 0) throw new WriteError("An upsert needs the key columns that say which rows are the same row.", 400, { code: "no_key" });
    const resolvedKeys = resolveColumns(backend.dialect, info, askedKeys);
    if (resolvedKeys.unknown.length > 0)
      throw new WriteError(
        `The key column${resolvedKeys.unknown.length === 1 ? "" : "s"} ${resolvedKeys.unknown.map((c) => `"${c}"`).join(", ")} ${resolvedKeys.unknown.length === 1 ? "isn't" : "aren't"} in the table.`,
        400,
        { code: "no_key" },
      );
    keyColumns = resolvedKeys.resolved;
    const missingFromRows = keyColumns.filter((key) => !columns.includes(key));
    if (missingFromRows.length > 0)
      throw new WriteError(
        `The key column${missingFromRows.length === 1 ? "" : "s"} ${missingFromRows.map((c) => `"${c}"`).join(", ")} ${missingFromRows.length === 1 ? "isn't" : "aren't"} in the rows being written.`,
        400,
        { code: "no_key" },
      );
    const unique = await backend.uniqueKeys(target);
    if (!unique.some((key) => sameSet(key, keyColumns))) {
      throw new WriteError(
        unique.length === 0
          ? `"${label}" has no primary key or unique index, so rows can't be matched by key. Add one, or append instead.`
          : `The key columns (${keyColumns.join(", ")}) aren't a primary key or unique index of "${label}", so matching rows by them would add duplicates instead of replacing. Its unique keys are: ${unique.map((key) => `(${key.join(", ")})`).join(", ")}.`,
        400,
        { code: "key_not_unique" },
      );
    }
    const keyIndexes = keyColumns.map((key) => columns.indexOf(key));
    const nullKeys = rows.filter((row) => keyIndexes.some((i) => row[i] === null)).length;
    if (nullKeys > 0)
      throw new WriteError(
        `${nullKeys.toLocaleString()} of the rows ${nullKeys === 1 ? "has" : "have"} no value in a key column, so ${nullKeys === 1 ? "it" : "they"} can't be matched to a row.`,
        400,
        { code: "null_key" },
      );
    // Two rows with one key in a single write would both try to become that row: the later one wins, as in the Upsert step.
    const byKey = new Map<string, Cell[]>();
    for (const row of rows) byKey.set(JSON.stringify(keyIndexes.map((i) => row[i])), row);
    duplicatesDropped = rows.length - byKey.size;
    rows = [...byKey.values()];
  }

  const fingerprint = fingerprintOf(identity, target, req.kind, columns, keyColumns, rows);
  const baseEntry = {
    userId: identity.userId,
    connectionId: identity.connectionId,
    table: label,
    kind: req.kind,
    mode: policy.mode,
    approval: req.approval?.kind ?? ("none" as const),
    fingerprint,
    rows: rows.length,
  };

  // A write that has been asked for before: say what happened rather than doing it again.
  if (!req.dryRun) {
    const earlier = await log.findWrite(identity.connectionId, req.writeId);
    if (earlier && earlier.status !== "failed") {
      if (earlier.fingerprint !== fingerprint) throw new WriteError("This write id was already used for different rows. Each write needs its own id.", 409, { code: "write_id_reused" });
      if (earlier.status === "applied" && earlier.counts) return { status: "applied", counts: earlier.counts, fingerprint, table: label, mode: policy.mode, replayed: true };
      throw new WriteError(
        "An earlier attempt at this write started but never reported back, so it isn't known whether it landed. Check the table before writing again. This write is not repeated automatically.",
        409,
        { code: "unknown_outcome" },
      );
    }
  }

  const plan = { dialect: backend.dialect, target, kind: req.kind, columns, keyColumns, rows, duplicatesDropped };

  if (req.dryRun) {
    const counts = await backend
      .transaction(false, (session) => runStatements(session, plan))
      .catch((err) => {
        throw new WriteError(`The preview failed: ${redactErrorMessage(err)}`, 400, { code: "database_error" });
      });
    await log.recordDryRun({ ...baseEntry, writeId: null, dryRun: true, status: "dryrun", counts, createdAt: now(), finishedAt: now() });
    return { status: "dryrun", counts, fingerprint, table: label, mode: policy.mode };
  }

  if (decision.requirement) {
    const dryRunSeen = req.approval?.kind === "dryrun" ? !!(await log.findDryRun(identity.userId, identity.connectionId, fingerprint, now() - DRY_RUN_VALID_MS)) : false;
    const problem = approvalProblem(decision.requirement, req.approval, { target, fingerprint, dryRunSeen });
    if (problem) throw new WriteError(problem, 409, { needs: decision.requirement, code: "approval_required", confirmationText: label });
  }

  const started = await log.start({ ...baseEntry, writeId: req.writeId, dryRun: false, status: "started", createdAt: now() });
  if (!started) throw new WriteError("This write is already running or was already done. Wait for it, or check the table.", 409, { code: "write_in_progress" });
  let counts: WriteCounts;
  try {
    counts = await backend.transaction(true, (session) => runStatements(session, plan));
  } catch (err) {
    const message = redactErrorMessage(err);
    await log.finish(identity.connectionId, req.writeId, { status: "failed", error: message.slice(0, 500), finishedAt: now() }).catch(() => {});
    throw new WriteError(`Nothing was written, the database refused it, and the transaction was rolled back: ${message}`, 400, { code: "database_error" });
  }
  // The rows are committed. If the log can't be told, the write stays "started" there, so a replay refuses rather than writing twice — the safe direction — and this reply is still the truth.
  await log.finish(identity.connectionId, req.writeId, { status: "applied", counts, finishedAt: now() }).catch(() => {});
  return { status: "applied", counts, fingerprint, table: label, mode: policy.mode };
}

export type { WriteLogEntry };
