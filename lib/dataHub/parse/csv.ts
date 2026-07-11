export interface ParsedTable {
  headers: string[];
  rows: (string | number)[][];
}

function coerceCell(raw: string): string | number {
  if (raw === "") return "";
  const n = Number(raw);
  return Number.isNaN(n) ? raw : n;
}

/**
 * Quote-aware tokenizer: splits delimited text into rows of raw string cells.
 * Handles `""` escapes and quoted fields containing the delimiter or embedded newlines.
 */
export function tokenizeDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      pushField();
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      continue;
    }
    if (ch === "\n") {
      pushRow();
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field.length > 0 || row.length > 0) pushRow();

  while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") {
    rows.pop();
  }

  return rows;
}

export function parseDelimited(text: string, delimiter: string = ","): ParsedTable {
  const rows = tokenizeDelimited(text, delimiter);
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map((h) => h.trim());
  const dataRows = rows.slice(1).map((r) => r.map((cell) => coerceCell(cell.trim())));
  return { headers, rows: dataRows };
}

/** Same tokenizer, but every row is treated as data — for cursor row-windows that already exclude the header. */
export function parseDelimitedRows(text: string, delimiter: string = ","): (string | number)[][] {
  return tokenizeDelimited(text, delimiter).map((r) => r.map((cell) => coerceCell(cell.trim())));
}

export function parseCSV(text: string): ParsedTable {
  return parseDelimited(text, ",");
}

export function parseTSV(text: string): ParsedTable {
  return parseDelimited(text, "\t");
}
