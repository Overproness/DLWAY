// Reads a PDF back with PDF.js, the reader browsers use, so a test checks the file a writer made by what an independent reader makes of it: how many pages, the text on each, the pictures on each, the information.
export interface ReadPdf {
  pages: number;
  /** The text drawn on each page, in the order it is drawn. */
  text: string[][];
  /** The pictures drawn on each page. */
  images: number[];
  info: Record<string, string>;
  /** Width and height of each page in points. */
  sizes: [number, number][];
}

export async function readPdf(bytes: Uint8Array): Promise<ReadPdf> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, disableFontFace: true }).promise;
  const text: string[][] = [];
  const images: number[] = [];
  const sizes: [number, number][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    sizes.push([Math.round(view.width * 100) / 100, Math.round(view.height * 100) / 100]);
    const content = await page.getTextContent();
    text.push(content.items.map((i) => ("str" in i ? i.str : "")).filter((s) => s !== ""));
    const ops = await page.getOperatorList();
    images.push(ops.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject).length);
  }
  const meta = await doc.getMetadata();
  const info: Record<string, string> = {};
  for (const [k, v] of Object.entries((meta.info ?? {}) as Record<string, unknown>)) if (typeof v === "string") info[k] = v;
  return { pages: doc.numPages, text, images, info, sizes };
}
