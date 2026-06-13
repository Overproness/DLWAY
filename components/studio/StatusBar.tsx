import { GitBranch, AlertCircle, AlertTriangle, CheckCircle } from "lucide-react";

interface StatusBarProps {
  line?: number;
  col?: number;
  language?: string;
  encoding?: string;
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

export function StatusBar({ line = 1, col = 1, language = "Python", encoding = "UTF-8" }: StatusBarProps) {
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
        <span>Ln {line}, Col {col}</span>
        <span>Spaces: 4</span>
        <span>{encoding}</span>
        <span>{language}</span>
        <span className="flex items-center gap-1">
          <CheckCircle className="h-3 w-3" /> Prettier
        </span>
      </div>
    </footer>
  );
}
