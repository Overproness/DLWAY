import { describe, it, expect } from "vitest";
import {
  createLineIndexState,
  feedLineIndexChunk,
  finalizeLineIndex,
} from "../../lib/dataHub/parse/lineIndex";

function enc(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("line index state machine", () => {
  it("indexes a simple newline-delimited file in one chunk", () => {
    const state = createLineIndexState();
    feedLineIndexChunk(state, enc("a,b\n1,2\n3,4\n"));
    const { offsets, totalRows } = finalizeLineIndex(state);
    expect(totalRows).toBe(3);
    // offsets: [0, start-of-row1, start-of-row2, start-of-row3]
    expect(offsets).toEqual([0, 4, 8, 12]);
  });

  it("counts a trailing unterminated line as a row", () => {
    const state = createLineIndexState();
    feedLineIndexChunk(state, enc("a,b\n1,2"));
    const { totalRows } = finalizeLineIndex(state);
    expect(totalRows).toBe(2);
  });

  it("carries state correctly when a newline falls exactly on a chunk boundary", () => {
    const state = createLineIndexState();
    feedLineIndexChunk(state, enc("a,b\n1,2\n"));
    feedLineIndexChunk(state, enc("3,4\n5,6\n"));
    const { totalRows, offsets } = finalizeLineIndex(state);
    expect(totalRows).toBe(4);
    expect(offsets).toEqual([0, 4, 8, 12, 16]);
  });

  it("does not treat a newline inside a quoted field as a row boundary, even split across chunks", () => {
    const state = createLineIndexState();
    // "note" field opens a quote in chunk 1 and the closing quote + newline arrive in chunk 2
    feedLineIndexChunk(state, enc('id,note\n1,"line one'));
    feedLineIndexChunk(state, enc('\nline two"\n2,plain\n'));
    const { totalRows } = finalizeLineIndex(state);
    // header + 2 data rows (the quoted-newline row counts once, not twice)
    expect(totalRows).toBe(3);
  });

  it("handles a quote character split across chunk boundaries correctly (toggle state carries over)", () => {
    const state = createLineIndexState();
    feedLineIndexChunk(state, enc('a,"open'));
    feedLineIndexChunk(state, enc('\nstill inside"\n1,2\n'));
    const { totalRows } = finalizeLineIndex(state);
    expect(totalRows).toBe(2);
  });

  it("produces byte-accurate offsets across a multi-byte UTF-8 character", () => {
    // "é" is 2 bytes in UTF-8; make sure offsets are byte offsets, not char offsets
    const line = "a,é\n1,2\n";
    const state = createLineIndexState();
    feedLineIndexChunk(state, enc(line));
    const { offsets } = finalizeLineIndex(state);
    const bytes = enc(line);
    expect(bytes[offsets[1] - 1]).toBe(0x0a); // byte just before offset[1] is the newline
  });
});
