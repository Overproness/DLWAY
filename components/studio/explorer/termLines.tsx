// How a line of terminal or run output is drawn. Lines are plain text from the runtimes; the tone
// comes from what a line is (a command, a traceback, an install, a REPL prompt), and ordinary
// output has its numbers, strings and Python constants picked out.

import type { ReactNode } from "react";

/** The prompt markers the terminal logic keeps at the end of its lines. They are drawn by the input
 *  row, not as lines. */
export const PROMPT_LINE = "$ _";
const REPL_MARKERS = new Set([">>>", "..."]);

/** The lines to draw: the terminal's lines without its prompt markers. */
export function visibleTerminalLines(lines: string[]): { line: string; index: number }[] {
  const shown: { line: string; index: number }[] = [];
  lines.forEach((line, index) => {
    if (line === PROMPT_LINE) return;
    if (index === lines.length - 1 && REPL_MARKERS.has(line)) return;
    shown.push({ line, index });
  });
  return shown;
}

const PYTHON_ERROR = /^(TypeError|ValueError|SyntaxError|NameError|AttributeError|IndexError|KeyError|RuntimeError|ZeroDivisionError|Exception|ModuleNotFoundError|ImportError|OSError|FileNotFoundError|IndentationError|AssertionError|NotImplementedError):/;

export function isErrorLine(line: string): boolean {
  if (line.includes("Stopped by user")) return false;
  return line.startsWith("Traceback") || PYTHON_ERROR.test(line) || line.startsWith("[error]") || /^(?:Uncaught\s+)?[A-Za-z]*(?:Error|Exception): /.test(line);
}

export function lineTone(line: string): string {
  if (line.startsWith("$ ")) return "text-foreground font-medium";
  if (line.startsWith(">>> ") || line === ">>>") return "text-hub-success";
  if (line.startsWith("... ") || line === "...") return "text-hub-warn";
  if (isErrorLine(line) || line.includes("Error:")) return "text-hub-danger";
  if (/^\s+File "/.test(line) || /^\s+\^+/.test(line)) return "text-hub-danger/75";
  if (line.includes("Stopped by user")) return "text-hub-warn";
  if (line.includes("Python 3.") || line.startsWith('Type "help"') || line.startsWith("Python (remote")) return "italic text-muted-foreground";
  if (line.includes("✓") || line.includes("Training complete") || line.startsWith("Successfully installed")) return "text-hub-success";
  if (/^\s*\[warn\]/i.test(line)) return "text-hub-warn";
  if (line.startsWith("[info]") || line.startsWith("[image]")) return "text-primary";
  if (line.startsWith("  + ")) return "text-hub-success";
  if (/^─── |^--- |^■ /.test(line)) return "text-muted-foreground";
  return "text-foreground/80";
}

/** Ordinary output with its literals picked out: strings, numbers, True/False/None. */
function colorize(line: string): ReactNode {
  const tokens: { text: string; className: string }[] = [];
  let rest = line;
  while (rest.length > 0) {
    const string = rest.match(/^('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/);
    if (string) {
      tokens.push({ text: string[0], className: "text-hub-success" });
      rest = rest.slice(string[0].length);
      continue;
    }
    const number = rest.match(/^-?(?:0x[\da-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?)/);
    if (number) {
      tokens.push({ text: number[0], className: "text-primary" });
      rest = rest.slice(number[0].length);
      continue;
    }
    const constant = rest.match(/^(True|False|None|true|false|null|undefined|NaN)\b/);
    if (constant) {
      tokens.push({ text: constant[0], className: "text-accent" });
      rest = rest.slice(constant[0].length);
      continue;
    }
    // Words are passed through whole, so a number inside a name (conv2d) is not picked out.
    const word = rest.match(/^[A-Za-z_][\w]*/);
    if (word) {
      tokens.push({ text: word[0], className: "" });
      rest = rest.slice(word[0].length);
      continue;
    }
    tokens.push({ text: rest[0], className: "[]{}()".includes(rest[0]) ? "text-muted-foreground" : "" });
    rest = rest.slice(1);
  }
  return tokens.map((token, index) =>
    token.className ? (
      <span key={index} className={token.className}>
        {token.text}
      </span>
    ) : (
      token.text
    ),
  );
}

/** One line, toned, with ordinary output tokenized. */
export function renderLine(line: string): ReactNode {
  if (line === "") return " ";
  const tone = lineTone(line);
  if (tone !== "text-foreground/80") return line;
  return colorize(line);
}
