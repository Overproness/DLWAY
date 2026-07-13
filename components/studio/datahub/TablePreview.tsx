"use client";

import { TableIcon } from "lucide-react";

export function TablePreview({
  headers,
  rows,
  maxRows = 200,
}: {
  headers: string[];
  rows: (string | number)[][];
  maxRows?: number;
}) {
  if (headers.length === 0 && rows.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 gap-3">
        <TableIcon className="h-12 w-12 text-muted-foreground/30" />
        <p className="text-sm font-medium">No data to preview</p>
        <p className="text-xs text-center max-w-sm">
          This file couldn&apos;t be parsed, or parsing hasn&apos;t finished yet.
        </p>
      </div>
    );
  }
  const previewRows = rows.slice(0, maxRows);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs font-mono">
        <thead>
          <tr className="border-b border-studio-border bg-muted/30">
            <th className="px-3 py-2 text-left text-muted-foreground font-medium w-10">
              #
            </th>
            {headers.map((h) => (
              <th
                key={h}
                className="px-3 py-2 text-left text-muted-foreground font-medium min-w-[80px]"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {previewRows.map((row, i) => (
            <tr
              key={i}
              className="border-b border-studio-border hover:bg-studio-line-highlight/50"
            >
              <td className="px-3 py-2 text-muted-foreground/50">{i}</td>
              {row.map((cell, j) => {
                // Catches both a real numeric NaN (which `cell === "NaN"` alone
                // never matches, since NaN isn't === to anything) and cells
                // already stringified to the literal text "NaN" upstream.
                const isNaN =
                  cell === "NaN" || (typeof cell === "number" && Number.isNaN(cell));
                return (
                  <td
                    key={j}
                    className={`px-3 py-2 ${isNaN ? "text-destructive font-semibold" : ""}`}
                  >
                    {isNaN ? "NaN" : String(cell)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
