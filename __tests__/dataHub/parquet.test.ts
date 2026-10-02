import { describe, it, expect } from "vitest";
import { parseParquet } from "../../lib/dataHub/parse/parquet";

// hyparquet has no writer, and no fixture .parquet files are available in this
// environment, so this only covers the integration boundary (invalid input is
// rejected cleanly, not hung or silently swallowed). Round-trip parsing of a
// real .parquet file should be spot-checked manually against the live app.
describe("parseParquet", () => {
  it("rejects a buffer that is not a valid parquet file", async () => {
    const garbage = new TextEncoder().encode("not a parquet file").buffer;
    await expect(parseParquet(garbage as ArrayBuffer)).rejects.toThrow();
  });
});
