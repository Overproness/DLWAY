const NEWLINE = 0x0a; // \n
const QUOTE = 0x22; // "

export interface LineIndexState {
  offsets: number[];
  totalRows: number;
  position: number;
  inQuotes: boolean;
  sawAnyByte: boolean;
  lastByteWasContent: boolean;
}

export interface LineIndexResult {
  offsets: number[];
  totalRows: number;
}

export function createLineIndexState(): LineIndexState {
  return {
    offsets: [0],
    totalRows: 0,
    position: 0,
    inQuotes: false,
    sawAnyByte: false,
    lastByteWasContent: false,
  };
}

/**
 * Feeds one raw byte chunk into the streaming index. Quote-aware: a newline inside an
 * open quoted field is content, not a row boundary — so quoted embedded newlines survive
 * cursor mode instead of corrupting row offsets. State carries across chunk boundaries.
 */
export function feedLineIndexChunk(state: LineIndexState, chunk: Uint8Array): void {
  for (let i = 0; i < chunk.length; i++) {
    const byte = chunk[i];
    state.sawAnyByte = true;
    if (byte === QUOTE) {
      state.inQuotes = !state.inQuotes;
      state.lastByteWasContent = true;
      continue;
    }
    if (byte === NEWLINE && !state.inQuotes) {
      state.totalRows++;
      state.offsets.push(state.position + i + 1);
      state.lastByteWasContent = false;
      continue;
    }
    state.lastByteWasContent = true;
  }
  state.position += chunk.length;
}

/** Counts a trailing unterminated line (file doesn't end with a newline) as a row too. */
export function finalizeLineIndex(state: LineIndexState): LineIndexResult {
  if (state.sawAnyByte && state.lastByteWasContent) {
    state.totalRows++;
  }
  return { offsets: state.offsets, totalRows: state.totalRows };
}

export async function buildLineIndex(
  file: File,
  onProgress?: (rowsIndexed: number) => void,
  isCancelled?: () => boolean,
): Promise<LineIndexResult> {
  const state = createLineIndexState();
  const reader = file.stream().getReader();
  while (true) {
    if (isCancelled?.()) {
      await reader.cancel();
      throw new DOMException("Indexing cancelled", "AbortError");
    }
    const { value, done } = await reader.read();
    if (done) break;
    feedLineIndexChunk(state, value);
    if (state.totalRows > 0 && state.totalRows % 50000 === 0) {
      onProgress?.(state.totalRows);
    }
  }
  return finalizeLineIndex(state);
}
