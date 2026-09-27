"use client";

import { useMemo } from "react";
import { zipSync, strToU8 } from "fflate";
import { Download, FolderInput } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { applyFileChanges, openWorkspaceFile } from "@/lib/workspace-store";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";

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
  const remoteConfig = useRemoteRuntimeStore((state) => state.config);
  const remoteStatus = useRemoteRuntimeStore((state) => state.status);

  const handleDownload = () => {
    const zipped = zipSync({
      "finetune.py": strToU8(script),
      "requirements.txt": strToU8(requirementsTxt),
      [datasetFileName]: strToU8(datasetCsv),
    });
    downloadBlob(new Blob([zipped as BlobPart], { type: "application/zip" }), `${outputBaseName}.zip`);
  };

  const handleAddToProject = () => {
    const safeName = outputBaseName
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "finetune";
    const folder = `finetune/${safeName}`;
    const scriptPath = `${folder}/finetune.py`;
    const projectScript = script
      .replace(/^DATASET_PATH\s*=.*$/m, `DATASET_PATH = ${JSON.stringify(`${folder}/${datasetFileName}`)}`)
      .replace(/^OUTPUT_DIR\s*=.*$/m, `OUTPUT_DIR = ${JSON.stringify(`${folder}/output`)}`);

    applyFileChanges({
      [scriptPath]: projectScript,
      [`${folder}/requirements.txt`]: requirementsTxt,
      [`${folder}/${datasetFileName}`]: datasetCsv,
    });
    window.setTimeout(() => openWorkspaceFile(scriptPath), 80);
    toast.success("Fine-tuning bundle added to the project");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {lineCount} lines · finetune.py + requirements.txt + {datasetFileName}
        </p>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={handleAddToProject}>
            <FolderInput className="h-3.5 w-3.5" />
            Add to project
          </Button>
          <Button size="sm" className="gap-1.5 text-xs" onClick={handleDownload}>
            <Download className="h-3.5 w-3.5" />
            Download .zip
          </Button>
        </div>
      </div>
      <pre className="max-h-96 overflow-auto rounded-md border border-studio-border bg-studio-bg p-3 text-[11px] leading-relaxed">
        <code>{script}</code>
      </pre>
      <p className="text-[11px] text-muted-foreground">
        {remoteConfig
          ? `${remoteStatus === "ready" ? "Remote compute is ready." : "A remote runtime is attached but not ready."} Add the bundle to the project, install its requirements, then run finetune.py from the editor.`
          : <>Run this on Colab, a local GPU, or any cloud notebook: <code>pip install -r requirements.txt &amp;&amp; python finetune.py</code></>}
      </p>
    </div>
  );
}
