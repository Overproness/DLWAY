"use client";

import { Database } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PrepFlowEmptyStateProps {
  onOpenDataHub?: () => void;
}

export function PrepFlowEmptyState({ onOpenDataHub }: PrepFlowEmptyStateProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center text-muted-foreground">
      <Database className="h-12 w-12 opacity-30" />
      <div>
        <p className="text-sm font-medium text-foreground">No dataset loaded</p>
        <p className="mt-1 max-w-sm text-xs">
          Go to Data Hub and load a file or connect a database to start building a preprocessing pipeline.
        </p>
      </div>
      {onOpenDataHub && (
        <Button variant="outline" size="sm" onClick={onOpenDataHub}>
          Open Data Hub
        </Button>
      )}
    </div>
  );
}
