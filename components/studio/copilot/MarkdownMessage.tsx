export function MarkdownMessage({ content }: { content: string }) {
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
              return (
                <span
                  key={j}
                  dangerouslySetInnerHTML={{ __html: ip.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>") }}
                />
              );
            })}
          </span>
        );
      })}
    </div>
  );
}

export function extractCodeBlocks(text: string): string[] {
  const regex = /```(?:\w+)?\n?([\s\S]*?)```/g;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}
