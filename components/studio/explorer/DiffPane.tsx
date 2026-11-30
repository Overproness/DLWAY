"use client";

// A file's changes since the last commit, shown where the editor is: the version at HEAD on the left
// (or above, inline), the working copy on the right. Opened from Source Control; read only.

import { useEffect, useRef, useState } from "react";
import { DiffEditor, type BeforeMount, type DiffOnMount } from "@monaco-editor/react";
import "@/lib/net/monacoLoader";
import { ExternalLink, Loader2, X } from "lucide-react";
import type { GitStatusCode } from "@/lib/git-service";
import { Segmented, HubButton } from "../datahub/ui/hub";
import { baseName, monacoLanguage, parentPath } from "./files";
import { FileIcon } from "./FileIcon";
import { GitLetter, GIT_LABEL, QuietIconButton } from "./ui";

export interface DiffState {
  path: string;
  status: GitStatusCode;
  original: string;
  modified: string;
}

export function DiffPane({
  diff,
  theme,
  fontSize,
  beforeMount,
  onOpenFile,
  onClose,
}: {
  diff: DiffState;
  theme: string;
  fontSize: number;
  beforeMount: BeforeMount;
  onOpenFile: (path: string) => void;
  onClose: () => void;
}) {
  const [layout, setLayout] = useState<"split" | "inline">("split");
  // @monaco-editor/react disposes a diff's models before its widget on unmount, which Monaco
  // reports as an error. The models are kept through the unmount and disposed just after it.
  const models = useRef<{ dispose: () => void }[]>([]);
  const onMount: DiffOnMount = (editor) => {
    const model = editor.getModel();
    models.current = model ? [model.original, model.modified] : [];
  };
  useEffect(() => {
    const held = models;
    return () => {
      window.setTimeout(() => held.current.forEach((model) => model.dispose()), 0);
    };
  }, []);
  const folder = parentPath(diff.path);
  const deleted = diff.status === "D";
  return (
    <section aria-label={`Changes in ${diff.path}`} className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-[38px] shrink-0 items-center gap-2 border-b border-border/70 bg-card/40 px-3">
        <GitLetter status={diff.status} />
        <FileIcon path={diff.path} />
        <span className="truncate text-[12.5px] font-medium text-foreground">{baseName(diff.path)}</span>
        {folder && <span className="truncate font-mono text-[10.5px] text-muted-foreground">{folder}</span>}
        <span className="hidden shrink-0 font-mono text-[10.5px] text-muted-foreground sm:inline">
          {GIT_LABEL[diff.status].toLowerCase()} · last commit ↔ working copy
        </span>
        <span className="flex-1" />
        <Segmented
          size="sm"
          value={layout}
          onChange={setLayout}
          options={[
            { value: "split", label: "Side by side" },
            { value: "inline", label: "Inline" },
          ]}
        />
        {!deleted && (
          <HubButton size="sm" variant="outline" onClick={() => onOpenFile(diff.path)}>
            <ExternalLink aria-hidden className="h-3 w-3" /> Open file
          </HubButton>
        )}
        <QuietIconButton label="Close the changes" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </QuietIconButton>
      </div>
      <div className="min-h-0 flex-1">
        <DiffEditor
          height="100%"
          original={diff.original}
          modified={diff.modified}
          language={monacoLanguage(diff.path)}
          theme={theme}
          beforeMount={beforeMount}
          onMount={onMount}
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          loading={
            <div className="flex h-full items-center justify-center gap-2 text-[12px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the changes…
            </div>
          }
          options={{
            readOnly: true,
            fontSize,
            minimap: { enabled: false },
            renderSideBySide: layout === "split",
            scrollBeyondLastLine: false,
            renderOverviewRuler: false,
          }}
        />
      </div>
    </section>
  );
}
