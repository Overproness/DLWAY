import { GitBranch, AlertCircle, AlertTriangle, CheckCircle } from "lucide-react";

export function StatusBar() {
  return (
    <footer className="h-6 bg-primary flex items-center justify-between px-3 text-primary-foreground text-[11px] shrink-0">
      <div className="flex items-center gap-4">
        <span className="flex items-center gap-1">
          <GitBranch className="h-3 w-3" /> main
        </span>
        <span className="flex items-center gap-1">
          <AlertCircle className="h-3 w-3" /> 0
        </span>
        <span className="flex items-center gap-1">
          <AlertTriangle className="h-3 w-3" /> 0
        </span>
      </div>
      <div className="flex items-center gap-4">
        <span>Ln 24, Col 1</span>
        <span>Spaces: 4</span>
        <span>UTF-8</span>
        <span>Python</span>
        <span className="flex items-center gap-1">
          <CheckCircle className="h-3 w-3" /> Prettier
        </span>
      </div>
    </footer>
  );
}
