export interface FixedWidthColumn {
  name: string;
  start: number;
  end: number; // exclusive
}

/**
 * Infers column boundaries from sample lines: a character position that is a space
 * in *every* sampled line is a candidate column separator. Consecutive separator
 * positions collapse into one boundary.
 */
export function inferFixedWidthColumns(lines: string[]): FixedWidthColumn[] {
  const nonEmpty = lines.filter((l) => l.length > 0);
  if (!nonEmpty.length) return [];
  const maxLen = Math.max(...nonEmpty.map((l) => l.length));
  const spaceEverywhere: boolean[] = [];
  for (let i = 0; i < maxLen; i++) {
    spaceEverywhere[i] = nonEmpty.every((line) => (line[i] ?? " ") === " ");
  }
  const boundaries: number[] = [0];
  for (let i = 1; i < maxLen; i++) {
    if (spaceEverywhere[i] && !spaceEverywhere[i - 1]) boundaries.push(i);
  }
  boundaries.push(maxLen);

  const columns: FixedWidthColumn[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end - start < 1) continue;
    columns.push({ name: `col_${columns.length + 1}`, start, end });
  }
  return columns;
}

function coerceCell(raw: string): string | number {
  if (raw === "") return "";
  const n = Number(raw);
  return Number.isNaN(n) ? raw : n;
}

export function parseFixedWidth(
  text: string,
  columns: FixedWidthColumn[],
  hasHeaderRow = true,
): { headers: string[]; rows: (string | number)[][] } {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  if (!lines.length || !columns.length) return { headers: [], rows: [] };

  const extractRow = (line: string) => columns.map((c) => line.slice(c.start, c.end).trim());
  const headers = hasHeaderRow ? extractRow(lines[0]) : columns.map((c) => c.name);
  const dataLines = hasHeaderRow ? lines.slice(1) : lines;
  const rows = dataLines.map((line) => extractRow(line).map(coerceCell));
  return { headers, rows };
}
