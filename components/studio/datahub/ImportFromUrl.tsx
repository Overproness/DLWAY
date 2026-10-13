"use client";

import { useState } from "react";
import { Link2, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ImportFromUrlProps {
  open: boolean;
  onClose: () => void;
  onImport: (file: File) => Promise<void> | void;
}

/** Derives a filename from a URL's path (last non-empty segment), falling back to a generic name
 *  if the URL has no path (e.g. a bare API endpoint). */
function filenameFromUrl(url: string): string {
  try {
    const { pathname } = new URL(url);
    const segments = pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1];
    return last && last.includes(".") ? decodeURIComponent(last) : "dataset.csv";
  } catch {
    return "dataset.csv";
  }
}

export function ImportFromUrl({ open, onClose, onImport }: ImportFromUrlProps) {
  const [url, setUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleImport = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      setError("That doesn't look like a valid URL.");
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      setError("Only http:// and https:// URLs are supported.");
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(trimmed);
      if (!res.ok) {
        setError(`Server responded with ${res.status} ${res.statusText}.`);
        return;
      }
      const blob = await res.blob();
      const name = filenameFromUrl(trimmed);
      const file = new File([blob], name, { type: blob.type });
      await onImport(file);
      setUrl("");
      onClose();
    } catch {
      // A failed fetch here is almost always a CORS rejection — the browser can't tell us the
      // status code for a CORS failure, just that the request didn't complete. This is the one
      // real limitation of client-side URL import: it works for CORS-friendly public mirrors
      // (e.g. raw.githubusercontent.com, which is what seaborn's load_dataset relies on under the
      // hood) but not for sites like Kaggle that don't send permissive CORS headers to anonymous
      // browser requests — those still need a manual download + drag-in, which this app already
      // handles fine.
      setError(
        "Couldn't fetch that URL from the browser. This is usually a CORS restriction on the server, not a bug here. Public raw-file mirrors (e.g. raw.githubusercontent.com) work; sites like Kaggle that require a login won't. Try downloading the file and dragging it in instead.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5">
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-lg border border-studio-border bg-studio-panel shadow-2xl">
        <div className="flex h-12 items-center justify-between border-b border-studio-border px-4">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">Import from URL</span>
          </div>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3 p-4">
          <p className="text-xs text-muted-foreground">
            Paste a direct link to a CSV, JSON, or other supported file. Works for public,
            CORS-friendly hosts (e.g. raw.githubusercontent.com), not for sites like Kaggle that
            require a login.
          </p>
          <input
            autoFocus
            type="url"
            inputMode="url"
            placeholder="https://raw.githubusercontent.com/.../dataset.csv"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isLoading) handleImport();
            }}
            className="h-9 w-full rounded-md border border-studio-border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-primary"
          />
          {error && <p className="text-[11px] text-destructive">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" className="text-xs" onClick={onClose} disabled={isLoading}>
              Cancel
            </Button>
            <Button size="sm" className="gap-1.5 text-xs" onClick={handleImport} disabled={isLoading || !url.trim()}>
              {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
              Import
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
