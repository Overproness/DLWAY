// Properties panel for selected builder node

import { memo } from "react";
import { getLayerDef, type FieldDef } from "./layerRegistry";
import { getLayerIcon } from "./layerIcons";
import type { BuilderNodeData, SharedDataset } from "./BuilderCanvas";
import type { LayerEstimate } from "./resourceEstimator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Settings2, Trash2, HelpCircle, Cpu } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface PropertiesPanelProps {
  node: BuilderNodeData;
  // Takes the node id explicitly (rather than being pre-bound per node at the
  // call site) so BuilderCanvas.tsx can pass its already-stable
  // updateNodeConfig/removeNodes callbacks straight through — an inline arrow
  // function rebuilt on every parent render would defeat this component's
  // own memo() below.
  onUpdateConfig: (id: string, key: string, value: string | number) => void;
  onDelete: (id: string) => void;
  layerEstimate?: LayerEstimate | null;
  /** Bound dataset — used only by the "output" node type to render a dataset-aware target-column
   *  dropdown (in place of the generic free-text field) and to infer a default task type. */
  sharedDataset?: SharedDataset | null;
  /** Target columns already claimed by other Output nodes on the canvas, so this node's dropdown
   *  doesn't offer the same column twice (still includes this node's own current value). */
  otherOutputTargets?: string[];
}

const LOSS_OPTIONS_BY_TASK_TYPE: Record<string, string[]> = {
  classification: ["categorical_crossentropy", "sparse_categorical_crossentropy"],
  binary: ["binary_crossentropy"],
  regression: ["mse", "mae", "huber"],
};

/** Exported for BuilderCanvas.tsx's "Add Output head(s)" auto-suggest banner, so both call sites
 *  agree on which loss a freshly-created Output node should default to. */
export const DEFAULT_LOSS_BY_TASK_TYPE: Record<string, string> = {
  classification: "categorical_crossentropy",
  binary: "binary_crossentropy",
  regression: "mse",
};

/** Guesses classification vs. binary vs. regression from the bound dataset's own values for this
 *  column — a convenience default only; the user can always override taskType/lossFn afterward.
 *  Exported for BuilderCanvas.tsx's auto-suggest banner (see DEFAULT_LOSS_BY_TASK_TYPE above). */
export function inferTaskType(sharedDataset: SharedDataset | null | undefined, column: string): string {
  const records = sharedDataset?.records;
  if (!records?.length || !column) return "classification";
  const values = records.map((r) => r[column]).filter((v) => v !== undefined && v !== null && v !== "");
  if (!values.length) return "classification";
  const uniqueCount = new Set(values.map(String)).size;
  if (uniqueCount === 2) return "binary";
  const allNumeric = values.every((v) => typeof v === "number" || (String(v).trim() !== "" && !isNaN(Number(v))));
  if (allNumeric && uniqueCount > Math.min(20, values.length * 0.5)) return "regression";
  return "classification";
}

export const PropertiesPanel = memo(function PropertiesPanel({
  node,
  onUpdateConfig,
  onDelete,
  layerEstimate,
  sharedDataset,
  otherOutputTargets,
}: PropertiesPanelProps) {
  const def = getLayerDef(node.type);
  if (!def) return null;
  const LayerIcon = getLayerIcon(def.type);

  const clamp = (field: FieldDef, val: number): number => {
    if (field.min !== undefined && val < field.min) return field.min;
    if (field.max !== undefined && val > field.max) return field.max;
    return val;
  };

  const isOutputNode = node.type === "output";
  const claimedByOthers = new Set((otherOutputTargets ?? []).filter((c) => c !== node.config.targetColumn));

  const handleTargetColumnChange = (column: string) => {
    onUpdateConfig(node.id, "targetColumn", column);
    const taskType = inferTaskType(sharedDataset, column);
    onUpdateConfig(node.id, "taskType", taskType);
    onUpdateConfig(node.id, "lossFn", DEFAULT_LOSS_BY_TASK_TYPE[taskType]);
  };

  const handleTaskTypeChange = (taskType: string) => {
    onUpdateConfig(node.id, "taskType", taskType);
    onUpdateConfig(node.id, "lossFn", DEFAULT_LOSS_BY_TASK_TYPE[taskType]);
  };

  return (
    <aside className="w-full h-full bg-studio-sidebar flex flex-col">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center gap-1.5">
        <Settings2 className="h-3.5 w-3.5" /> Properties
      </div>
      <ScrollArea className="flex-1 p-3">
        <div className="space-y-4">
          {/* Layer info */}
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Badge className={`text-xs gap-1 ${def.color}`}>
                <LayerIcon className="h-3 w-3" /> {def.label}
              </Badge>
            </div>
            <div className="flex items-start gap-1 mt-1.5">
              <p className="text-[10px] text-muted-foreground leading-relaxed">{def.description}</p>
              <Tooltip>
                <TooltipTrigger>
                  <HelpCircle className="h-3 w-3 text-muted-foreground/40 shrink-0 mt-0.5" />
                </TooltipTrigger>
                <TooltipContent side="left" className="text-xs max-w-48">
                  Inputs: {def.inputs} · Outputs: {def.outputs}<br />
                  Category: {def.category}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>

          {/* Fields */}
          {def.fields.map(field => {
            const value = node.config[field.key] ?? field.default;

            return (
              <div key={field.key}>
                <label className="text-[11px] text-muted-foreground mb-1.5 block">
                  {field.label}
                  {field.min !== undefined && field.max !== undefined && field.type === "number" && (
                    <span className="text-muted-foreground/40 ml-1">({field.min}–{field.max})</span>
                  )}
                </label>

                {isOutputNode && field.key === "targetColumn" ? (
                  sharedDataset?.headers?.length ? (
                    <Select value={String(value)} onValueChange={handleTargetColumnChange}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Choose a column" />
                      </SelectTrigger>
                      <SelectContent>
                        {sharedDataset.headers
                          .filter(h => !claimedByOthers.has(h))
                          .map(h => (
                            <SelectItem key={h} value={h}>{h}</SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      value={String(value)}
                      onChange={e => onUpdateConfig(node.id, field.key, e.target.value)}
                      placeholder="Column name (bind a dataset for a dropdown)"
                      className="h-8 text-xs bg-studio-bg border-studio-border"
                    />
                  )
                ) : isOutputNode && field.key === "taskType" ? (
                  <Select value={String(value)} onValueChange={handleTaskTypeChange}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {field.options?.map(opt => (
                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : isOutputNode && field.key === "lossFn" ? (
                  <Select value={String(value)} onValueChange={v => onUpdateConfig(node.id, field.key, v)}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(field.options ?? [])
                        .filter(opt =>
                          (LOSS_OPTIONS_BY_TASK_TYPE[String(node.config.taskType ?? "classification")] ?? [])
                            .includes(String(opt.value)),
                        )
                        .map(opt => (
                          <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                ) : field.type === "select" ? (
                  <Select value={String(value)} onValueChange={v => onUpdateConfig(node.id, field.key, v)}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {field.options?.map(opt => (
                        <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : field.type === "slider" ? (
                  <div className="space-y-1.5">
                    <Slider
                      value={[Number(value) * 100]}
                      max={(field.max || 1) * 100}
                      min={(field.min || 0) * 100}
                      step={(field.step || 0.05) * 100}
                      onValueChange={([v]) => onUpdateConfig(node.id, field.key, v / 100)}
                    />
                    <span className="text-[10px] text-muted-foreground">{Number(value).toFixed(2)}</span>
                  </div>
                ) : field.type === "number" ? (
                  <Input
                    type="number"
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={String(value)}
                    onChange={e => {
                      const v = e.target.value;
                      if (v === "" || v === "-") {
                        onUpdateConfig(node.id, field.key, v as any);
                      } else {
                        onUpdateConfig(node.id, field.key, Number(v));
                      }
                    }}
                    onBlur={() => {
                      const n = Number(value);
                      if (!isNaN(n)) {
                        onUpdateConfig(node.id, field.key, clamp(field, n));
                      } else {
                        onUpdateConfig(node.id, field.key, field.default);
                      }
                    }}
                    className="h-8 text-xs bg-studio-bg border-studio-border"
                  />
                ) : (
                  <Input
                    value={String(value)}
                    onChange={e => onUpdateConfig(node.id, field.key, e.target.value)}
                    className="h-8 text-xs bg-studio-bg border-studio-border"
                  />
                )}
              </div>
            );
          })}

          {/* Per-layer resource estimate */}
          {layerEstimate && (
            <div className="pt-3 border-t border-studio-border">
              <div className="flex items-center gap-1.5 mb-1.5">
                <Cpu className="h-3 w-3 text-muted-foreground" />
                <label className="text-[10px] text-muted-foreground/70 font-medium uppercase tracking-wider">Resource Estimate</label>
              </div>
              <div className="space-y-1 pl-4">
                <p className="text-[10px] text-muted-foreground">
                  Params: <span className="font-mono text-foreground">{layerEstimate.params.toLocaleString()}</span>
                </p>
                <p className="text-[10px] text-muted-foreground">
                  Output: <span className="font-mono text-foreground">[{layerEstimate.outputShape.join(", ")}]</span>
                </p>
              </div>
            </div>
          )}

          {/* Position */}
          <div className="pt-3 border-t border-studio-border">
            <label className="text-[10px] text-muted-foreground/50 block mb-1">Position</label>
            <p className="text-[10px] text-muted-foreground">x: {Math.round(node.x)} · y: {Math.round(node.y)}</p>
          </div>

          {/* Delete */}
          <div className="pt-3 border-t border-studio-border">
            <Button
              variant="destructive"
              size="sm"
              className="w-full text-xs gap-1.5"
              onClick={() => onDelete(node.id)}
            >
              <Trash2 className="h-3 w-3" /> Remove Node
            </Button>
          </div>
        </div>
      </ScrollArea>
    </aside>
  );
});
