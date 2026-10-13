// dashboard/ReferenceMarksEditor.tsx
// Tableau/Power BI-style reference line/band editor for the MarksPanel —
// add a constant/average/min/max line (with a "{value}" label template) or a
// shaded band between two computed stats.
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Plus, X } from "lucide-react";
import type { ReferenceLineSpec, ReferenceStatType } from "./chartGenerators/shared/referenceLines";

interface ReferenceMarksEditorProps {
  marks: ReferenceLineSpec[];
  onChange: (marks: ReferenceLineSpec[]) => void;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `ref-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const STAT_OPTIONS: ReferenceStatType[] = ["average", "median", "min", "max", "constant"];

function MarkEditor({ spec, onSave }: { spec: ReferenceLineSpec; onSave: (s: ReferenceLineSpec) => void }) {
  const [local, setLocal] = useState(spec);
  const set = (patch: Partial<ReferenceLineSpec>) => {
    const next = { ...local, ...patch };
    setLocal(next);
    onSave(next);
  };
  return (
    <div className="space-y-2 w-56">
      <div className="flex gap-1">
        {(["line", "band"] as const).map((k) => (
          <Button
            key={k}
            size="sm"
            variant={local.kind === k ? "default" : "outline"}
            className="h-6 text-[10px] flex-1 px-1"
            onClick={() => set({ kind: k })}
          >
            {k === "line" ? "Line" : "Band"}
          </Button>
        ))}
      </div>

      {local.kind === "line" ? (
        <>
          <select
            className="h-7 w-full text-xs rounded border border-studio-border bg-studio-bg px-1"
            value={local.type ?? "average"}
            onChange={(e) => set({ type: e.target.value as ReferenceStatType })}
          >
            {STAT_OPTIONS.map((s) => (
              <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </select>
          {local.type === "constant" && (
            <Input
              className="h-7 text-xs"
              type="number"
              placeholder="Value"
              value={local.value ?? ""}
              onChange={(e) => set({ value: Number(e.target.value) })}
            />
          )}
          <Input
            className="h-7 text-xs"
            placeholder='Label, e.g. "Avg: {value}"'
            value={local.label ?? ""}
            onChange={(e) => set({ label: e.target.value })}
          />
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              className="h-7 text-xs rounded border border-studio-border bg-studio-bg px-1"
              value={local.fromType ?? "min"}
              onChange={(e) => set({ fromType: e.target.value as ReferenceStatType })}
            >
              {STAT_OPTIONS.map((s) => (
                <option key={s} value={s}>From: {s}</option>
              ))}
            </select>
            <select
              className="h-7 text-xs rounded border border-studio-border bg-studio-bg px-1"
              value={local.toType ?? "average"}
              onChange={(e) => set({ toType: e.target.value as ReferenceStatType })}
            >
              {STAT_OPTIONS.map((s) => (
                <option key={s} value={s}>To: {s}</option>
              ))}
            </select>
          </div>
          <Input
            className="h-7 text-xs"
            placeholder="Band label"
            value={local.label ?? ""}
            onChange={(e) => set({ label: e.target.value })}
          />
        </>
      )}

      <Input
        className="h-7 text-xs font-mono"
        placeholder="#hex color (optional)"
        value={local.color ?? ""}
        onChange={(e) => set({ color: e.target.value || undefined })}
      />
    </div>
  );
}

export function ReferenceMarksEditor({ marks, onChange }: ReferenceMarksEditorProps) {
  const [openId, setOpenId] = useState<string | null>(null);

  const update = (id: string, updater: (s: ReferenceLineSpec) => ReferenceLineSpec) => {
    onChange(marks.map((m) => (m.id === id ? updater(m) : m)));
  };

  return (
    <div className="space-y-1.5">
      {marks.map((m) => (
        <Popover key={m.id} open={openId === m.id} onOpenChange={(o) => setOpenId(o ? m.id : null)}>
          <PopoverTrigger asChild>
            <Badge
              variant="outline"
              className="text-[10px] h-6 gap-1 cursor-pointer bg-accent/10 border-accent/30 text-accent w-full justify-start"
            >
              {m.kind === "band" ? `Band ${m.fromType ?? "min"}→${m.toType ?? "average"}` : `Line ${m.type ?? "average"}`}
              <X
                className="h-2.5 w-2.5 ml-auto cursor-pointer hover:text-destructive transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(marks.filter((x) => x.id !== m.id));
                }}
              />
            </Badge>
          </PopoverTrigger>
          <PopoverContent className="p-2" align="start">
            <MarkEditor spec={m} onSave={(s) => update(m.id, () => s)} />
          </PopoverContent>
        </Popover>
      ))}
      <Button
        size="sm"
        variant="outline"
        className="h-6 text-[10px] w-full gap-1"
        onClick={() => onChange([...marks, { id: newId(), kind: "line", type: "average", label: "{value}" }])}
      >
        <Plus className="h-3 w-3" /> Add reference line
      </Button>
    </div>
  );
}
