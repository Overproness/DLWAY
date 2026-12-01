"use client";
// Packs (module plan M14, §3.3): one download, many machines. The Python copy and the encoder models this browser has downloaded can be exported as a zip with a hash for every file, and
// imported on another computer (from a file, or from an address a lab serves) with no download. Every file is checked on the way in, and a pack that is not what it says changes nothing.

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadBlob } from "@/lib/download";
import { PACK_KINDS, PACK_KIND_INFO, PACK_LIMITS, PackError, formatPackBytes, type PackKind } from "@/lib/net/packs/format";
import { exportPack, packContents, type PackContents } from "@/lib/net/packs/exportPack";
import { importPack } from "@/lib/net/packs/importPack";
import { serveKeptPython } from "@/lib/pipelines/code/pythonOffline";
import { keepRuntime, removeRuntime } from "@/lib/net/runtimeOffline";
import { getActiveProject } from "@/lib/project-store";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { importBundle, isBundleFile } from "@/lib/dataHub/bundle/importBundle";
import { ExportBundleDialog } from "../datahub/bundle/ExportBundleDialog";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function PacksCard() {
  const [contents, setContents] = useState<Record<PackKind, PackContents | null>>({ python: null, models: null, runtime: null });
  const [busy, setBusy] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Datasets travel as .dlway bundles (the same files the Data Hub writes); they are surfaced here so a lab finds every kind of pack in one place.
  const projectId = getActiveProject()?.id ?? null;
  const storeProject = useDatasetStore((s) => s.projectId);
  const datasets = useDatasetStore((s) => s.datasets);
  const datasetIds = projectId && storeProject === projectId ? Object.values(datasets).filter((d) => !d.archive).map((d) => d.id) : [];
  const [exportingData, setExportingData] = useState(false);
  useEffect(() => {
    if (projectId) void useDatasetStore.getState().load(projectId).catch(() => {});
  }, [projectId]);

  const refresh = useCallback(async () => {
    const next = { python: null, models: null, runtime: null } as Record<PackKind, PackContents | null>;
    for (const kind of PACK_KINDS) next[kind] = await packContents(kind).catch(() => null);
    setContents(next);
  }, []);
  // what this browser keeps is read when the card opens, in a callback that answers later, not in the effect's own body
  useEffect(() => {
    let live = true;
    void (async () => {
      const next = { python: null, models: null, runtime: null } as Record<PackKind, PackContents | null>;
      for (const kind of PACK_KINDS) next[kind] = await packContents(kind).catch(() => null);
      if (live) setContents(next);
    })();
    return () => {
      live = false;
    };
  }, []);

  const run = async (label: string, work: () => Promise<string>) => {
    setBusy(label);
    setNote(null);
    try {
      setNote({ tone: "ok", text: await work() });
      await refresh();
    } catch (error) {
      setNote({ tone: "error", text: message(error) });
      if (!(error instanceof PackError)) toast.error(message(error));
    } finally {
      setBusy(null);
    }
  };

  const exportKind = (kind: PackKind) =>
    run(`Packing ${PACK_KIND_INFO[kind].label}…`, async () => {
      const zip = await exportPack(kind, { createdBy: "DLWAY Studio" });
      downloadBlob(new Blob([zip as BlobPart], { type: "application/zip" }), `dlway-${kind}-pack.zip`);
      return `Saved dlway-${kind}-pack.zip (${formatPackBytes(zip.byteLength)}). Copy it to the other computers, on a USB stick or a shared folder, and import it there.`;
    });

  const importBytes = async (bytes: Uint8Array) => {
    const result = await importPack(bytes);
    // The imported Python files are served by the same worker as a copy kept here; without it the next run would download again.
    let served = "";
    if (result.kind === "python" || result.kind === "runtime") served = await serveKeptPython().then(() => (result.kind === "python" ? " Python now starts from this copy." : " The Studio now loads these libraries from this copy."), (error) => ` The files are here, but this browser cannot serve them: ${message(error)}`);
    return `Imported a ${PACK_KIND_INFO[result.kind].label} pack: ${result.files} file${result.files === 1 ? "" : "s"}, ${formatPackBytes(result.bytes)}${result.unchanged > 0 ? ` (${result.unchanged} were already here)` : ""}. Every file matched its hash.${served}`;
  };

  const importFile = (file: File) =>
    run("Checking the pack…", async () => {
      if (isBundleFile(file)) {
        if (!projectId) throw new Error("Open a project first: a dataset bundle is imported into the open project.");
        await useDatasetStore.getState().load(projectId);
        const result = await importBundle(projectId, file, { mode: "copy" });
        return `Imported ${result.names.join(", ")} into this project (${formatPackBytes(result.bytes)}). Every file matched its checksum.`;
      }
      if (file.size > PACK_LIMITS.totalBytes + 8 * 1024 * 1024) throw new PackError(`That file is ${formatPackBytes(file.size)}, more than a pack holds (${formatPackBytes(PACK_LIMITS.totalBytes)}).`, "too-big");
      return importBytes(new Uint8Array(await file.arrayBuffer()));
    });

  const importUrl = () =>
    run("Downloading the pack…", async () => {
      let address: URL;
      try {
        address = new URL(url.trim());
      } catch {
        throw new Error("That is not an address. Use one that starts with https:// (or http://localhost for a server on this computer).");
      }
      const local = address.hostname === "localhost" || address.hostname === "127.0.0.1";
      if (address.protocol !== "https:" && !(address.protocol === "http:" && local)) throw new Error("Use an address that starts with https://, or http://localhost.");
      const response = await fetch(address, { credentials: "omit" }).catch((error) => {
        throw new Error(`Could not fetch the pack: ${message(error)}. The server must allow this Studio's address (CORS).`);
      });
      if (!response.ok) throw new Error(`The server answered ${response.status}.`);
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > PACK_LIMITS.totalBytes + 8 * 1024 * 1024) throw new PackError(`That file is ${formatPackBytes(declared)}, more than a pack holds.`, "too-big");
      return importBytes(new Uint8Array(await response.arrayBuffer()));
    });

  return (
    <Card id="packs" className="scroll-mt-4 p-6">
      <h3 className="text-sm font-semibold">Packs: share one download with a whole lab</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        When thirty computers need the same Python packages, encoder model or Studio libraries, one of them downloads them once and exports a pack; the others import it with no download. Each file in a pack has a SHA-256 that is checked
        when it is imported, and a pack that does not match is refused whole. Datasets travel as <strong>.dlway</strong> bundles, which can be written and imported here too.
      </p>

      <ul className="mt-4 divide-y divide-border/60 text-xs">
        {PACK_KINDS.map((kind) => {
          const have = contents[kind];
          return (
            <li key={kind} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-foreground">{PACK_KIND_INFO[kind].label}</div>
                <div className="text-[11px] text-muted-foreground">{PACK_KIND_INFO[kind].describe}</div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground" data-testid={`pack-${kind}-contents`}>
                  {have === null ? "Looking…" : have.files === 0 ? "Nothing kept on this computer yet." : `${have.files} file${have.files === 1 ? "" : "s"}, ${formatPackBytes(have.bytes)}`}
                </div>
              </div>
              {kind === "runtime" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => void run("Downloading the libraries…", async () => {
                    const result = await keepRuntime((done, total) => setBusy(`Downloading the libraries… ${done} of ${total}`));
                    return result.added ? `Kept ${result.added} file${result.added === 1 ? "" : "s"} on this computer. The code editor's files are kept as it is used.` : "Already kept. The code editor's files are kept as it is used.";
                  })}
                >
                  Keep on this computer
                </Button>
              )}
              {kind === "runtime" && !!have && have.files > 0 && (
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void run("Removing…", async () => { await removeRuntime(); return "Removed the kept libraries. They load from the internet again."; })}>
                  Remove
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={!!busy || !have || have.files === 0} onClick={() => void exportKind(kind)}>
                Export…
              </Button>
            </li>
          );
        })}
        <li className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="font-medium text-foreground">Datasets</div>
            <div className="text-[11px] text-muted-foreground">This project&apos;s datasets and their versions, as a .dlway bundle the other computers import.</div>
            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground" data-testid="pack-datasets-contents">
              {!projectId ? "Open a project to export its datasets." : storeProject !== projectId ? "Looking…" : datasetIds.length === 0 ? "No datasets in this project." : `${datasetIds.length} dataset${datasetIds.length === 1 ? "" : "s"}`}
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={!!busy || datasetIds.length === 0} onClick={() => setExportingData(true)}>
            Export…
          </Button>
        </li>
      </ul>
      {projectId && <ExportBundleDialog projectId={projectId} datasetIds={datasetIds} open={exportingData} onClose={() => setExportingData(false)} onStarted={(name) => setNote({ tone: "ok", text: `Writing ${name}; Jobs shows it. Copy it to the other computers and import it here or in the Data Hub.` })} />}

      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileInput} type="file" accept=".zip,.dlway,application/zip" aria-label="Pack file to import" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importFile(file); }} />
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => fileInput.current?.click()}>
            Import a pack or .dlway file…
          </Button>
          <span className="text-[11px] text-muted-foreground">or from an address</span>
          <Input aria-label="Address of a pack" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://lab-server.example/dlway-python-pack.zip" className="h-8 min-w-[240px] flex-1 text-xs" />
          <Button size="sm" variant="outline" disabled={!!busy || url.trim() === ""} onClick={() => void importUrl()}>
            Import
          </Button>
        </div>
        {busy && <p className="text-[11px] text-muted-foreground">{busy}</p>}
        {note && (
          <p role={note.tone === "error" ? "alert" : "status"} className={`text-xs ${note.tone === "error" ? "text-destructive" : "text-hub-success"}`}>
            {note.text}
          </p>
        )}
        <p className="text-[11px] leading-snug text-muted-foreground">
          A pack is read into memory whole, so one is kept to {formatPackBytes(PACK_LIMITS.totalBytes)}. An imported Python pack is used by the next Python step; one that is locked to its files still checks them. Importing from an address needs a server that allows this Studio to read it
          (any static file server with CORS on does).
        </p>
      </div>
    </Card>
  );
}
