// Synthetic scans for the OCR tests: pages with exactly known text, rendered to images, and PDFs
// built from them. Nothing is downloaded and nothing depends on a system font (the face used ships
// with pdfjs-dist), so the same pages come out on every machine.

import { createCanvas, GlobalFonts, type Canvas } from "@napi-rs/canvas";
import path from "node:path";

const FONT_FAMILY = "Fixture Sans";
let fontReady = false;

function ensureFont(): void {
  if (fontReady) return;
  GlobalFonts.registerFromPath(path.resolve("node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf"), FONT_FAMILY);
  fontReady = true;
}

export const PAGE_POINTS = { width: 612, height: 792 } as const;

export const FIXTURE_LINES = [
  "We train the network with the Adam optimizer.",
  "The learning rate is 1e-3 and the batch size is 64.",
  "Training runs for 50 epochs with dropout 0.5.",
];

/** A US-letter page at `dpi` with `lines` of 11pt text from a 1 inch margin down. Returns where each line was drawn, in page units. */
export function renderTextPage(dpi: number, lines: string[] = FIXTURE_LINES): { canvas: Canvas; lineTops: number[] } {
  ensureFont();
  const scale = dpi / 72;
  const canvas = createCanvas(Math.round(PAGE_POINTS.width * scale), Math.round(PAGE_POINTS.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#111";
  context.font = `${11 * scale}px "${FONT_FAMILY}"`;
  context.textBaseline = "top";
  const lineTops: number[] = [];
  lines.forEach((line, index) => {
    const top = 72 + index * 22;
    lineTops.push(top);
    context.fillText(line, 72 * scale, top * scale);
  });
  return { canvas, lineTops };
}

export interface FixturePage {
  /** A JPEG to paint over the whole page. */
  image?: { jpeg: Buffer; width: number; height: number };
  /** Text laid over (or instead of) the picture, one string per line. */
  lines?: string[];
  fontSize?: number;
  /** Paint the picture over only this share of the page's width and height instead of all of it. */
  imageShare?: number;
  /** Lay the text without painting it, as an archive's OCR layer over a scan is. */
  invisible?: boolean;
}

const escape = (text: string) => text.replace(/[\\()]/g, (c) => "\\" + c);

/** A PDF with one page per entry, built by hand so that no PDF library is needed to read one. */
export function buildPdf(pages: FixturePage[]): ArrayBuffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let length = parts[0].length;
  const add = (body: Buffer | string) => {
    const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1");
    parts.push(buffer);
    length += buffer.length;
  };
  const object = (id: number, content: (Buffer | string)[]) => {
    offsets[id] = length;
    add(`${id} 0 obj\n`);
    content.forEach(add);
    add("\nendobj\n");
  };

  // 1 catalog, 2 pages, 3 font; then per page: page, content, optional image.
  const ids = pages.map((page, index) => ({ page: 4 + index * 3, content: 5 + index * 3, image: page.image ? 6 + index * 3 : 0 }));
  object(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  object(2, [`<< /Type /Pages /Kids [${ids.map((id) => `${id.page} 0 R`).join(" ")}] /Count ${pages.length} >>`]);
  object(3, ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]);
  pages.forEach((page, index) => {
    const id = ids[index];
    const share = page.imageShare ?? 1;
    let stream = "";
    if (page.image) stream += `q ${PAGE_POINTS.width * share} 0 0 ${PAGE_POINTS.height * share} 0 ${PAGE_POINTS.height * (1 - share)} cm /Im0 Do Q\n`;
    if (page.lines?.length) {
      stream += `BT /F1 ${page.fontSize ?? 10} Tf 12 TL ${page.invisible ? "3 Tr " : ""}40 740 Td\n`;
      for (const line of page.lines) stream += `(${escape(line)}) Tj T*\n`;
      stream += "ET\n";
    }
    object(id.page, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_POINTS.width} ${PAGE_POINTS.height}] /Contents ${id.content} 0 R /Resources << /Font << /F1 3 0 R >>${page.image ? ` /XObject << /Im0 ${id.image} 0 R >>` : ""} >> >>`]);
    object(id.content, [`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n`, stream, "endstream"]);
    if (page.image) {
      object(id.image, [`<< /Type /XObject /Subtype /Image /Width ${page.image.width} /Height ${page.image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.image.jpeg.length} >>\nstream\n`, page.image.jpeg, "\nendstream"]);
    }
  });

  const count = 3 + pages.length * 3;
  const xref = length;
  add(`xref\n0 ${count + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= count; id++) {
    const offset = offsets[id];
    add(offset === undefined ? "0000000000 65535 f \n" : `${String(offset).padStart(10, "0")} 00000 n \n`);
  }
  add(`trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const bytes = Buffer.concat(parts);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer;
}

/** A page of fixture text as a JPEG at `dpi`, the way a scanner would hand it over. */
export async function scanJpeg(dpi: number, lines?: string[]): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const { canvas } = renderTextPage(dpi, lines);
  return { jpeg: await canvas.encode("jpeg", 80), width: canvas.width, height: canvas.height };
}

/** `count` lines of ordinary prose, enough to be a full text page. */
export function proseLines(count = 40): string[] {
  const sentence = "The model is trained with stochastic gradient descent and evaluated on a held out validation split.";
  return Array.from({ length: count }, (_, index) => `${sentence} Line ${index + 1}.`);
}
