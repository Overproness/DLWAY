import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import type { AISettings } from "@/lib/account-store";
import type { DailyUsage } from "@/lib/copilot/types";

interface CostControlsCardProps {
  costTracking: AISettings["costTracking"];
  onUpdateCostTracking: <K extends keyof AISettings["costTracking"]>(key: K, value: AISettings["costTracking"][K]) => void;
  dailyUsage: DailyUsage;
  monthlyUsageUsd: number;
  onSave: () => void;
}

export const CostControlsCard = memo(function CostControlsCard({ costTracking, onUpdateCostTracking, dailyUsage, monthlyUsageUsd, onSave }: CostControlsCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Cost Controls</h3>
      </div>
      <div className="grid gap-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Daily budget (USD)</label>
            <input
              type="number"
              min={0}
              step={0.5}
              value={costTracking.dailyBudget ?? ""}
              onChange={(e) => onUpdateCostTracking("dailyBudget", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
              placeholder="Unlimited"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Monthly budget (USD)</label>
            <input
              type="number"
              min={0}
              step={1}
              value={costTracking.monthlyBudget ?? ""}
              onChange={(e) => onUpdateCostTracking("monthlyBudget", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
              placeholder="Unlimited"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
            Warning threshold ({costTracking.warningThreshold}%)
          </label>
          <Slider
            value={[costTracking.warningThreshold]}
            min={50}
            max={100}
            step={5}
            onValueChange={([v]) => onUpdateCostTracking("warningThreshold", v)}
            className="mt-2"
          />
        </div>
        <div className="rounded border border-studio-border bg-muted px-3 py-2 text-xs text-muted-foreground space-y-0.5">
          <p>Today: {dailyUsage.turns} turns, ${dailyUsage.estimatedCostUsd.toFixed(4)}</p>
          <p>This month: ${monthlyUsageUsd.toFixed(2)}</p>
        </div>
        <Button size="sm" className="h-8 text-xs justify-self-start" onClick={onSave}>
          Save Copilot Settings
        </Button>
      </div>
    </Card>
  );
});
