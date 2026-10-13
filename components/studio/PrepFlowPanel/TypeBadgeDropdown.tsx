"use client";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Switch } from "../../ui/switch";
import { Button } from "../../ui/button";
import type { CellValue, ColumnType } from "../../../lib/ml/preprocessing/types";
import type { SemanticType } from "../../../lib/ml/preprocessing/columnSchema";
import { formatCellValue, DATE_FORMAT_OPTIONS, TIME_FORMAT_OPTIONS, type ColumnFormatKind, type ColumnFormatSpec } from "../../../lib/ml/preprocessing/columnFormat";
import { quickApplyStep, quickRemoveStep, findExistingChildStep } from "../../../lib/ml/preprocessing/graph/quickApply";
import { ColumnTypeIcon } from "./ColumnTypeIcon";

// Real cast targets — must match castType.ts's Params["columns"] value union. Semantic types
// (email/phone/currency/...) are shown for context only, not offered as cast targets, since
// they're a display hint layered on top of ColumnType rather than a real storage type.
const CAST_TARGETS: ColumnType[] = ["float64", "int64", "string", "boolean", "datetime"];

const FORMAT_KINDS: { value: ColumnFormatKind; label: string }[] = [
  { value: "text", label: "Plain (no format)" },
  { value: "number", label: "Number" },
  { value: "currency", label: "Currency" },
  { value: "percentage", label: "Percentage" },
  { value: "date", label: "Date" },
  { value: "time", label: "Time" },
  { value: "datetime", label: "Date & time" },
];

const DEFAULT_SPEC: ColumnFormatSpec = {
  kind: "number",
  currencySymbol: "$",
  decimalPlaces: 2,
  thousandsSeparator: true,
  percentageAlreadyScaled: false,
  dateFormat: "MM/DD/YYYY",
  timeFormat: "HH:mm",
};

interface TypeBadgeDropdownProps {
  columnName: string;
  type?: ColumnType;
  semanticType?: SemanticType;
  /** A non-null sample value from this column, used to render a live "12,345.60" style preview
   *  as the user edits the format spec — PowerBI-style. */
  sampleValue?: CellValue;
  /** Existing format spec for this column, if a format-column step already covers it — used to
   *  prefill the editor instead of starting from scratch. */
  currentFormat?: ColumnFormatSpec;
  /** Graph node whose resolved output is currently displayed — cast/format actions chain a new
   *  (or update an existing) single-input step node immediately downstream of this node. */
  nodeId: string;
}

/** Clickable type-icon badge (PLAN 3.6, plus PowerBI-style formatting): opens a dropdown with two
 *  tabs — "Cast type" (real storage-type conversion, creates/updates a cast-type step) and
 *  "Format" (a full inline editor for display-only currency/percentage/date/time/number
 *  formatting — decimals, currency symbol, custom date/time patterns, live preview — not just
 *  one-click presets, since format-column's params accept fully custom values). */
export function TypeBadgeDropdown({ columnName, type, semanticType, sampleValue, currentFormat, nodeId }: TypeBadgeDropdownProps) {
  const [open, setOpen] = useState(false);
  const [spec, setSpec] = useState<ColumnFormatSpec>(currentFormat ?? DEFAULT_SPEC);

  const handleOpenChange = (next: boolean) => {
    if (next) setSpec(currentFormat ?? DEFAULT_SPEC);
    setOpen(next);
  };

  const applyCast = (targetType: ColumnType) => {
    // cast-type's columns map is {targetType, onFailure} per column (PLAN 3.6's per-column
    // on-failure behavior) — this quick badge action always defaults onFailure to "null" for a
    // one-click cast; the full per-column on-failure table lives in the bespoke Type Cast node
    // panel once the graph canvas replaces this ledger-era action.
    const castSpec = { targetType, onFailure: "null" as const };
    const existing = findExistingChildStep(nodeId, "cast-type");
    const prevColumns = (existing?.params.columns as Record<string, unknown> | undefined) ?? {};
    quickApplyStep(nodeId, "cast-type", { columns: { ...prevColumns, [columnName]: castSpec } }, `Change type of ${columnName}`);
    setOpen(false);
  };

  const applyFormat = () => {
    const params = {
      column: columnName,
      formatKind: spec.kind,
      currencySymbol: spec.currencySymbol,
      decimalPlaces: spec.decimalPlaces,
      thousandsSeparator: spec.thousandsSeparator,
      percentageAlreadyScaled: spec.percentageAlreadyScaled,
      dateFormat: spec.dateFormat,
      timeFormat: spec.timeFormat,
    };
    quickApplyStep(nodeId, "format-column", params, `Format ${columnName}`);
    setOpen(false);
  };

  const clearFormat = () => {
    quickRemoveStep(nodeId, "format-column");
    setSpec(DEFAULT_SPEC);
    setOpen(false);
  };

  const preview = sampleValue != null ? formatCellValue(sampleValue, spec) : null;
  const existingFormatStep = findExistingChildStep(nodeId, "format-column");

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button type="button" className="hover:opacity-70">
          <ColumnTypeIcon type={type} semanticType={semanticType} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-2" align="start">
        {semanticType && (
          <p className="px-1 pb-1 text-[10px] text-muted-foreground">Detected: {semanticType}</p>
        )}
        <Tabs defaultValue="format">
          <TabsList className="w-full">
            <TabsTrigger value="cast" className="flex-1 text-xs">Cast type</TabsTrigger>
            <TabsTrigger value="format" className="flex-1 text-xs">Format</TabsTrigger>
          </TabsList>

          <TabsContent value="cast" className="mt-1 space-y-0.5">
            {CAST_TARGETS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => applyCast(t)}
                className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs hover:bg-muted ${t === type ? "font-medium" : ""}`}
              >
                <ColumnTypeIcon type={t} />
                {t}
              </button>
            ))}
          </TabsContent>

          <TabsContent value="format" className="mt-2 space-y-2">
            <div className="space-y-1">
              <Label className="text-[10px]">Format</Label>
              <Select value={spec.kind} onValueChange={(v) => setSpec((s) => ({ ...s, kind: v as ColumnFormatKind }))}>
                <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FORMAT_KINDS.map((k) => (
                    <SelectItem key={k.value} value={k.value} className="text-xs">{k.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {(spec.kind === "currency" || spec.kind === "number") && (
              <div className="flex items-end gap-2">
                {spec.kind === "currency" && (
                  <div className="space-y-1">
                    <Label className="text-[10px]">Symbol</Label>
                    <Input
                      className="h-7 w-14 text-xs"
                      value={spec.currencySymbol ?? "$"}
                      onChange={(e) => setSpec((s) => ({ ...s, currencySymbol: e.target.value }))}
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <Label className="text-[10px]">Decimals</Label>
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    className="h-7 w-16 text-xs"
                    value={spec.decimalPlaces ?? 2}
                    onChange={(e) => setSpec((s) => ({ ...s, decimalPlaces: Number(e.target.value) }))}
                  />
                </div>
                <label className="flex items-center gap-1 pb-1.5 text-[10px] text-muted-foreground">
                  <Switch
                    checked={spec.thousandsSeparator !== false}
                    onCheckedChange={(v) => setSpec((s) => ({ ...s, thousandsSeparator: v }))}
                    className="scale-75"
                  />
                  1,000s
                </label>
              </div>
            )}

            {spec.kind === "percentage" && (
              <div className="flex items-end gap-2">
                <div className="space-y-1">
                  <Label className="text-[10px]">Decimals</Label>
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    className="h-7 w-16 text-xs"
                    value={spec.decimalPlaces ?? 1}
                    onChange={(e) => setSpec((s) => ({ ...s, decimalPlaces: Number(e.target.value) }))}
                  />
                </div>
                <label className="flex items-center gap-1 pb-1.5 text-[10px] text-muted-foreground" title="On: 42 displays as 42%. Off: decided from the data, so 0.42 and 26.5 both come out right.">
                  <Switch
                    checked={spec.percentageAlreadyScaled ?? false}
                    onCheckedChange={(v) => setSpec((s) => ({ ...s, percentageAlreadyScaled: v }))}
                    className="scale-75"
                  />
                  Already ×100
                </label>
              </div>
            )}

            {(spec.kind === "date" || spec.kind === "datetime") && (
              <div className="space-y-1">
                <Label className="text-[10px]">Date pattern (custom OK)</Label>
                <Input
                  className="h-7 text-xs"
                  value={spec.dateFormat ?? "MM/DD/YYYY"}
                  onChange={(e) => setSpec((s) => ({ ...s, dateFormat: e.target.value }))}
                  placeholder="YYYY-MM-DD"
                />
                <div className="flex flex-wrap gap-1">
                  {DATE_FORMAT_OPTIONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSpec((s) => ({ ...s, dateFormat: preset }))}
                      className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(spec.kind === "time" || spec.kind === "datetime") && (
              <div className="space-y-1">
                <Label className="text-[10px]">Time pattern (custom OK)</Label>
                <Input
                  className="h-7 text-xs"
                  value={spec.timeFormat ?? "HH:mm"}
                  onChange={(e) => setSpec((s) => ({ ...s, timeFormat: e.target.value }))}
                  placeholder="hh:mm A"
                />
                <div className="flex flex-wrap gap-1">
                  {TIME_FORMAT_OPTIONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSpec((s) => ({ ...s, timeFormat: preset }))}
                      className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {preview != null && spec.kind !== "text" && (
              <p className="rounded bg-muted px-2 py-1 text-[10px] text-muted-foreground">
                Preview: <span className="font-mono text-foreground">{preview}</span>
              </p>
            )}

            <div className="flex gap-1.5 pt-1">
              <Button size="sm" className="h-7 flex-1 text-xs" onClick={applyFormat}>Apply</Button>
              {existingFormatStep && (
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={clearFormat}>Clear</Button>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
