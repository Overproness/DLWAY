"use client";
import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import { columnStatsCached, dataFrameEmptyTotals, emptyCounts, formatStat, isNumberType, type ColumnStats } from "../../../lib/ml/preprocessing/columnStats";
import { stdevOf } from "../../../lib/dataHub/profile/stdev";
import { StdevBasisToggle, useStdevBasis } from "../datahub/StdevBasisToggle";
import { ColumnTypeIcon } from "./ColumnTypeIcon";

const SEARCH_ABOVE = 8;
const ROWS_SHOWN = 60;
const LIST_STATS_MAX_ROWS = 200_000;

/** What the data holds right now, one row per column, for the step being configured: the empty cells, and for a number column its median and mean. A row opens to the whole picture
 *  (spread chart, quartiles, most common values). Without it a person choosing "fill with the mean" has to leave PrepFlow to find out what the mean is. */
export function ColumnStatsPanel({ df, defaultOpen = false, title = "Data going into this step" }: { df: DataFrame; defaultOpen?: boolean; title?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const totals = useMemo(() => dataFrameEmptyTotals(df), [df]);
  return (
    <div className="rounded-md border" data-testid="column-stats-panel">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-start gap-1.5 px-2.5 py-2 text-left text-xs">
        <ChevronRight className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{title}</span>
          <span className="text-muted-foreground">
            {df.rowCount.toLocaleString()} rows × {df.columns.length} columns
            {totals.cells > 0 ? ` · ${totals.cells.toLocaleString()} empty cell${totals.cells === 1 ? "" : "s"} in ${totals.columns} column${totals.columns === 1 ? "" : "s"}` : " · no empty cells"}
          </span>
        </span>
      </button>
      {open && <StatsList df={df} />}
    </div>
  );
}

function StatsList({ df }: { df: DataFrame }) {
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const [openName, setOpenName] = useState<string | null>(null);
  const needle = search.trim().toLowerCase();
  const matching = useMemo(() => (needle ? df.columns.filter((c) => c.name.toLowerCase().includes(needle)) : df.columns), [df, needle]);
  const shown = all || needle ? matching : matching.slice(0, ROWS_SHOWN);
  return (
    <div className="flex flex-col gap-1 border-t px-2 py-2">
      {df.columns.length > SEARCH_ABOVE && (
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search columns…"
          aria-label="Search the columns' statistics"
          className="mb-1 h-7 w-full rounded-md border bg-background px-2 text-xs outline-none focus:border-primary/60"
        />
      )}
      <div className="flex max-h-72 flex-col overflow-y-auto">
        {shown.map((column) => (
          <StatsRow key={column.name} column={column} expanded={openName === column.name} onToggle={() => setOpenName(openName === column.name ? null : column.name)} />
        ))}
        {matching.length === 0 && <span className="px-1 py-1 text-xs text-muted-foreground">No column matches “{search}”.</span>}
        {!all && !needle && matching.length > ROWS_SHOWN && (
          <button type="button" className="px-1 py-1.5 text-left text-xs text-primary hover:underline" onClick={() => setAll(true)}>
            Show all {matching.length} columns
          </button>
        )}
      </div>
    </div>
  );
}

function StatsRow({ column, expanded, onToggle }: { column: DataFrame["columns"][number]; expanded: boolean; onToggle: () => void }) {
  // The cheap counts are shown for every row; the sorted statistics only for a number column's own line, and the full picture only once opened. A very long column is sorted only when
  // it is opened: sorting every number column of a million rows at once would freeze the sheet.
  const counts = useMemo(() => emptyCounts(column), [column]);
  const stats = useMemo(() => (expanded || (isNumberType(column.type) && column.values.length <= LIST_STATS_MAX_ROWS) ? columnStatsCached(column) : null), [column, expanded]);
  return (
    <div className="border-b border-border/50 last:border-b-0">
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex w-full items-center gap-2 px-1 py-1.5 text-left text-xs hover:bg-muted/40">
        <ChevronRight className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-90" : ""}`} />
        <span className="flex min-w-0 shrink items-center">
          <ColumnTypeIcon type={column.type} />
          <span className="truncate font-medium" title={column.name}>
            {column.name}
          </span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
          {stats?.numeric && (
            <span className="tabular-nums" title="median · mean">
              median {formatStat(stats.numeric.median)} · mean {formatStat(stats.numeric.mean)}
            </span>
          )}
          {counts.empty > 0 ? <span className="rounded bg-warning/15 px-1.5 py-px text-warning">{counts.empty.toLocaleString()} empty</span> : <span className="text-muted-foreground/60">complete</span>}
        </span>
      </button>
      {expanded && stats && <ColumnDetail stats={stats} />}
    </div>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <span className="flex min-w-0 flex-col rounded border px-2 py-1" title={hint}>
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="truncate font-mono text-xs tabular-nums">{value}</span>
    </span>
  );
}

/** One column's full picture: the chart of how its values are spread, the numbers, the most common values, and anything about its empty cells worth knowing. */
export function ColumnDetail({ stats }: { stats: ColumnStats }) {
  const basis = useStdevBasis();
  const numeric = stats.numeric;
  const peak = numeric ? Math.max(...numeric.histogram.map((b) => b.count), 1) : 1;
  const std = numeric ? stdevOf({ std: numeric.std, n: numeric.n }, basis) : null;
  const filled = stats.rows - stats.empty;
  return (
    <div className="flex flex-col gap-2 px-2 pb-2 pl-6">
      {numeric && (
        <div>
          <div className="flex h-12 items-end gap-0.5 rounded border bg-muted/30 px-1.5 pb-1 pt-1.5" role="img" aria-label={`How the values of ${stats.name} are spread`}>
            {numeric.histogram.map((bin, i) => (
              <span
                key={i}
                title={`${formatStat(bin.from)} to ${formatStat(bin.to)}: ${bin.count.toLocaleString()} value${bin.count === 1 ? "" : "s"}`}
                className="flex-1 rounded-t-[2px] bg-primary/70"
                style={{ height: `${Math.max((bin.count / peak) * 100, bin.count > 0 ? 4 : 0)}%` }}
              />
            ))}
          </div>
          <div className="mt-0.5 flex justify-between px-1 font-mono text-[10px] text-muted-foreground">
            <span>{formatStat(numeric.min)}</span>
            <span>{formatStat(numeric.max)}</span>
          </div>
        </div>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        {numeric && (
          <>
            <Fact label="min" value={formatStat(numeric.min)} />
            <Fact label="median" value={formatStat(numeric.median)} hint="The middle value: half the values are below it. Not pulled by a few very large or small ones." />
            <Fact label="max" value={formatStat(numeric.max)} />
            <Fact label="25%" value={formatStat(numeric.q1)} hint="A quarter of the values are below this." />
            <Fact label="mean" value={formatStat(numeric.mean)} hint="The average. Pulled toward a few very large or small values." />
            <Fact label="75%" value={formatStat(numeric.q3)} hint="Three quarters of the values are below this." />
            <Fact label={basis === "sample" ? "std (sample)" : "std"} value={std === null ? "n/a" : formatStat(std)} hint="How far values typically sit from the mean." />
          </>
        )}
        <Fact label="unique" value={stats.distinct.toLocaleString()} />
        <Fact label="empty" value={`${stats.empty.toLocaleString()}${stats.rows > 0 ? ` (${((stats.empty / stats.rows) * 100).toFixed(stats.empty > 0 && stats.empty / stats.rows < 0.001 ? 2 : 1)}%)` : ""}`} hint="Cells with no value." />
        {!numeric && stats.mode && <Fact label="most common" value={String(stats.mode.value)} hint={`${stats.mode.count.toLocaleString()} of ${filled.toLocaleString()} filled cells`} />}
      </div>
      {numeric && stats.mode && <p className="text-[11px] text-muted-foreground">Most common value: <span className="font-mono text-foreground/80">{formatStat(stats.mode.value as number)}</span> ({stats.mode.count.toLocaleString()} cells)</p>}
      {!numeric && stats.top.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Most common values</span>
          {stats.top.map((t) => (
            <span key={t.value} className="flex items-center gap-2 text-[11px]">
              <span className="min-w-0 flex-1 truncate font-mono" title={t.value}>
                {t.value === "" ? "(nothing)" : t.value}
              </span>
              <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-primary/70" style={{ width: `${filled > 0 ? (t.count / filled) * 100 : 0}%` }} />
              </span>
              <span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">{t.count.toLocaleString()}</span>
            </span>
          ))}
        </div>
      )}
      {stats.blank > 0 && (
        <p className="rounded border border-warning/40 bg-warning/10 px-2 py-1 text-[11px] text-warning">
          {stats.blank.toLocaleString()} cell{stats.blank === 1 ? " holds" : "s hold"} only spaces. {stats.blank === 1 ? "It is" : "They are"} text, not empty, so filling empty cells skips {stats.blank === 1 ? "it" : "them"}. Data type can turn {stats.blank === 1 ? "it" : "them"} into empty cells (and the column into numbers).
        </p>
      )}
      {numeric && <StdevBasisToggle className="self-start" />}
    </div>
  );
}
