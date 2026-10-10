// Pages of a stored PDF as images for the OCR engine, rendered with PDF.js on the page's main thread
// (as the evidence preview already is). A scanned page is one picture, so drawing it is cheap; the
// time goes into reading it, which happens in the engine's own workers.

import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { localPdfOptions } from "../pdfAssets";
import { renderScale } from "./renderScale";
import type { PageRenderer, RenderedPage } from "./types";

export async function openPageRenderer(bytes: ArrayBuffer): Promise<PageRenderer> {
  const task = pdfjs.getDocument({ ...localPdfOptions(), data: bytes });
  const pdf = await task.promise;

  return {
    pageCount: pdf.numPages,
    async renderPage(pageNumber: number, dpi: number, signal?: AbortSignal): Promise<RenderedPage> {
      signal?.throwIfAborted();
      const page = await pdf.getPage(pageNumber);
      const canvas = document.createElement("canvas");
      try {
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: renderScale(base.width, base.height, dpi) });
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("A canvas could not be created to read this page.");
        // A page with transparent areas would otherwise come out black behind the text.
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        const render = page.render({ canvas, canvasContext: context, viewport });
        const cancel = () => render.cancel();
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          await render.promise;
        } finally {
          signal?.removeEventListener("abort", cancel);
        }
        signal?.throwIfAborted();
        const image = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The page image could not be encoded."))), "image/png"),
        );
        return { image, pixelsPerUnit: canvas.width / base.width, width: canvas.width, height: canvas.height };
      } finally {
        // Release the pixels now rather than when the garbage collector gets to them.
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    },
    async destroy() {
      await task.destroy();
    },
  };
}
