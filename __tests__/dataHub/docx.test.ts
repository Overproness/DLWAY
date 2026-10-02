import { describe, it, expect } from "vitest";
import { parseDocx } from "../../lib/dataHub/parse/docx";

// mammoth has no writer API and no fixture files are bundled with the package,
// so this only covers the integration boundary. Round-trip parsing of a real
// .docx file should be spot-checked against the live app.
describe("parseDocx", () => {
  it("rejects a buffer that is not a valid docx", async () => {
    const garbage = new TextEncoder().encode("not a docx file").buffer;
    await expect(parseDocx(garbage as ArrayBuffer, "bad.docx")).rejects.toThrow();
  });
});
