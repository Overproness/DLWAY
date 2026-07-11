import type { ColumnType } from "@/lib/ml/preprocessing/types";

const TYPE_ICONS: Record<ColumnType, string> = {
  float64: "#",
  int64: "Z",
  string: "T",
  boolean: "B",
  datetime: "t",
  text: "¶",
  mediaRef: "▣",
  geometry: "◇",
  json: "{}",
  unknown: "?",
};

export function ColumnTypeIcon({ type }: { type?: ColumnType }) {
  return (
    <span className="mr-1 font-mono text-[10px] text-muted-foreground">
      {TYPE_ICONS[type ?? "unknown"]}
    </span>
  );
}
