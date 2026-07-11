"use client";

export function TablePreview({
  headers,
  rows,
  maxRows = 200,
}: {
  headers: string[];
  rows: (string | number)[][];
  maxRows?: number;
}) {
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
              {row.map((cell, j) => (
                <td
                  key={j}
                  className={`px-3 py-2 ${cell === "NaN" ? "text-destructive font-semibold" : ""}`}
                >
                  {String(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
