"use client";

import { useMemo } from "react";
import { zipSync, strToU8 } from "fflate";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ScriptGenPanelProps {
  script: string;
  requirementsTxt: string;
  datasetCsv: string;
  datasetFileName: string;
  outputBaseName: string;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ScriptGenPanel({ script, requirementsTxt, datasetCsv, datasetFileName, outputBaseName }: ScriptGenPanelProps) {
  const lineCount = useMemo(() => script.split("\n").length, [script]);

  const handleDownload = () => {
    const zipped = zipSync({
      "finetune.py": strToU8(script),
      "requirements.txt": strToU8(requirementsTxt),
      [datasetFileName]: strToU8(datasetCsv),
    });
    downloadBlob(new Blob([zipped as BlobPart], { type: "application/zip" }), `${outputBaseName}.zip`);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {lineCount} lines · finetune.py + requirements.txt + {datasetFileName}
        </p>
        <Button size="sm" className="gap-1.5 text-xs" onClick={handleDownload}>
          <Download className="h-3.5 w-3.5" />
          Download .zip
        </Button>
      </div>
      <pre className="max-h-96 overflow-auto rounded-md border border-studio-border bg-studio-bg p-3 text-[11px] leading-relaxed">
        <code>{script}</code>
      </pre>
      <p className="text-[11px] text-muted-foreground">
        Run this on Colab, a local GPU, or any cloud notebook: <code>pip install -r requirements.txt &amp;&amp; python finetune.py</code>
      </p>
    </div>
  );
}
