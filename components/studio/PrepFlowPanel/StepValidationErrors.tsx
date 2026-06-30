"use client";

import { AlertCircle, AlertTriangle } from "lucide-react";
import type { StepValidationIssue } from "@/lib/ml/preprocessing/types";

export function StepValidationErrors({ issues }: { issues: StepValidationIssue[] }) {
  if (!issues.length) return null;

  return (
    <div className="mb-3 space-y-1">
      {issues.map((issue, index) => {
        const Icon = issue.severity === "error" ? AlertCircle : AlertTriangle;
        return (
          <div
            key={`${issue.message}-${index}`}
            className={issue.severity === "error" ? "flex items-start gap-1.5 text-xs text-red-600" : "flex items-start gap-1.5 text-xs text-yellow-700"}
          >
            <Icon className="mt-0.5 h-3 w-3 shrink-0" />
            <span>{issue.message}</span>
          </div>
        );
      })}
    </div>
  );
}
