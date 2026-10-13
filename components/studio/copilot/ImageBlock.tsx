"use client";

import { useState } from "react";
import { X, Download } from "lucide-react";

/** An image in the transcript; a click shows it full size. */
export function ImageBlock({ data, mimeType, caption }: { data: string; mimeType: string; caption?: string }) {
  const [open, setOpen] = useState(false);
  const src = `data:${mimeType};base64,${data}`;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Show full size" className="overflow-hidden rounded-[9px] border border-border">
        {/* eslint-disable-next-line @next/next/no-img-element -- an attached image, as data */}
        <img src={src} alt={caption ?? "Attached image"} className="block max-h-[140px] max-w-[160px] cursor-zoom-in object-cover" />
      </button>
      {open && (
        <div role="dialog" aria-label={caption ?? "Attached image"} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-8" onClick={() => setOpen(false)}>
          <div className="absolute right-4 top-4 flex gap-2">
            <a href={src} download={`dlway-image.${mimeType.split("/")[1] ?? "png"}`} onClick={(e) => e.stopPropagation()} aria-label="Download the image" className="rounded-lg bg-white/10 p-2 text-white hover:bg-white/20">
              <Download className="h-4 w-4" />
            </a>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg bg-white/10 p-2 text-white hover:bg-white/20">
              <X className="h-4 w-4" />
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- an attached image, as data */}
          <img src={src} alt={caption ?? "Attached image"} className="max-h-full max-w-full object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}
