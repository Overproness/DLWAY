"use client";
import { useMemo } from "react";
import { Label } from "../../../../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../../ui/select";
import { Switch } from "../../../../ui/switch";
import { Slider } from "../../../../ui/slider";
import { RadioGroup, RadioGroupItem } from "../../../../ui/radio-group";
import { Input } from "../../../../ui/input";
import { KeyPairsField, type KeyPair } from "../../fields/KeyPairsField";
import type { JoinType, ConflictStrategy, FuzzyMethod } from "../../../../../lib/ml/preprocessing/transforms/combine/join";
import type { NodeFormProps } from "./types";

const JOIN_TYPES: { value: JoinType; label: string }[] = [
  { value: "inner", label: "Inner — only matching rows" },
  { value: "left", label: "Left — all left rows, matched right" },
  { value: "right", label: "Right — all right rows, matched left" },
  { value: "outer", label: "Outer — all rows from both" },
  { value: "anti_left", label: "Anti-left — left rows with no right match" },
  { value: "anti_right", label: "Anti-right — right rows with no left match" },
];

const CONFLICT_OPTIONS: { value: ConflictStrategy; label: string; description: string }[] = [
  { value: "suffix_both", label: "Suffix both", description: '"id" → "id_left" / "id_right"' },
  { value: "prefer_left", label: "Prefer left", description: "Drop the right column on collision" },
  { value: "prefer_right", label: "Prefer right", description: "Drop the left column on collision" },
  { value: "manual", label: "Manual rename", description: "Pick the name for each colliding column" },
];

/** Join config (PLAN §4.2): read-only left/right summary, join type, repeatable key-pair rows
 *  (delegates to the existing KeyPairsField, now schema-aware on both sides via
 *  inputSchema/inputSchemaRight), fuzzy match threshold + method, column-collision handling
 *  (including a manual rename table), and a live estimated row-count / %-change banner sourced
 *  from the panel's already-computed preview. */
export function JoinNodeForm({ draftParams, onChange, inputDfs, previewDf }: NodeFormProps) {
  const params = draftParams as {
    keyPairs?: KeyPair[];
    joinType?: JoinType;
    fuzzyMatch?: boolean;
    fuzzyThreshold?: number;
    fuzzyMethod?: FuzzyMethod;
    columnConflictResolution?: ConflictStrategy;
    manualRenames?: Record<string, string>;
  };
  const [leftDf, rightDf] = inputDfs;
  const fuzzyMethod = params.fuzzyMethod ?? "levenshtein";

  const set = (patch: Record<string, unknown>) => onChange({ ...draftParams, ...patch });

  const collidingNames = useMemo(() => {
    if (!leftDf || !rightDf) return [];
    const rightNames = new Set(rightDf.columns.map((c) => c.name));
    return leftDf.columns.map((c) => c.name).filter((name) => rightNames.has(name));
  }, [leftDf, rightDf]);

  const leftDelta = leftDf && previewDf && leftDf.rowCount > 0
    ? Math.round(((previewDf.rowCount - leftDf.rowCount) / leftDf.rowCount) * 1000) / 10
    : null;
  const rightDelta = rightDf && previewDf && rightDf.rowCount > 0
    ? Math.round(((previewDf.rowCount - rightDf.rowCount) / rightDf.rowCount) * 1000) / 10
    : null;
  const bigFanOut = (leftDelta != null && leftDelta > 50) || (rightDelta != null && rightDelta > 50);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded border border-studio-border p-2">
          <p className="font-medium text-muted-foreground">Left input</p>
          <p>{leftDf ? `${leftDf.rowCount.toLocaleString()} rows · ${leftDf.columns.length} cols` : "Not connected"}</p>
        </div>
        <div className="rounded border border-studio-border p-2">
          <p className="font-medium text-muted-foreground">Right input</p>
          <p>{rightDf ? `${rightDf.rowCount.toLocaleString()} rows · ${rightDf.columns.length} cols` : "Not connected"}</p>
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-xs font-medium">Join type</Label>
        <Select value={params.joinType ?? "inner"} onValueChange={(v) => set({ joinType: v as JoinType })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {JOIN_TYPES.map((t) => <SelectItem key={t.value} value={t.value} className="text-xs">{t.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs font-medium">Join keys{params.keyPairs?.length ? "" : " *"}</Label>
        <KeyPairsField value={params.keyPairs ?? []} onChange={(v) => set({ keyPairs: v })} />
      </div>

      <div className="space-y-2 rounded border border-studio-border p-2">
        <label className="flex items-center justify-between">
          <span className="text-xs font-medium">Fuzzy match keys</span>
          <Switch checked={params.fuzzyMatch ?? false} onCheckedChange={(v) => set({ fuzzyMatch: v })} />
        </label>
        {params.fuzzyMatch && (
          <>
            <Select value={fuzzyMethod} onValueChange={(v) => set({ fuzzyMethod: v as FuzzyMethod, fuzzyThreshold: v === "jaro_winkler" ? 0.85 : 2 })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="levenshtein" className="text-xs">Levenshtein (edit distance)</SelectItem>
                <SelectItem value="jaro_winkler" className="text-xs">Jaro-Winkler (similarity)</SelectItem>
              </SelectContent>
            </Select>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>{fuzzyMethod === "jaro_winkler" ? "Min similarity" : "Max edit distance"}</span>
                <span>{params.fuzzyThreshold ?? (fuzzyMethod === "jaro_winkler" ? 0.85 : 2)}</span>
              </div>
              <Slider
                min={0}
                max={fuzzyMethod === "jaro_winkler" ? 1 : 10}
                step={fuzzyMethod === "jaro_winkler" ? 0.01 : 1}
                value={[params.fuzzyThreshold ?? (fuzzyMethod === "jaro_winkler" ? 0.85 : 2)]}
                onValueChange={([v]) => set({ fuzzyThreshold: v })}
              />
            </div>
          </>
        )}
      </div>

      <div className="space-y-2">
        <Label className="text-xs font-medium">On column name conflict</Label>
        <RadioGroup
          value={params.columnConflictResolution ?? "suffix_both"}
          onValueChange={(v) => set({ columnConflictResolution: v as ConflictStrategy })}
          className="space-y-1.5"
        >
          {CONFLICT_OPTIONS.map((opt) => (
            <label key={opt.value} className="flex items-start gap-2 text-xs">
              <RadioGroupItem value={opt.value} className="mt-0.5" />
              <span>
                <span className="font-medium">{opt.label}</span>
                <span className="ml-1 text-muted-foreground">{opt.description}</span>
              </span>
            </label>
          ))}
        </RadioGroup>

        {params.columnConflictResolution === "manual" && (
          <div className="space-y-1 rounded border border-studio-border p-2">
            {collidingNames.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">No colliding column names between the two inputs.</p>
            ) : (
              collidingNames.map((name) => (
                <div key={name} className="grid grid-cols-2 gap-1.5">
                  {(["left", "right"] as const).map((side) => {
                    const key = `${name}_${side}`;
                    return (
                      <div key={key} className="flex items-center gap-1.5">
                        <span className="w-16 flex-shrink-0 truncate text-[11px] text-muted-foreground" title={key}>{key}</span>
                        <Input
                          className="h-7 flex-1 text-xs"
                          placeholder={key}
                          value={params.manualRenames?.[key] ?? ""}
                          onChange={(e) => set({ manualRenames: { ...params.manualRenames, [key]: e.target.value } })}
                        />
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {previewDf && (leftDelta != null || rightDelta != null) && (
        <p className={`rounded border px-2 py-1.5 text-xs ${bigFanOut ? "border-warning/40 bg-warning/10 text-warning" : "border-studio-border bg-muted/40 text-muted-foreground"}`}>
          Estimated result: <span className="font-medium text-foreground">{previewDf.rowCount.toLocaleString()} rows</span>
          {leftDelta != null && <> ({leftDelta >= 0 ? "+" : ""}{leftDelta}% vs left</>}
          {rightDelta != null && <>, {rightDelta >= 0 ? "+" : ""}{rightDelta}% vs right)</>}
          {bigFanOut && " — large fan-out, check for duplicate keys."}
        </p>
      )}
    </div>
  );
}
