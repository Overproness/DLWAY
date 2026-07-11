"use client";

import { FileText } from "lucide-react";

export function BinaryFilePreview({
  name,
  sizeLabel,
}: {
  name: string;
  sizeLabel: string;
}) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 gap-3">
      <FileText className="h-12 w-12 text-muted-foreground/30" />
      <p className="text-sm font-medium">{name}</p>
      <p className="text-xs">{sizeLabel} — Binary file</p>
      <p className="text-xs text-center max-w-xs">
        Use Python in the terminal to process this file:
        <br />
        <code className="bg-muted px-1 rounded">{`python -c "import numpy as np; d=np.load('${name}')"`}</code>
      </p>
    </div>
  );
}
