// A table as CSV for the admin panel's downloads. A cell that starts like a spreadsheet formula is prefixed so opening the file in Excel
// cannot run it (error messages and labels come from visitors' browsers, even after they are scrubbed).

export type Cell = string | number | boolean | null | undefined;

function escape(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  let text = typeof cell === "number" ? (Number.isInteger(cell) ? String(cell) : String(Number(cell.toPrecision(10)))) : String(cell);
  if (/^[=+\-@\t\r]/.test(text) && typeof cell === "string") text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\r\n") + "\r\n";
}
