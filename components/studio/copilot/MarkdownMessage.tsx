import { memo, type ReactNode } from "react";
import { CornerDownLeft } from "lucide-react";
import { CopyButton } from "../research/kit";

// Renders `**bold**` and `` `inline code` `` as actual React elements rather
// than HTML strings — assistant messages can contain text pulled from tool
// output (web_fetch/web_search results, file contents, etc.), so anything
// that goes through dangerouslySetInnerHTML here is a stored-XSS sink. React
// escapes text children by default, so building elements directly instead of
// interpolating HTML closes that off without needing a sanitizer.
function renderBoldSegments(text: string, keyPrefix: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((segment, i) => {
    if (segment.startsWith("**") && segment.endsWith("**") && segment.length >= 4) {
      return (
        <strong key={`${keyPrefix}-b-${i}`} className="font-semibold text-foreground">
          {segment.slice(2, -2)}
        </strong>
      );
    }
    return segment ? <span key={`${keyPrefix}-t-${i}`}>{segment}</span> : null;
  });
}

/** A fenced block: its language, Copy, and — in chat — Insert at cursor. */
function CodeBlock({ code, language, onInsert }: { code: string; language: string | null; onInsert?: (code: string) => void }) {
  return (
    <div className="overflow-hidden rounded-[9px] border border-border bg-foreground/[0.03]">
      <div className="flex h-7 items-center gap-1 border-b border-border/70 pl-2.5 pr-1">
        <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground/80">{language || "code"}</span>
        <span className="flex-1" />
        {onInsert && (
          <button
            type="button"
            onClick={() => onInsert(code)}
            title="Insert at the cursor in the open file"
            className="flex h-5 items-center gap-1 rounded-md px-1.5 text-[10.5px] font-medium text-primary transition-colors hover:bg-primary/[0.1]"
          >
            <CornerDownLeft aria-hidden className="h-3 w-3" /> Insert
          </button>
        )}
        <CopyButton text={code} label="Copy the code" className="h-5 w-5 border-transparent bg-transparent" />
      </div>
      <pre className="overflow-x-auto whitespace-pre px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] text-foreground/90">{code}</pre>
    </div>
  );
}

// During streaming, every SSE chunk appends to the *last* message and
// re-renders the whole message list — without memoization, every earlier
// (already-finished) message re-ran this regex split/parse pipeline on every
// single chunk, making total render work grow quadratically with response
// length. Memoizing means only the message whose `content` actually changed
// (the one being streamed into) re-parses.
export const MarkdownMessage = memo(function MarkdownMessage({ content, onInsertCode }: { content: string; onInsertCode?: (code: string) => void }) {
  const parts = content.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2 text-[12.5px] leading-[1.6] text-foreground/90">
      {parts.map((part, i) => {
        if (part.startsWith("```")) {
          const codeMatch = part.match(/```(\w+)?\n?([\s\S]*?)```/);
          const code = codeMatch ? codeMatch[2].trim() : part.slice(3, -3).trim();
          return <CodeBlock key={i} code={code} language={codeMatch?.[1] ?? null} onInsert={onInsertCode} />;
        }
        if (!part.trim()) return null;
        const inlineParts = part.split(/(`[^`]+`)/g);
        return (
          <p key={i} className="whitespace-pre-wrap break-words">
            {inlineParts.map((ip, j) => {
              if (ip.startsWith("`") && ip.endsWith("`")) {
                return (
                  <code key={j} className="rounded-[5px] border border-border/70 bg-foreground/[0.04] px-1 py-px font-mono text-[11.5px] text-foreground">
                    {ip.slice(1, -1)}
                  </code>
                );
              }
              return <span key={j}>{renderBoldSegments(ip, `${i}-${j}`)}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
});
