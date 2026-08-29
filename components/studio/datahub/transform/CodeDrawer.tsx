"use client";

import type { CompileStepsResult } from "@/lib/dataHub/transform/compileSql";

// Read-only for M1 — the plan's "two-way: edit code ⇄ steps update" is explicitly M3 scope.
// Only the SQL tab is real: it's compileSteps()'s actual output, not a mock. There's no "Python"
// tab because no pandas codegen exists yet (lib/dataHub/transform/codegen/pandas.ts, per the
// plan, is still unbuilt) — showing one would be dead/fake UI.

export function CodeDrawer({ folding, sql }: { folding: CompileStepsResult; sql: string | null }) {
  return (
    <div className="flex flex-col gap-1 border-t border-studio-border">
      <div className="flex items-center gap-3 px-3 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">code</span>
        <span className="text-xs font-semibold text-primary">SQL</span>
        <div className="flex-1" />
        <span className="text-[10.5px] text-muted-foreground">
          {folding.blockedAtStepId
            ? `folded through step ${folding.foldedCount} · rest runs locally`
            : folding.foldedCount > 0
              ? `${folding.foldedCount} step${folding.foldedCount === 1 ? "" : "s"} folded`
              : "no steps yet"}
        </span>
      </div>
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all bg-muted/30 px-3 py-2 font-mono text-[11px] text-foreground/80">
        {sql ?? "-- not representable as SQL yet; running in JS"}
      </pre>
    </div>
  );
}
