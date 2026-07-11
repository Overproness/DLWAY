"use client";

export function RawTextPreview({ text }: { text?: string }) {
  return (
    <pre className="p-4 text-xs font-mono text-muted-foreground whitespace-pre-wrap break-words">
      {text?.slice(0, 5000)}
      {(text?.length ?? 0) > 5000 && "\n\n... (truncated)"}
    </pre>
  );
}
