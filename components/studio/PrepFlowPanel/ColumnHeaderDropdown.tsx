"use client";
import { useMemo, useState } from "react";
import { ChevronDown, Filter, Wand2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover";
import { Input } from "../../ui/input";
import { Checkbox } from "../../ui/checkbox";
import { Button } from "../../ui/button";
import { ScrollArea } from "../../ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import { getDistinctValuesForColumn } from "../../../lib/ml/preprocessing/columnValues";
import { groupSimilarValues } from "../../../lib/ml/preprocessing/valueSimilarity";
import { quickApplyStep, findExistingChildStep } from "../../../lib/ml/preprocessing/graph/quickApply";

interface ColumnHeaderDropdownProps {
  df: DataFrame;
  columnName: string;
  /** Graph node whose resolved output `df` is currently displayed — filter/standardize actions
   *  chain a new (or update an existing) single-input step node immediately downstream of this
   *  node, mirroring how these actions used to append/update the linear pipeline in place. */
  nodeId: string;
}

/** Quality bar: valid vs. null split for the column, computed from the same distinct-value scan
 *  used for the checklist. There's no separate "invalid" concept in the DataFrame engine today
 *  (a value is either present or null) — so this shows valid/null only, not the three-way
 *  valid/null/invalid split PLAN 3.12 describes. */
function QualityBar({ validCount, nullCount }: { validCount: number; nullCount: number }) {
  const total = validCount + nullCount || 1;
  const validPct = Math.round((validCount / total) * 100);
  return (
    <div className="space-y-1">
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="bg-success" style={{ width: `${validPct}%` }} />
      </div>
      <p className="text-[10px] text-muted-foreground">{validPct}% valid · {100 - validPct}% null</p>
    </div>
  );
}

export function ColumnHeaderDropdown({ df, columnName, nodeId }: ColumnHeaderDropdownProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"filter" | "standardize">("filter");
  const [search, setSearch] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [renameTo, setRenameTo] = useState("");
  const [pendingMappings, setPendingMappings] = useState<{ fromValues: string[]; toValue: string }[]>([]);

  const result = useMemo(
    () => getDistinctValuesForColumn(df, columnName, { search, limit: 1000 }),
    [df, columnName, search],
  );
  const similarGroups = useMemo(
    () => (mode === "standardize" ? groupSimilarValues(result.entries.map((e) => e.value)) : []),
    [mode, result.entries],
  );
  const groupedIndex = useMemo(() => {
    const map = new Map<number, number>(); // entry index -> group index
    similarGroups.forEach((g, gi) => g.memberIndices.forEach((mi) => map.set(mi, gi)));
    return map;
  }, [similarGroups]);

  const toggleValue = (value: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (checked.size === result.entries.length) setChecked(new Set());
    else setChecked(new Set(result.entries.map((e) => e.value)));
  };

  const applyFilter = () => {
    if (checked.size === 0) return;
    const condition = { column: columnName, operator: "in_list" as const, value: [...checked].join(",") };
    quickApplyStep(nodeId, "filter-rows", { conditions: [condition], logic: "AND" }, `Filter ${columnName}`);
    setOpen(false);
    setChecked(new Set());
  };

  const addPendingMapping = () => {
    if (checked.size < 2 || !renameTo.trim()) return;
    setPendingMappings((prev) => [...prev, { fromValues: [...checked], toValue: renameTo.trim() }]);
    setChecked(new Set());
    setRenameTo("");
  };

  const applyAllMappings = () => {
    if (pendingMappings.length === 0) return;
    const existing = findExistingChildStep(nodeId, "standardize-values");
    const sameColumn = existing?.params.column === columnName ? existing : undefined;
    const prevMappings = (sameColumn?.params.mappings as { fromValues: string[]; toValue: string }[] | undefined) ?? [];
    quickApplyStep(
      nodeId,
      "standardize-values",
      { column: columnName, mappings: [...prevMappings, ...pendingMappings], unmappedBehavior: "leave_as_is" },
      `Standardize ${columnName}`,
    );
    setPendingMappings([]);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="ml-1 text-muted-foreground hover:text-foreground" title="Filter / standardize values">
          <ChevronDown className="h-3 w-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] p-3" align="start">
        <Tabs value={mode} onValueChange={(v) => setMode(v as "filter" | "standardize")}>
          <TabsList className="w-full">
            <TabsTrigger value="filter" className="flex-1 gap-1 text-xs"><Filter className="h-3 w-3" />Filter</TabsTrigger>
            <TabsTrigger value="standardize" className="flex-1 gap-1 text-xs"><Wand2 className="h-3 w-3" />Standardize</TabsTrigger>
          </TabsList>

          <div className="mt-2 space-y-2">
            <QualityBar validCount={result.validCount} nullCount={result.nullCount} />
            <Input
              className="h-7 text-xs"
              placeholder="Search values…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="flex items-center gap-1.5 text-xs">
              <Checkbox
                checked={result.entries.length > 0 && checked.size === result.entries.length}
                onCheckedChange={toggleSelectAll}
              />
              <span className="text-muted-foreground">Select all ({result.entries.length})</span>
            </div>
            <ScrollArea className="h-[180px] rounded border">
              <div className="p-1">
                {result.entries.map((entry, i) => {
                  const groupIndex = groupedIndex.get(i);
                  const isFirstInGroup = groupIndex != null &&
                    similarGroups[groupIndex].memberIndices[0] === i;
                  return (
                    <div key={entry.value}>
                      {isFirstInGroup && i > 0 && (
                        <div className="my-1 border-t border-dashed" title="These look similar" />
                      )}
                      <label className="flex items-center gap-1.5 rounded px-1 py-0.5 text-xs hover:bg-muted">
                        <Checkbox checked={checked.has(entry.value)} onCheckedChange={() => toggleValue(entry.value)} />
                        <span className="flex-1 truncate">{entry.value}</span>
                        <span className="text-muted-foreground">{entry.count}</span>
                      </label>
                    </div>
                  );
                })}
                {result.entries.length === 0 && (
                  <p className="p-2 text-xs text-muted-foreground">No values match.</p>
                )}
              </div>
            </ScrollArea>
            {result.limitHit && (
              <p className="text-[10px] text-warning">Limit of 1000 values reached, refine your search.</p>
            )}

            <TabsContent value="filter" className="m-0">
              <Button size="sm" className="w-full" disabled={checked.size === 0} onClick={applyFilter}>
                Apply filter ({checked.size} selected)
              </Button>
            </TabsContent>

            <TabsContent value="standardize" className="m-0 space-y-2">
              <div className="flex items-center gap-1.5">
                <Input
                  className="h-7 flex-1 text-xs"
                  placeholder="Rename selected to…"
                  value={renameTo}
                  onChange={(e) => setRenameTo(e.target.value)}
                />
                <Button size="sm" disabled={checked.size < 2 || !renameTo.trim()} onClick={addPendingMapping}>
                  Add
                </Button>
              </div>
              {pendingMappings.length > 0 && (
                <div className="space-y-1">
                  {pendingMappings.map((m, i) => (
                    <p key={i} className="text-[10px] text-muted-foreground">
                      {m.fromValues.length} value(s) → <span className="font-medium text-foreground">{m.toValue}</span>
                    </p>
                  ))}
                  <Button size="sm" className="w-full" onClick={applyAllMappings}>
                    Apply all ({pendingMappings.length} mapping{pendingMappings.length === 1 ? "" : "s"})
                  </Button>
                </div>
              )}
            </TabsContent>
          </div>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
