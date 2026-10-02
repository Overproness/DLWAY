import { describe, it, expect, beforeAll } from "vitest";

// pdfjs-dist references browser Canvas globals (DOMMatrix) at module-load time,
// even though this project only uses it for text extraction. Stub the minimum
// needed so the module can load under vitest's Node environment.
beforeAll(() => {
  const g = globalThis as unknown as { DOMMatrix?: unknown };
  if (!g.DOMMatrix) {
    g.DOMMatrix = class DOMMatrixStub {};
  }
});

/** Builds a minimal single-page PDF whose content stream draws `text`. */
function makePdf(text: string): ArrayBuffer {
  const stream = `BT /F1 24 Tf 20 100 Td (${text}) Tj ET\n`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(pdf).buffer as ArrayBuffer;
}

describe("parsePdf", () => {
  // Guards the pdfjs-dist >= 6.2.108 upgrade (the release fixing the "arbitrary JS
  // execution upon opening a malicious PDF" advisory). Its default build calls
  // Promise.try / Promise.withResolvers / Uint8Array.prototype.toHex / Iterator
  // unguarded, so on an older runtime every parse rejects — which the
  // rejects.toThrow() case below happily accepts. Only a successful round-trip
  // distinguishes "correctly refused bad input" from "pdfjs cannot run at all".
  it("extracts text from a valid PDF", async () => {
    const { parsePdf } = await import("../../lib/dataHub/parse/pdf");
    const result = await parsePdf(makePdf("Hello DLWAY"), "hello.pdf");
    expect(JSON.stringify(result)).toContain("Hello DLWAY");
  });

  it("rejects a buffer that is not a valid PDF", async () => {
    const { parsePdf } = await import("../../lib/dataHub/parse/pdf");
    const garbage = new TextEncoder().encode("not a pdf file").buffer;
    await expect(parsePdf(garbage as ArrayBuffer, "bad.pdf")).rejects.toThrow();
  });
});
