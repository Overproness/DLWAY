import { GitBranch, AlertCircle, AlertTriangle, CheckCircle, MinusCircle } from "lucide-react";

interface StatusBarProps {
  line?: number;
  col?: number;
  language?: string;
  encoding?: string;
  spaces?: number;
  /** Current git branch. Omit (no repo yet / not determined) to hide the segment. */
  branch?: string;
  errors?: number;
  warnings?: number;
  /** Whether the active language has a formatter registered and enabled. */
  formatterAvailable?: boolean;
}

const extToLang: Record<string, string> = {
  py: "Python",
  json: "JSON",
  csv: "CSV",
  txt: "Plain Text",
  md: "Markdown",
  js: "JavaScript",
  ts: "TypeScript",
  html: "HTML",
};

export function getLanguageFromFile(filename: string): string {
  const ext = filename.split(".").pop() || "";
  return extToLang[ext] || "Plain Text";
}

export function StatusBar({
  line = 1,
  col = 1,
  language = "Python",
  encoding = "UTF-8",
  spaces = 4,
  branch,
  errors = 0,
  warnings = 0,
  formatterAvailable = false,
}: StatusBarProps) {
  return (
    <footer className="h-9 bg-primary flex items-center justify-between px-4 text-primary-foreground text-sm shrink-0">
      <div className="flex items-center gap-5">
        {branch && (
          <span className="flex items-center gap-1.5">
            <GitBranch className="h-4 w-4" /> {branch}
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <AlertCircle className="h-4 w-4" /> {errors}
        </span>
        <span className="flex items-center gap-1.5">
          <AlertTriangle className="h-4 w-4" /> {warnings}
        </span>
      </div>
      <div className="flex items-center gap-5">
        <span>Ln {line}, Col {col}</span>
        <span>Spaces: {spaces}</span>
        <span>{encoding}</span>
        <span>{language}</span>
        <span className="flex items-center gap-1.5">
          {formatterAvailable ? (
            <>
              <CheckCircle className="h-4 w-4" /> Prettier
            </>
          ) : (
            <>
              <MinusCircle className="h-4 w-4 text-primary-foreground/50" />
              <span className="text-primary-foreground/50">No formatter</span>
            </>
          )}
        </span>
      </div>
    </footer>
  );
}
