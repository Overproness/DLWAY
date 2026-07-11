/** Delimiter for a line-cursor tabular format, or undefined for delimiter-free formats (JSONL). */
export function delimiterForFormat(formatId: string): string | undefined {
  if (formatId === "csv") return ",";
  if (formatId === "tsv") return "\t";
  if (formatId === "psv") return "|";
  return undefined;
}
