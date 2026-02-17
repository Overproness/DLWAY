// Simple syntax highlighting tokenizer for Python and JSON

import { memo } from "react";

interface SyntaxHighlighterProps {
  code: string;
  language: string;
}

const PY_KEYWORDS = new Set([
  "import", "from", "def", "class", "return", "if", "elif", "else", "for", "while",
  "in", "not", "and", "or", "is", "with", "as", "try", "except", "finally", "raise",
  "yield", "pass", "break", "continue", "lambda", "global", "nonlocal", "assert",
  "del", "True", "False", "None", "async", "await", "print", "self", "super",
]);

const PY_BUILTINS = new Set([
  "range", "len", "int", "float", "str", "list", "dict", "tuple", "set",
  "enumerate", "zip", "map", "filter", "sorted", "reversed", "sum", "min", "max",
  "abs", "round", "type", "isinstance", "hasattr", "getattr", "setattr",
  "open", "input", "format",
]);

type TokenType = "keyword" | "builtin" | "string" | "comment" | "number" | "decorator" | "operator" | "punctuation" | "function" | "class" | "key" | "boolean" | "null" | "plain";

interface Token { text: string; type: TokenType; }

function tokenizePython(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  
  while (i < line.length) {
    // Whitespace
    if (line[i] === " " || line[i] === "\t") {
      let j = i;
      while (j < line.length && (line[j] === " " || line[j] === "\t")) j++;
      tokens.push({ text: line.substring(i, j), type: "plain" });
      i = j;
      continue;
    }

    // Comment
    if (line[i] === "#") {
      tokens.push({ text: line.substring(i), type: "comment" });
      break;
    }

    // Decorator
    if (line[i] === "@" && (i === 0 || /\s/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /\w/.test(line[j])) j++;
      tokens.push({ text: line.substring(i, j), type: "decorator" });
      i = j;
      continue;
    }

    // Strings (single, double, triple)
    if (line[i] === '"' || line[i] === "'") {
      const q = line[i];
      const triple = line.substring(i, i + 3) === q.repeat(3);
      const end = triple ? q.repeat(3) : q;
      const start = triple ? i + 3 : i + 1;
      let j = start;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) { j += 2; continue; }
        if (line.substring(j, j + end.length) === end) { j += end.length; break; }
        j++;
      }
      if (j >= line.length && !line.substring(start).includes(end)) j = line.length;
      tokens.push({ text: line.substring(i, j), type: "string" });
      i = j;
      continue;
    }

    // f-string prefix
    if ((line[i] === "f" || line[i] === "b" || line[i] === "r") && (line[i + 1] === '"' || line[i + 1] === "'")) {
      tokens.push({ text: line[i], type: "keyword" });
      i++;
      continue;
    }

    // Numbers
    if (/\d/.test(line[i]) || (line[i] === "." && i + 1 < line.length && /\d/.test(line[i + 1]))) {
      let j = i;
      while (j < line.length && /[\d._eExX]/.test(line[j])) j++;
      tokens.push({ text: line.substring(i, j), type: "number" });
      i = j;
      continue;
    }

    // Identifiers / keywords
    if (/[a-zA-Z_]/.test(line[i])) {
      let j = i;
      while (j < line.length && /\w/.test(line[j])) j++;
      const word = line.substring(i, j);
      
      // Check if it's a function call
      const nextChar = line[j] === " " ? line[j + 1] : line[j];
      
      if (PY_KEYWORDS.has(word)) {
        tokens.push({ text: word, type: "keyword" });
      } else if (PY_BUILTINS.has(word)) {
        tokens.push({ text: word, type: "builtin" });
      } else if (nextChar === "(") {
        // Check previous token for "def" or "class"
        const prevToken = tokens.filter(t => t.type !== "plain").pop();
        if (prevToken?.text === "def") {
          tokens.push({ text: word, type: "function" });
        } else if (prevToken?.text === "class") {
          tokens.push({ text: word, type: "class" });
        } else {
          tokens.push({ text: word, type: "builtin" });
        }
      } else {
        // Check previous token for "class"
        const prevToken = tokens.filter(t => t.type !== "plain").pop();
        if (prevToken?.text === "class") {
          tokens.push({ text: word, type: "class" });
        } else {
          tokens.push({ text: word, type: "plain" });
        }
      }
      i = j;
      continue;
    }

    // Operators
    if ("+-*/%=<>!&|^~".includes(line[i])) {
      let j = i + 1;
      if (j < line.length && "=<>".includes(line[j])) j++;
      tokens.push({ text: line.substring(i, j), type: "operator" });
      i = j;
      continue;
    }

    // Punctuation
    if ("()[]{}:;,.".includes(line[i])) {
      tokens.push({ text: line[i], type: "punctuation" });
      i++;
      continue;
    }

    tokens.push({ text: line[i], type: "plain" });
    i++;
  }

  return tokens;
}

function tokenizeJSON(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < line.length) {
    if (line[i] === " " || line[i] === "\t") {
      let j = i;
      while (j < line.length && (line[j] === " " || line[j] === "\t")) j++;
      tokens.push({ text: line.substring(i, j), type: "plain" });
      i = j;
      continue;
    }

    if (line[i] === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') {
        if (line[j] === "\\") j++;
        j++;
      }
      j = Math.min(j + 1, line.length);
      const text = line.substring(i, j);
      // Check if it's a key (followed by colon)
      const rest = line.substring(j).trimStart();
      tokens.push({ text, type: rest.startsWith(":") ? "key" : "string" });
      i = j;
      continue;
    }

    if (/\d/.test(line[i]) || (line[i] === "-" && i + 1 < line.length && /\d/.test(line[i + 1]))) {
      let j = i;
      if (line[j] === "-") j++;
      while (j < line.length && /[\d.eE+\-]/.test(line[j])) j++;
      tokens.push({ text: line.substring(i, j), type: "number" });
      i = j;
      continue;
    }

    if (line.substring(i, i + 4) === "true" || line.substring(i, i + 5) === "false") {
      const len = line[i] === "t" ? 4 : 5;
      tokens.push({ text: line.substring(i, i + len), type: "boolean" });
      i += len;
      continue;
    }

    if (line.substring(i, i + 4) === "null") {
      tokens.push({ text: "null", type: "null" });
      i += 4;
      continue;
    }

    if ("{}[]:,".includes(line[i])) {
      tokens.push({ text: line[i], type: "punctuation" });
      i++;
      continue;
    }

    tokens.push({ text: line[i], type: "plain" });
    i++;
  }

  return tokens;
}

const colorMap: Record<TokenType, string> = {
  keyword: "text-purple-400",
  builtin: "text-cyan-400",
  string: "text-green-400",
  comment: "text-stone-500 italic",
  number: "text-amber-400",
  decorator: "text-yellow-300",
  operator: "text-rose-400",
  punctuation: "text-muted-foreground",
  function: "text-blue-400",
  class: "text-emerald-400",
  key: "text-cyan-400",
  boolean: "text-amber-400",
  null: "text-amber-400",
  plain: "text-foreground",
};

export const SyntaxHighlighter = memo(function SyntaxHighlighter({ code, language }: SyntaxHighlighterProps) {
  const lines = code.split("\n");
  const lang = language.toLowerCase();

  return (
    <pre className="font-mono text-sm leading-6 whitespace-pre">
      {lines.map((line, i) => {
        const tokens = lang === "json" ? tokenizeJSON(line) :
                       (lang === "python" || lang === "py") ? tokenizePython(line) :
                       [{ text: line, type: "plain" as TokenType }];
        return (
          <div key={i}>
            {tokens.map((t, j) => (
              <span key={j} className={colorMap[t.type]}>{t.text}</span>
            ))}
            {line === "" && "\n"}
          </div>
        );
      })}
    </pre>
  );
});
