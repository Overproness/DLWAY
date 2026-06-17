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
    <footer className="h-9 bg-primary flex items-center justify-between px-4 text-primary-foreground text-sm shrink-0">
      <div className="flex items-center gap-5">
        <span className="flex items-center gap-1.5">
          <GitBranch className="h-4 w-4" /> main
        </span>
        <span className="flex items-center gap-1.5">
          <AlertCircle className="h-4 w-4" /> 0
        </span>
        <span className="flex items-center gap-1.5">
          <AlertTriangle className="h-4 w-4" /> 0
        </span>
      </div>
      <div className="flex items-center gap-5">
        <span>Ln {line}, Col {col}</span>
        <span>Spaces: 4</span>
        <span>{encoding}</span>
        <span>{language}</span>
        <span className="flex items-center gap-1.5">
          <CheckCircle className="h-4 w-4" /> Prettier
        </span>
      </div>
    </footer>
  );
}
