import { memo, type ReactNode } from "react";

// Renders `**bold**` and `` `inline code` `` as actual React elements rather
// than HTML strings — assistant messages can contain text pulled from tool
// output (web_fetch/web_search results, file contents, etc.), so anything
// that goes through dangerouslySetInnerHTML here is a stored-XSS sink. React
// escapes text children by default, so building elements directly instead of
// interpolating HTML closes that off without needing a sanitizer.
function renderBoldSegments(text: string, keyPrefix: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((segment, i) => {
    if (segment.startsWith("**") && segment.endsWith("**") && segment.length >= 4) {
      return <strong key={`${keyPrefix}-b-${i}`}>{segment.slice(2, -2)}</strong>;
    }
    return segment ? <span key={`${keyPrefix}-t-${i}`}>{segment}</span> : null;
  });
}

// During streaming, every SSE chunk appends to the *last* message and
// re-renders the whole message list — without memoization, every earlier
// (already-finished) message re-ran this regex split/parse pipeline on every
// single chunk, making total render work grow quadratically with response
// length. Memoizing means only the message whose `content` actually changed
// (the one being streamed into) re-parses.
export const MarkdownMessage = memo(function MarkdownMessage({ content }: { content: string }) {
  const parts = content.split(/(```[\s\S]*?```)/g);
  return (
    <div className="text-xs leading-5 space-y-1.5 text-foreground">
      {parts.map((part, i) => {
        if (part.startsWith("```")) {
          const codeMatch = part.match(/```(\w+)?\n?([\s\S]*?)```/);
          const code = codeMatch ? codeMatch[2].trim() : part.slice(3, -3).trim();
          return (
            <pre
              key={i}
              className="bg-studio-bg border border-studio-border rounded p-2 overflow-x-auto font-mono text-[11px] leading-4 text-foreground whitespace-pre-wrap"
            >
              {code}
            </pre>
          );
        }
        const inlineParts = part.split(/(`[^`]+`)/g);
        return (
          <span key={i}>
            {inlineParts.map((ip, j) => {
              if (ip.startsWith("`") && ip.endsWith("`")) {
                return (
                  <code key={j} className="bg-muted px-1 rounded text-[11px] font-mono">
                    {ip.slice(1, -1)}
                  </code>
                );
              }
              return <span key={j}>{renderBoldSegments(ip, `${i}-${j}`)}</span>;
            })}
          </span>
        );
      })}
    </div>
  );
});

export function extractCodeBlocks(text: string): string[] {
  const regex = /```(?:\w+)?\n?([\s\S]*?)```/g;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}
