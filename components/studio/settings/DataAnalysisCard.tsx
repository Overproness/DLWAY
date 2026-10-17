import { memo } from "react";
import { Card } from "@/components/ui/card";
import type { EditorSettings } from "@/components/studio/StudioShell";
import { StdevBasisToggle } from "@/components/studio/datahub/StdevBasisToggle";

const MODES: { value: EditorSettings["edaMode"]; label: string; desc: string }[] = [
  { value: "off", label: "Off", desc: "Just the raw table, no analysis." },
  { value: "quick", label: "Quick", desc: "Compact per-column charts and key stats." },
  { value: "complete", label: "Complete", desc: "Full stats and larger charts per column." },
];

interface DataAnalysisCardProps {
  settings: EditorSettings;
  onSet: <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => void;
}

export const DataAnalysisCard = memo(function DataAnalysisCard({ settings, onSet }: DataAnalysisCardProps) {
  return (
    <Card className="p-6">
      <h3 className="text-sm font-semibold mb-1">Data Analysis</h3>
      <p className="text-xs text-muted-foreground mb-5">
        Controls the automatic Overview shown in the Data Hub when you load a dataset.
      </p>
      <div className="space-y-2">
        {MODES.map((m) => (
          <button
            key={m.value}
            onClick={() => onSet("edaMode", m.value)}
            className={`w-full flex items-start gap-3 p-3 rounded-lg border text-left transition-colors ${
              settings.edaMode === m.value
                ? "border-primary/50 bg-primary/5"
                : "border-border hover:border-primary/30 hover:bg-muted/50"
            }`}
          >
            <div
              className={`h-4 w-4 rounded-full border-2 mt-0.5 shrink-0 flex items-center justify-center ${
                settings.edaMode === m.value ? "border-primary" : "border-muted-foreground/40"
              }`}
            >
              {settings.edaMode === m.value && <div className="h-1.5 w-1.5 rounded-full bg-primary" />}
            </div>
            <div>
              <div className="text-xs font-medium">{m.label}</div>
              <div className="text-[11px] text-muted-foreground">{m.desc}</div>
            </div>
          </button>
        ))}
      </div>
      <div className="mt-5 border-t border-border pt-4">
        <StdevBasisToggle />
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          Which standard deviation a column&rsquo;s profile shows. Population divides by n (the rows are all the data; the default). Sample divides by n &minus; 1 (the rows stand for something larger), as
          Excel&rsquo;s STDEV.S and pandas do. It changes only the figure shown and exported; the outlier checks keep using the population figure.
        </p>
      </div>
    </Card>
  );
});
