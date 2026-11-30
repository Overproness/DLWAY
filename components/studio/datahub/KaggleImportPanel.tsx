"use client";

import { useCallback, useEffect, useState } from "react";
import { Database, Download, Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccountStore } from "@/lib/account-store";
import { downloadKaggleDataset } from "@/lib/kaggle/downloadDataset";

interface KaggleImportPanelProps {
  open: boolean;
  onClose: () => void;
  /** Downloads inline (showing a real per-row spinner) and hands back the actual File — for a
   *  caller that drives its own status/duplicate-detection flow around the raw file, the same way
   *  it already treats a picked or dropped file (AddDataWizard's own use). This panel stays open,
   *  showing the download's own progress, until the caller's own promise resolves. Exactly one of
   *  `onImportFile` / `onImportBackground` should be supplied. */
  onImportFile?: (
    file: File,
    ref: { ownerSlug: string; datasetSlug: string; versionNumber?: number | null; upstreamLastUpdated?: string | null },
  ) => Promise<void> | void;
  /** Enqueues the whole download+import as one real background job and returns immediately — this
   *  panel closes right after calling it rather than waiting for a (potentially large) download to
   *  finish, so the rest of the app stays usable (DataHub.tsx's own standalone "Import from
   *  Kaggle" button). Progress/failure shows up via the same JobToasts/JobCentre every other
   *  import already uses. */
  onImportBackground?: (ref: { ownerSlug: string; datasetSlug: string }) => void;
}

interface KaggleCredentialPublic {
  username: string | null;
  hasCredential: boolean;
  lastTestStatus: "ok" | "failed" | null;
}

interface KaggleDatasetSummary {
  ref: string;
  ownerSlug: string;
  datasetSlug: string;
  title: string;
  subtitle: string | null;
  totalBytes: number;
  downloadCount: number;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

export function KaggleImportPanel({ open, onClose, onImportFile, onImportBackground }: KaggleImportPanelProps) {
  const getValidToken = useAccountStore((state) => state.getValidToken);

  const [credential, setCredential] = useState<KaggleCredentialPublic | null>(null);
  const [checkingCredential, setCheckingCredential] = useState(true);

  const [username, setUsername] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [savingCredential, setSavingCredential] = useState(false);
  const [credentialError, setCredentialError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<KaggleDatasetSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  /** Only ever set in `onImportFile` (inline) mode — `onImportBackground` mode never touches it,
   *  since that mode's whole point is not blocking this panel on the download at all. */
  const [importingRef, setImportingRef] = useState<string | null>(null);

  const api = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const token = await getValidToken();
      if (!token) throw new Error("Sign in is required to import from Kaggle.");
      const res = await fetch(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {}),
        },
      });
      const contentType = res.headers.get("content-type") || "";
      const body = contentType.includes("application/json") ? await res.json() : null;
      if (!res.ok) throw new Error(body?.error || `Request failed with ${res.status}`);
      return body as T;
    },
    [getValidToken],
  );

  const refreshCredential = useCallback(async () => {
    setCheckingCredential(true);
    try {
      const data = await api<{ credential: KaggleCredentialPublic | null }>(
        "/api/studio/kaggle/credential",
      );
      setCredential(data.credential);
    } catch {
      setCredential(null);
    } finally {
      setCheckingCredential(false);
    }
  }, [api]);

  useEffect(() => {
    if (open) void refreshCredential();
  }, [open, refreshCredential]);

  if (!open) return null;

  const handleSaveCredential = async () => {
    if (!apiKey.trim() || (!username.trim() && !apiKey.trim().startsWith("KGAT_"))) return;
    setSavingCredential(true);
    setCredentialError(null);
    try {
      await api("/api/studio/kaggle/credential", {
        method: "POST",
        body: JSON.stringify({ username: username.trim(), secret: apiKey.trim() }),
      });
      const test = await api<{ ok: boolean; error?: string }>(
        "/api/studio/kaggle/credential/test",
        { method: "POST" },
      );
      if (!test.ok) {
        setCredentialError(test.error || "Credentials saved but verification failed.");
      }
      setApiKey("");
      await refreshCredential();
    } catch (err) {
      setCredentialError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCredential(false);
    }
  };

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    setSearchError(null);
    try {
      const data = await api<{ datasets: KaggleDatasetSummary[] }>(
        `/api/studio/kaggle/datasets/search?q=${encodeURIComponent(trimmed)}`,
      );
      setResults(data.datasets);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleImport = async (dataset: KaggleDatasetSummary) => {
    if (onImportBackground) {
      // The actual download+import runs as a real background job (DataHub.tsx's importFileJob
      // "kaggleImport" branch) — just name the dataset and close immediately, so a large
      // download never blocks this modal or the rest of the app. Progress/failure shows up via
      // the same JobToasts/JobCentre every other import already uses.
      onImportBackground({ ownerSlug: dataset.ownerSlug, datasetSlug: dataset.datasetSlug });
      onClose();
      return;
    }
    // Inline mode: the caller (AddDataWizard) wants the real File to drive its own per-file
    // status/duplicate-detection UI, so this panel stays open showing real download progress
    // until that's done.
    setImportingRef(dataset.ref);
    setSearchError(null);
    try {
      // As in the wizard, the file is kept until the person has chosen what to do with it, so its partial files are cleared a day after the download finishes.
      const { file, versionNumber, upstreamLastUpdated } = await downloadKaggleDataset(
        dataset.ownerSlug,
        dataset.datasetSlug,
        getValidToken,
      );
      await onImportFile?.(file, { ownerSlug: dataset.ownerSlug, datasetSlug: dataset.datasetSlug, versionNumber, upstreamLastUpdated });
      onClose();
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingRef(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5">
      <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-lg border border-studio-border bg-studio-panel shadow-2xl">
        <div className="flex h-12 items-center justify-between border-b border-studio-border px-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">Import from Kaggle</span>
          </div>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3 p-4 max-h-[70vh] overflow-y-auto">
          {checkingCredential ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : !credential?.hasCredential ? (
            <>
              <p className="text-xs text-muted-foreground">
                Kaggle requires an account API token for every request, including search, even
                for public datasets. Generate one at kaggle.com → Settings → Create New API Token.
              </p>
              <input
                autoFocus
                placeholder="Kaggle username (legacy keys only)"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="h-9 w-full rounded-md border border-studio-border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-primary"
              />
              <input
                type="password"
                placeholder="Kaggle API token or legacy key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !savingCredential) handleSaveCredential();
                }}
                className="h-9 w-full rounded-md border border-studio-border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-primary"
              />
              {credentialError && <p className="text-[11px] text-destructive">{credentialError}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" size="sm" className="text-xs" onClick={onClose} disabled={savingCredential}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="gap-1.5 text-xs"
                  onClick={handleSaveCredential}
                  disabled={savingCredential || !apiKey.trim() || (!username.trim() && !apiKey.trim().startsWith("KGAT_"))}
                >
                  {savingCredential ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Save &amp; Verify
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>
                  {credential.username ? <>Connected as <span className="font-medium text-foreground">{credential.username}</span></> : "Connected with API token"}
                </span>
                {credential.lastTestStatus === "failed" && (
                  <span className="text-destructive">Last check failed</span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  autoFocus
                  placeholder="Search Kaggle datasets…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !searching) handleSearch();
                  }}
                  className="h-9 flex-1 rounded-md border border-studio-border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-primary"
                />
                <Button size="sm" className="gap-1.5 text-xs" onClick={handleSearch} disabled={searching || !query.trim()}>
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  Search
                </Button>
              </div>
              {searchError && <p className="text-[11px] text-destructive">{searchError}</p>}
              <div className="flex flex-col gap-1.5">
                {results.map((dataset) => (
                  <div
                    key={dataset.ref}
                    className="flex items-center justify-between gap-2 rounded-md border border-studio-border p-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{dataset.title}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {dataset.ref} · {formatBytes(dataset.totalBytes)} · {dataset.downloadCount.toLocaleString()} downloads
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0 gap-1.5 text-xs"
                      onClick={() => void handleImport(dataset)}
                      disabled={importingRef !== null}
                    >
                      {importingRef === dataset.ref ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Import
                    </Button>
                  </div>
                ))}
                {!searching && results.length === 0 && query.trim() && !searchError && (
                  <p className="py-4 text-center text-xs text-muted-foreground">No datasets found.</p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
