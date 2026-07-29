import { memo } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import type { GitStatusCode } from "@/lib/git-service";

const STATUS_COLORS: Record<GitStatusCode, string> = {
  M: "text-warning",
  A: "text-success",
  D: "text-red-400",
  U: "text-blue-400",
};

export interface DiffState {
  path: string;
  status: GitStatusCode;
  original: string;
  modified: string;
}

interface DiffViewerOverlayProps {
  diff: DiffState;
  monacoTheme: "vs-dark" | "light";
  onClose: () => void;
}

function languageForPath(path: string): string {
  if (path.endsWith(".py")) return "python";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".ts") || path.endsWith(".tsx")) return "typescript";
  if (path.endsWith(".js") || path.endsWith(".jsx")) return "javascript";
  if (path.endsWith(".md")) return "markdown";
  if (path.endsWith(".css")) return "css";
  return "plaintext";
}

/** Full-tab diff overlay — memoized and mounted only while `diff` is set, so the (fairly heavy)
 *  Monaco DiffEditor never re-renders due to unrelated state (commit message, branch list, etc.)
 *  changing elsewhere in the panel. */
export const DiffViewerOverlay = memo(function DiffViewerOverlay({ diff, monacoTheme, onClose }: DiffViewerOverlayProps) {
  return (
    <div className="absolute inset-0 z-50 bg-studio-bg flex flex-col">
      <div className="flex items-center justify-between px-3 py-2 border-b border-studio-border bg-studio-panel shrink-0">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`text-xs font-bold shrink-0 ${STATUS_COLORS[diff.status]}`}>{diff.status}</span>
          <span className="text-xs text-foreground font-medium truncate">{diff.path}</span>
          <span className="text-[10px] text-muted-foreground shrink-0">HEAD ↔ working tree</span>
        </div>
        <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="flex-1 overflow-hidden">
        <DiffEditor
          height="100%"
          original={diff.original}
          modified={diff.modified}
          language={languageForPath(diff.path)}
          theme={monacoTheme}
          options={{
            readOnly: true,
            fontSize: 12,
            minimap: { enabled: false },
            renderSideBySide: true,
            automaticLayout: true,
          }}
        />
      </div>
    </div>
  );
});
