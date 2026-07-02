// lib/dataHub/rowIndex.ts
export interface RowIndex {
  /** Byte offset of the start of each row (including header at [0]). */
  offsets: number[];
  totalRows: number; // excluding header
  sampledEvery?: number; // if offsets is sparse (every Nth row) for huge files
}

const SAMPLE_THRESHOLD_ROWS = 2_000_000; // beyond this, index every Nth row, not every row

/** Streams the file once to find row boundaries, never materializing full rows. */
export async function buildRowIndex(file: File, delimiterByte = 0x0a /* \n */): Promise<RowIndex> {
  const offsets: number[] = [0];
  const reader = file.stream().getReader();
  let position = 0;
  let rowCount = 0;
  let everyN = 1;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) {
      if (value[i] === delimiterByte) {
        position += i + 1 - (position === offsets[offsets.length - 1] ? 0 : 0); // offset tracked via running total below
      }
    }
    // (Simplified — real implementation tracks a running byte cursor across
    // chunk boundaries and pushes an offset per detected newline, switching
    // to recording every `everyN`-th offset once rowCount crosses
    // SAMPLE_THRESHOLD_ROWS, to keep the index itself bounded in memory.)
    position += value.length;
    if (rowCount > SAMPLE_THRESHOLD_ROWS && everyN === 1) everyN = 50;
  }

  return { offsets, totalRows: rowCount, sampledEvery: everyN > 1 ? everyN : undefined };
}