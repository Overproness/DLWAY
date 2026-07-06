"use client";

import { useState } from "react";
import { X, Download } from "lucide-react";

export function ImageBlock({ data, mimeType, caption }: { data: string; mimeType: string; caption?: string }) {
  const [open, setOpen] = useState(false);
  const src = `data:${mimeType};base64,${data}`;

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={caption ?? "Attached image"}
        onClick={() => setOpen(true)}
        className="max-w-[160px] max-h-[160px] rounded border border-studio-border cursor-zoom-in object-cover"
      />
      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-8"
          onClick={() => setOpen(false)}
        >
          <div className="absolute top-4 right-4 flex gap-2">
            <a
              href={src}
              download={`dlway-image.${mimeType.split("/")[1] ?? "png"}`}
              onClick={(e) => e.stopPropagation()}
              className="p-2 rounded bg-white/10 hover:bg-white/20 text-white"
            >
              <Download className="h-4 w-4" />
            </a>
            <button onClick={() => setOpen(false)} className="p-2 rounded bg-white/10 hover:bg-white/20 text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={caption ?? "Attached image"} className="max-w-full max-h-full object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}
