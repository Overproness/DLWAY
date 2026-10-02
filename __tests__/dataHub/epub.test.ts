import { describe, it, expect, beforeAll } from "vitest";
import { JSDOM } from "jsdom";
import { zipSync } from "fflate";
import { parseEpub } from "../../lib/dataHub/parse/epub";

beforeAll(() => {
  const dom = new JSDOM("");
  (globalThis as unknown as { DOMParser: typeof DOMParser }).DOMParser = dom.window.DOMParser;
});

function buildEpubBuffer(): ArrayBuffer {
  const enc = new TextEncoder();
  const containerXml = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const opf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <manifest>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const chapter1 = "<html><body><h1>Chapter One</h1><p>First chapter text.</p></body></html>";
  const chapter2 = "<html><body><h1>Chapter Two</h1><p>Second chapter text.</p></body></html>";

  const zipped = zipSync({
    "META-INF/container.xml": enc.encode(containerXml),
    "OEBPS/content.opf": enc.encode(opf),
    "OEBPS/chapter1.xhtml": enc.encode(chapter1),
    "OEBPS/chapter2.xhtml": enc.encode(chapter2),
  });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe("parseEpub", () => {
  it("reads chapters in spine order, one row per chapter", () => {
    const buffer = buildEpubBuffer();
    const { headers, rows } = parseEpub(buffer, "book.epub");
    expect(rows).toHaveLength(2);
    const locationCol = headers.indexOf("location");
    const textCol = headers.indexOf("text");
    expect(String(rows[0][locationCol])).toContain("chapter1.xhtml");
    expect(String(rows[0][textCol])).toContain("First chapter text.");
    expect(String(rows[1][locationCol])).toContain("chapter2.xhtml");
    expect(String(rows[1][textCol])).toContain("Second chapter text.");
  });

  it("throws a clear error when META-INF/container.xml is missing", () => {
    const zipped = zipSync({ "readme.txt": new TextEncoder().encode("not an epub") });
    const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
    expect(() => parseEpub(buffer, "bad.epub")).toThrow(/container\.xml/);
  });
});
