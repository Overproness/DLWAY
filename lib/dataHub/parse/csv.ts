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
 *
 * Same state machine as a naive char-by-char scanner (identical branches, in
 * the same order, on the same conditions) — the difference is purely in how
 * `field` is built. A naive scanner does `field += ch` once per character,
 * which on multi-hundred-MB files dominates parse time. This instead tracks
 * `segStart` (the start of the current run of literal, not-yet-flushed
 * characters) and only materializes a substring via `slice` at each
 * boundary (delimiter/quote-toggle/CR/LF), so a run of N plain characters
 * costs one slice instead of N concatenations.
 */
export function tokenizeDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  let segStart = 0;
  const n = text.length;

  const flushSeg = () => {
    if (i > segStart) field += text.slice(segStart, i);
  };
  const pushField = () => {
    flushSeg();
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
        flushSeg();
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          segStart = i;
          continue;
        }
        inQuotes = false;
        i++;
        segStart = i;
        continue;
      }
      // Literal content (including \r/\n, which are preserved verbatim
      // inside quotes) — stays in the unflushed run, batched in later.
      i++;
      continue;
    }
    // Quote only opens a quoted field right at the field's first character
    // — field === "" alone isn't enough to prove that (there can be an
    // unflushed run already sitting in [segStart, i) with field still "");
    // i === segStart confirms nothing has been scanned into this field yet.
    if (ch === '"' && field === "" && i === segStart) {
      inQuotes = true;
      i++;
      segStart = i;
      continue;
    }
    if (ch === delimiter) {
      pushField();
      i++;
      segStart = i;
      continue;
    }
    if (ch === "\r") {
      // Outside quotes, \r is always silently dropped — never part of the
      // field, never a boundary by itself (only \n ends a row).
      flushSeg();
      i++;
      segStart = i;
      continue;
    }
    if (ch === "\n") {
      pushRow();
      i++;
      segStart = i;
      continue;
    }
    i++;
  }
  // Flush any trailing unflushed run before the length check below — and
  // advance segStart past it, so the flushSeg() inside pushRow()'s own
  // pushField() call is a no-op instead of re-appending the same slice.
  flushSeg();
  segStart = i;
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
  // Indexed loop instead of rows.slice(1).map(...) — skips allocating a
  // throwaway copy of the (potentially large) row-reference array before
  // mapping it.
  const dataRows: (string | number)[][] = new Array(rows.length - 1);
  for (let i = 1; i < rows.length; i++) {
    dataRows[i - 1] = rows[i].map((cell) => coerceCell(cell.trim()));
  }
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
