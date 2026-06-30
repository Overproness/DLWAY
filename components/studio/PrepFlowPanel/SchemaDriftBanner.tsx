"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SchemaDriftReport } from "@/lib/ml/preprocessing/columnSchema";

interface SchemaDriftBannerProps {
  report: SchemaDriftReport;
  staleCount: number;
  onDismiss: () => void;
  onRun: () => void;
}

export function SchemaDriftBanner({ report, staleCount, onDismiss, onRun }: SchemaDriftBannerProps) {
  if (!report.hasDrift) return null;

  return (
    <div className="mx-3 mt-3 flex items-start gap-2 rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1 space-y-1">
        <p className="font-medium">Dataset schema changed</p>
        {report.removedColumns.length > 0 && (
          <p className="text-xs">Removed columns: <strong>{report.removedColumns.join(", ")}</strong></p>
        )}
        {report.typeChangedColumns.length > 0 && (
          <p className="text-xs">
            Type changes: {report.typeChangedColumns.map((column) => `${column.name} (${column.was} to ${column.now})`).join(", ")}
          </p>
        )}
        {staleCount > 0 && (
          <p className="text-xs">{staleCount} step{staleCount === 1 ? "" : "s"} marked stale.</p>
        )}
      </div>
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
      <Button size="sm" variant="outline" onClick={onRun}>
        Re-run Pipeline
      </Button>
    </div>
  );
}
