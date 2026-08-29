import { DropZone } from "@/components/studio/datahub/DropZone";
import { FormatBadge } from "@/components/studio/datahub/FormatBadge";
import { FormatMatrix } from "@/components/studio/datahub/FormatMatrix";
import { ImportFromUrl } from "@/components/studio/datahub/ImportFromUrl";
import { KaggleImportPanel } from "@/components/studio/datahub/KaggleImportPanel";
import {
  ImportQueue,
  type ImportQueueItem,
} from "@/components/studio/datahub/ImportQueue";
import { PreviewRouter } from "@/components/studio/datahub/PreviewRouter";
import { EDAPanel } from "@/components/studio/datahub/EDAPanel";
import { StorageManager } from "@/components/studio/datahub/StorageManager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { MediaMeta } from "@/hooks/use-format-parser";
import { useFormatParser } from "@/hooks/use-format-parser";
import { useToast } from "@/hooks/use-toast";
import { bumpCounter, logActivity, useAccountStore } from "@/lib/account-store";
import type {
  DatabaseConnectionPublic,
  DatabaseDatasetBinding,
  DatabaseEngine,
  DatabaseRowsResult,
  SchemaSnapshot,
  TableMeta,
  TableRef,
} from "@/lib/database/types";
import {
  archiveBaseName,
  joinFolderPath,
  splitEntryPath,
} from "@/lib/dataHub/archivePath";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import type { DroppedFile } from "@/lib/dataHub/dropEntries";
import "@/lib/dataHub/formats";
import { detectFileFormat } from "@/lib/dataHub/formats/detectFile";
import {
  acceptInputAttribute,
  acceptPickerTypes,
  allFormats,
  getFormat,
} from "@/lib/dataHub/formats/registry";
import {
  INLINE_SPILL_PREVIEW_ROWS,
  shouldSpillInline,
} from "@/lib/dataHub/inlineSpill";
import { delimiterForFormat } from "@/lib/dataHub/lineCursorFormat";
import {
  buildManifestTable,
  unionExtraHeaders,
  type ManifestRowInput,
} from "@/lib/dataHub/parse/manifestRows";
import { parseDatasetViaPyodide } from "@/lib/dataHub/pyodideBridge";
import { deleteBlob, getBlob, storeBlob } from "@/lib/dataHub/storage";
import type { DataRegistry, DataSource, LoadedFile } from "@/lib/dataHub/types";
import {
  CursorDataSource,
  INLINE_THRESHOLD_BYTES,
  RowIndex,
  type DataHubCell,
  type InlineDataSource,
} from "@/lib/dataHub/types";
import { dispatchTabularParse } from "@/lib/dataHub/workers/tabularDispatch";
import {
  getActiveProject,
  removeAsset,
  setActiveAsset,
  subscribeProject,
  upsertAsset,
  type ProjectAsset,
} from "@/lib/project-store";
import {
  CheckCircle,
  CloudDownload,
  Database,
  FileText,
  FileUp,
  Filter,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  PlugZap,
  RefreshCw,
  Rows3,
  Save,
  Server,
  ShieldCheck,
  Table,
  Trash2,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

function parseJSONTable(text: string): {
  headers: string[];
  rows: (string | number)[][];
} {
  const parsed = JSON.parse(text);
  const source = Array.isArray(parsed)
    ? parsed
    : Object.values(parsed || {}).find((value) => Array.isArray(value)) || [
        parsed,
      ];
  const records = (source as unknown[]).filter(
    (value) => value && typeof value === "object" && !Array.isArray(value),
  ) as Record<string, unknown>[];
  const headers = Array.from(
    new Set(records.flatMap((record) => Object.keys(record))),
  );
  const rows = records.map((record) =>
    headers.map((header) => {
      const value = record[header];
      if (typeof value === "number") return value;
      if (typeof value === "string") {
        const n = Number(value);
        return Number.isNaN(n) || value.trim() === "" ? value : n;
      }
      if (typeof value === "boolean") return value ? "true" : "false";
      if (value == null) return "";
      return JSON.stringify(value);
    }),
  );
  return { headers, rows };
}

function detectDtype(col: (string | number)[]): string {
  const nums = col.filter((v) => typeof v === "number" || !isNaN(Number(v)));
  if (nums.length === col.length) return "float64";
  if (nums.length === 0) return "object";
  return "mixed";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const MAX_READ_BYTES = 50 * 1024 * 1024; // 50 MB guard to avoid reading huge files into memory.
const MAX_ARCHIVE_DEPTH = 3; // caps zip-in-zip-in-zip recursion

const supportedFormatLabels = Array.from(
  new Set([
    ...allFormats()
      .filter((f) => f.capabilities.fullParse)
      .map((f) => f.label),
    "Database",
  ]),
);

const databaseEngines: { value: DatabaseEngine; label: string }[] = [
  { value: "postgres", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "mongodb", label: "MongoDB" },
  { value: "redshift", label: "Redshift" },
  { value: "snowflake", label: "Snowflake" },
  { value: "bigquery", label: "BigQuery" },
  { value: "mssql", label: "SQL Server" },
  { value: "http", label: "REST API" },
  { value: "vector", label: "Vector DB" },
];

type HttpAuthMode = "none" | "bearer" | "header" | "basic";
type VectorProvider = "qdrant" | "chroma" | "pinecone";

interface DatabaseFormState {
  name: string;
  engine: DatabaseEngine;
  host: string;
  port: string;
  database: string;
  schema: string;
  username: string;
  password: string;
  connectionString: string;
  ssl: boolean;
  adminMode: boolean;
  account: string;
  warehouse: string;
  role: string;
  projectId: string;
  dataset: string;
  location: string;
  serviceAccountJson: string;
  privateKey: string;
  // REST API ("http") connector
  baseUrl: string;
  recordsPath: string;
  paginationStrategy: "none" | "offset" | "page";
  pageParam: string;
  limitParam: string;
  authMode: HttpAuthMode;
  headerName: string;
  token: string;
  // Vector DB connector
  vectorProvider: VectorProvider;
  collection: string;
  namespace: string;
}

function defaultPort(engine: DatabaseEngine): string {
  if (engine === "postgres" || engine === "redshift") return "5432";
  if (engine === "mysql") return "3306";
  if (engine === "mongodb") return "27017";
  if (engine === "mssql") return "1433";
  return "";
}

function initialDatabaseForm(
  engine: DatabaseEngine = "postgres",
): DatabaseFormState {
  return {
    name: "",
    engine,
    host: "",
    port: defaultPort(engine),
    database: "",
    schema: engine === "postgres" ? "public" : "",
    username: "",
    password: "",
    connectionString: "",
    ssl:
      engine === "redshift" || engine === "snowflake" || engine === "bigquery",
    adminMode: false,
    account: "",
    warehouse: "",
    role: "",
    projectId: "",
    dataset: "",
    location: "",
    serviceAccountJson: "",
    privateKey: "",
    baseUrl: "",
    recordsPath: "",
    paginationStrategy: "none",
    pageParam: "",
    limitParam: "",
    authMode: "none",
    headerName: "",
    token: "",
    vectorProvider: "qdrant",
    collection: "",
    namespace: "",
  };
}

function tableDisplayName(ref: TableRef): string {
  return (
    ref.displayName ||
    [ref.database, ref.schema, ref.name].filter(Boolean).join(".")
  );
}

interface DataHubViewProps {
  dataRegistry: DataRegistry;
  onDataRegistryChange: React.Dispatch<React.SetStateAction<DataRegistry>>;
  /** From Settings > Data Analysis. "off" disables the Overview tab entirely. */
  edaMode?: "off" | "quick" | "complete";
}

interface PickedFileHandle {
  getFile(): Promise<File>;
}

interface PickedFileEntry extends PickedFileHandle {
  kind: "file";
  name: string;
}

interface PickedDirectoryHandle {
  kind: "directory";
  name: string;
  entries(): AsyncIterableIterator<
    [string, PickedFileEntry | PickedDirectoryHandle]
  >;
}

type FilePickerWindow = Window & {
  showOpenFilePicker?: (options: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<PickedFileHandle[]>;
  showDirectoryPicker?: () => Promise<PickedDirectoryHandle>;
};
// ─── Main Component ───────────────────────────────────────────────────────────
// Memoized: Studio keeps every tab mounted simultaneously as siblings under
// one top-level page component, so without this, unrelated state changes
// elsewhere (e.g. cursor position in the Code tab) re-render this whole view
// — including the full-dataset scans below — even while Data Hub isn't the
// active tab. `dataRegistry`/`onDataRegistryChange` are stable across those
// unrelated re-renders (state + setState from page.tsx), so memo bails out.
export const DataHubView = memo(function DataHubView({
  dataRegistry,
  onDataRegistryChange,
  edaMode = "quick",
}: DataHubViewProps) {
  // Internal file list keeps full LoadedFile shape (with file/text/parsed)
  const [internalFiles, setInternalFiles] = useState<LoadedFile[]>([]);
  const [selectedInternalFile, setSelectedInternalFile] =
    useState<LoadedFile | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedOps, setSelectedOps] = useState<string[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [appliedOps, setAppliedOps] = useState<string[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<(string | number)[][]>([]);
  const [previewTab, setPreviewTab] = useState<"table" | "overview">(
    edaMode === "off" ? "table" : "overview",
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const {
    parseText: workerParseText,
    parseBinary: workerParseBinary,
    parseMediaMeta: workerParseMediaMeta,
    indexFile,
    extractArchive,
  } = useFormatParser();
  const [importQueue, setImportQueue] = useState<ImportQueueItem[]>([]);
  const hydratedSpillKeysRef = useRef<Set<string>>(new Set());

  const pushQueueItem = useCallback((item: ImportQueueItem) => {
    setImportQueue((prev) => [...prev, item]);
  }, []);
  const updateQueueItem = useCallback(
    (id: string, patch: Partial<ImportQueueItem>) => {
      setImportQueue((prev) =>
        prev.map((it) => (it.id === id ? { ...it, ...patch } : it)),
      );
    },
    [],
  );
  const dismissQueueItem = useCallback((id: string) => {
    setImportQueue((prev) => prev.filter((it) => it.id !== id));
  }, []);
  const finishQueueItem = useCallback(
    (id: string, patch: Partial<ImportQueueItem>) => {
      updateQueueItem(id, patch);
      setTimeout(() => dismissQueueItem(id), 4000);
    },
    [updateQueueItem, dismissQueueItem],
  );
  const getValidToken = useAccountStore((state) => state.getValidToken);
  const [databasePanelOpen, setDatabasePanelOpen] = useState(false);
  const [storageManagerOpen, setStorageManagerOpen] = useState(false);
  const [formatMatrixOpen, setFormatMatrixOpen] = useState(false);
  const [importFromUrlOpen, setImportFromUrlOpen] = useState(false);
  const [kaggleImportOpen, setKaggleImportOpen] = useState(false);
  const [databaseConnections, setDatabaseConnections] = useState<
    DatabaseConnectionPublic[]
  >([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState<
    string | null
  >(null);
  const [databaseSchema, setDatabaseSchema] = useState<SchemaSnapshot | null>(
    null,
  );
  const [selectedTable, setSelectedTable] = useState<TableMeta | null>(null);
  const [databasePreview, setDatabasePreview] =
    useState<DatabaseRowsResult | null>(null);
  const [databaseForm, setDatabaseForm] = useState<DatabaseFormState>(() =>
    initialDatabaseForm(),
  );
  const [databaseBusy, setDatabaseBusy] = useState(false);
  const [databaseStatus, setDatabaseStatus] = useState<string>("");
  const [projectAssets, setProjectAssets] = useState<ProjectAsset[]>([]);

  // Track imported tables per connection
  const [importedTableKeys, setImportedTableKeys] = useState<Set<string>>(
    new Set(),
  );

  // Helper to build a unique key for a table within a connection
  const tableKey = useCallback((connectionId: string, ref: TableRef) => {
    return `${connectionId}::${tableDisplayName(ref)}`;
  }, []);

  useEffect(() => {
    const syncAssets = () => {
      setProjectAssets(Object.values(getActiveProject()?.assets ?? {}));
    };
    syncAssets();
    return subscribeProject(() => syncAssets());
  }, []);

  const databaseApi = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const token = await getValidToken();
      if (!token) throw new Error("Sign in is required to connect databases.");
      const res = await fetch(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {}),
        },
      });
      const contentType = res.headers.get("content-type") || "";
      const body = contentType.includes("application/json")
        ? await res.json()
        : null;
      if (!res.ok)
        throw new Error(body?.error || `Request failed with ${res.status}`);
      return body as T;
    },
    [getValidToken],
  );

  const loadDatabaseConnections = useCallback(async () => {
    setDatabaseBusy(true);
    try {
      const data = await databaseApi<{
        connections: DatabaseConnectionPublic[];
      }>("/api/studio/database/connections");
      setDatabaseConnections(data.connections);
      const nextId =
        selectedConnectionId &&
        data.connections.some((c) => c.id === selectedConnectionId)
          ? selectedConnectionId
          : (data.connections[0]?.id ?? null);
      setSelectedConnectionId(nextId);
      const selected = data.connections.find((c) => c.id === nextId);
      setDatabaseSchema(selected?.schemaCache ?? null);
    } catch (err) {
      toast({
        title: "Could not load database connections",
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDatabaseBusy(false);
    }
  }, [databaseApi, selectedConnectionId, toast]);

  const openDatabasePanel = useCallback(() => {
    setDatabasePanelOpen(true);
    void loadDatabaseConnections();
  }, [loadDatabaseConnections]);

  const saveDatabaseConnection = useCallback(async () => {
    setDatabaseBusy(true);
    setDatabaseStatus("Saving connection...");
    try {
      const config = {
        host: databaseForm.host || undefined,
        port: databaseForm.port ? Number(databaseForm.port) : undefined,
        database: databaseForm.database || undefined,
        schema: databaseForm.schema || undefined,
        username: databaseForm.username || undefined,
        ssl: databaseForm.ssl,
        connectionString: databaseForm.connectionString || undefined,
        account: databaseForm.account || undefined,
        warehouse: databaseForm.warehouse || undefined,
        role: databaseForm.role || undefined,
        projectId: databaseForm.projectId || undefined,
        dataset: databaseForm.dataset || undefined,
        location: databaseForm.location || undefined,
        baseUrl: databaseForm.baseUrl || undefined,
        recordsPath: databaseForm.recordsPath || undefined,
        paginationStrategy:
          databaseForm.engine === "http"
            ? databaseForm.paginationStrategy
            : undefined,
        pageParam: databaseForm.pageParam || undefined,
        limitParam: databaseForm.limitParam || undefined,
        authMode:
          databaseForm.engine === "http" ? databaseForm.authMode : undefined,
        headerName: databaseForm.headerName || undefined,
        vectorProvider:
          databaseForm.engine === "vector"
            ? databaseForm.vectorProvider
            : undefined,
        collection: databaseForm.collection || undefined,
        namespace: databaseForm.namespace || undefined,
      };
      const secrets = {
        password: databaseForm.password || undefined,
        connectionString: databaseForm.connectionString || undefined,
        serviceAccountJson: databaseForm.serviceAccountJson || undefined,
        privateKey: databaseForm.privateKey || undefined,
        token: databaseForm.token || undefined,
      };
      const name =
        databaseForm.name.trim() ||
        `${databaseEngines.find((e) => e.value === databaseForm.engine)?.label || databaseForm.engine} connection`;
      const data = await databaseApi<{ connection: DatabaseConnectionPublic }>(
        "/api/studio/database/connections",
        {
          method: "POST",
          body: JSON.stringify({
            name,
            engine: databaseForm.engine,
            adminMode: databaseForm.adminMode,
            config,
            secrets,
          }),
        },
      );
      setDatabaseConnections((prev) => [
        data.connection,
        ...prev.filter((c) => c.id !== data.connection.id),
      ]);
      setSelectedConnectionId(data.connection.id);
      setDatabaseForm(initialDatabaseForm(databaseForm.engine));
      setDatabaseStatus("Connection saved.");
      toast({
        title: "Database connection saved",
        description: `${data.connection.name} is ready for schema discovery.`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setDatabaseStatus(message);
      toast({ title: "Could not save connection", description: message });
    } finally {
      setDatabaseBusy(false);
    }
  }, [databaseApi, databaseForm, toast]);

  const testDatabaseConnection = useCallback(
    async (connectionId: string) => {
      setDatabaseBusy(true);
      setDatabaseStatus("Testing connection...");
      try {
        const data = await databaseApi<{
          ok: boolean;
          message?: string;
          error?: string;
        }>(`/api/studio/database/connections/${connectionId}/test`, {
          method: "POST",
          body: "{}",
        });
        setDatabaseStatus(data.message || "Connection succeeded.");
        toast({
          title: "Connection test passed",
          description: data.message || "The database responded successfully.",
        });
        await loadDatabaseConnections();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDatabaseStatus(message);
        toast({ title: "Connection test failed", description: message });
      } finally {
        setDatabaseBusy(false);
      }
    },
    [databaseApi, loadDatabaseConnections, toast],
  );

  const loadDatabaseSchema = useCallback(
    async (connectionId: string, refresh = false) => {
      setDatabaseBusy(true);
      setDatabaseStatus(refresh ? "Refreshing schema..." : "Loading schema...");
      try {
        const data = await databaseApi<{ schema: SchemaSnapshot }>(
          `/api/studio/database/connections/${connectionId}/schema${refresh ? "?refresh=true" : ""}`,
        );
        setDatabaseSchema(data.schema);
        setSelectedTable(null);
        setDatabasePreview(null);
        setDatabaseConnections((prev) =>
          prev.map((conn) =>
            conn.id === connectionId
              ? { ...conn, schemaCache: data.schema }
              : conn,
          ),
        );
        setDatabaseStatus("Schema loaded.");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDatabaseStatus(message);
        toast({ title: "Could not load schema", description: message });
      } finally {
        setDatabaseBusy(false);
      }
    },
    [databaseApi, toast],
  );

  const previewDatabaseTable = useCallback(
    async (connectionId: string, table: TableMeta) => {
      setDatabaseBusy(true);
      setSelectedTable(table);
      setDatabaseStatus("Loading preview...");
      try {
        const result = await databaseApi<DatabaseRowsResult>(
          `/api/studio/database/connections/${connectionId}/preview`,
          {
            method: "POST",
            body: JSON.stringify({
              tableRef: table.ref,
              limit: 200,
              format: "json",
            }),
          },
        );
        setDatabasePreview(result);
        setDatabaseStatus(`${result.rows.length} preview rows loaded.`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDatabaseStatus(message);
        toast({ title: "Could not preview table", description: message });
      } finally {
        setDatabaseBusy(false);
      }
    },
    [databaseApi, toast],
  );

  // ─── New generalized import function ──────────────────────────────────────
  const importDatabaseTable = useCallback(
    async (connectionId: string, table: TableMeta) => {
      const key = tableKey(connectionId, table.ref);
      if (importedTableKeys.has(key)) {
        toast({
          title: "Already imported",
          description: `${tableDisplayName(table.ref)} is already in your files.`,
        });
        return null;
      }

      setDatabaseBusy(true);
      setDatabaseStatus(`Importing ${tableDisplayName(table.ref)}...`);
      try {
        // Fetch preview if not already cached for this table
        const preview = await databaseApi<DatabaseRowsResult>(
          `/api/studio/database/connections/${connectionId}/preview`,
          {
            method: "POST",
            body: JSON.stringify({
              tableRef: table.ref,
              limit: 200,
              format: "json",
            }),
          },
        );

        const tokenResult = await databaseApi<{
          binding: DatabaseDatasetBinding;
          token: string;
        }>("/api/studio/database/datasets/token", {
          method: "POST",
          body: JSON.stringify({
            connectionId,
            tableRef: table.ref,
            rowCountEstimate:
              preview.rowCountEstimate ?? table.rowCountEstimate ?? null,
            previewLimit: preview.rows.length,
          }),
        });

        const id = tokenResult.binding.serverDatasetId;
        const name = tableDisplayName(table.ref);
        const blobKey = `dataset-${id}`;
        await persistDatasetBlob(blobKey, preview.headers, preview.rows);
        const source: DataSource = {
          access: "inline",
          id,
          name,
          headers: preview.headers,
          rows: preview.rows,
          records: preview.records,
          parsed: { headers: preview.headers, rows: preview.rows },
          format: "database",
          size: 0,
          addedAt: Date.now(),
          sourceKind: "databaseQuery",
          connectionId,
          serverDatasetId: id,
          tableRef: table.ref,
          queryBacked: true,
          rowCountEstimate:
            preview.rowCountEstimate ?? table.rowCountEstimate ?? null,
          databaseToken: tokenResult.token,
          blobKey,
        };

        const asset = upsertAsset({
          id,
          type: "dataSource",
          name,
          status: "ready",
          module: "dataHub",
          metadata: {
            format: "database",
            rowCount: source.rows.length,
            columnCount: source.headers.length,
            blobKey,
            schema: { headers: source.headers },
          },
        });
        const assetId = asset?.id || id;

        const loaded: LoadedFile = {
          id: source.id || genId(),
          name,
          file: new File([], `${name}.database`),
          size: source.size ?? 0,
          parsed: { headers: source.headers, rows: source.rows },
          type: "database",
          databaseBinding: tokenResult.binding,
          databaseToken: tokenResult.token,
          blobKey,
        };

        setInternalFiles((prev) => [
          loaded,
          ...prev.filter(
            (file) => !(file.name === name && file.type === "database"),
          ),
        ]);

        onDataRegistryChange((prev) => ({
          sources: [
            source,
            ...prev.sources.filter((item) => item.id !== assetId),
          ],
          activeId: assetId,
        }));

        // Mark as imported
        setImportedTableKeys((prev) => new Set(prev).add(key));

        bumpCounter("datasetsLoaded");
        logActivity(`Imported database table ${name}`);
        toast({
          title: "Table imported",
          description: `${name} added to your files.`,
        });
        return assetId;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        toast({
          title: `Could not import ${tableDisplayName(table.ref)}`,
          description: message,
        });
        return null;
      } finally {
        setDatabaseBusy(false);
      }
    },
    [databaseApi, onDataRegistryChange, toast, importedTableKeys, tableKey],
  );

  // ─── Delete connection ─────────────────────────────────────────────────────
  const deleteConnection = useCallback(
    async (connectionId: string) => {
      if (!window.confirm("Are you sure you want to delete this connection?"))
        return;
      setDatabaseBusy(true);
      try {
        await databaseApi(`/api/studio/database/connections/${connectionId}`, {
          method: "DELETE",
        });
        setDatabaseConnections((prev) =>
          prev.filter((c) => c.id !== connectionId),
        );
        // Remove imported keys for this connection
        setImportedTableKeys((prev) => {
          const newSet = new Set(prev);
          for (const key of newSet) {
            if (key.startsWith(`${connectionId}::`)) newSet.delete(key);
          }
          return newSet;
        });
        if (selectedConnectionId === connectionId) {
          setSelectedConnectionId(null);
          setDatabaseSchema(null);
          setSelectedTable(null);
          setDatabasePreview(null);
        }
        toast({
          title: "Connection deleted",
          description: "The connection has been removed.",
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        toast({ title: "Could not delete connection", description: message });
      } finally {
        setDatabaseBusy(false);
      }
    },
    [databaseApi, selectedConnectionId, toast],
  );

  // Restore lightweight dataset previews from the project manifest. The raw
  // File handle intentionally stays out of the manifest; the saved preview is
  // enough to reconnect Data Hub, dashboard, and Model Builder after reload.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Data Hub mirrors project registry updates into its local file preview list.
    setInternalFiles((previous) => {
      const existingKeys = new Set(
        previous.map((f) => `${f.name}::${f.folder ?? ""}`),
      );
      const restored = dataRegistry.sources
        .filter(
          (source) =>
            !previous.some(
              (file) =>
                file.name === source.name && file.folder === source.folderPath,
            ),
        )
        .map((source): LoadedFile => {
          const validTypes: LoadedFile["type"][] = [
            "csv",
            "tsv",
            "psv",
            "jsonl",
            "xml",
            "json",
            "txt",
            "xlsx",
            "parquet",
            "arrow",
            "avro",
            "sqlite",
            "pdf",
            "docx",
            "rtf",
            "srt",
            "vtt",
            "markdown",
            "html",
            "epub",
            "image",
            "tiff",
            "heic",
            "coco",
            "voc",
            "yolo",
            "labelme",
            "audio",
            "video",
            "geojson",
            "topojson",
            "kml",
            "kmz",
            "hdf5",
            "netcdf",
            "stata",
            "sas",
            "mat",
            "orc",
            "npy",
            "npz",
            "safetensors",
            "onnx",
            "tfrecord",
            "ply",
            "obj",
            "stl",
            "gltf",
            "glb",
            "nifti",
            "dicom",
            "binary",
            "database",
          ];
          const type = validTypes.includes(source.format as LoadedFile["type"])
            ? (source.format as LoadedFile["type"])
            : "csv";

          return {
            id: source.id || genId(),
            name: source.name,
            file: new File([], source.name),
            folder: source.folderPath,
            size: source.size ?? 0,
            parsed:
              source.access === "inline"
                ? { headers: source.headers, rows: source.rows }
                : { headers: source.headers, rows: [] },
            type,
            cursorBacked: source.access === "cursor",
            blobKey: source.access === "cursor" ? source.blobKey : undefined,
            rowIndex: source.access === "cursor" ? source.rowIndex : undefined,
          };
        });
      return restored.length ? [...previous, ...restored] : previous;
    });
  }, [dataRegistry.sources]);

  useEffect(() => {
    const needsHydration = internalFiles.filter(
      (f) => f.cursorBacked && f.blobKey && (f.parsed?.rows.length ?? 0) === 0,
    );
    if (!needsHydration.length) return;

    needsHydration.forEach(async (f) => {
      try {
        const source = dataRegistry.sources.find(
          (s) => s.access === "cursor" && s.id === f.id,
        );
        if (!source || source.access !== "cursor") return;
        const cursor = await openCursorForSource(source);
        const sampleRows = await cursor.getSampleRows(200);
        setInternalFiles((prev) =>
          prev.map((file) =>
            file.id === f.id
              ? {
                  ...file,
                  parsed: { headers: cursor.headers, rows: sampleRows },
                }
              : file,
          ),
        );
        // also refresh headers/rows table state if this file is currently selected
        setSelectedInternalFile((sel) =>
          sel?.id === f.id
            ? { ...sel, parsed: { headers: cursor.headers, rows: sampleRows } }
            : sel,
        );
      } catch {
        /* leave empty on failure */
      }
    });
  }, [internalFiles, dataRegistry.sources]);

  // Rehydrate inline datasets that were too large to persist in full and were
  // spilled to OPFS (see emitToRegistry / INLINE_MANIFEST_CAP_BYTES). Runs once
  // per spill key per session — the key is only ever set on sources restored
  // from a saved project, never on a freshly emitted in-memory source.
  useEffect(() => {
    const needsSpillHydration = dataRegistry.sources.filter(
      (s): s is InlineDataSource =>
        s.access === "inline" &&
        !!s.inlineSpillKey &&
        !hydratedSpillKeysRef.current.has(s.inlineSpillKey),
    );
    if (!needsSpillHydration.length) return;

    needsSpillHydration.forEach(async (source) => {
      const key = source.inlineSpillKey!;
      hydratedSpillKeysRef.current.add(key);
      try {
        const blob = await getBlob(key);
        if (!blob) return;
        const full = JSON.parse(await blob.text()) as {
          headers: string[];
          rows: DataHubCell[][];
          records: Record<string, DataHubCell>[];
        };
        onDataRegistryChange((prev) => ({
          ...prev,
          sources: prev.sources.map((s) =>
            s.id === source.id
              ? {
                  ...s,
                  headers: full.headers,
                  rows: full.rows,
                  records: full.records,
                  parsed: { headers: full.headers, rows: full.rows },
                }
              : s,
          ),
        }));
      } catch {
        hydratedSpillKeysRef.current.delete(key); // allow retry on next change
      }
    });
  }, [dataRegistry.sources, onDataRegistryChange]);

  // Expose stable aliases for the rest of the component
  const loadedFiles = internalFiles;
  const selectedFile = selectedInternalFile;

  // Helper to generate short IDs
  const genId = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2);

  async function persistDatasetBlob(
    blobKey: string,
    headers: string[],
    rows: (string | number)[][],
  ) {
    await storeBlob(
      blobKey,
      new Blob([JSON.stringify({ headers, rows })], {
        type: "application/json",
      }),
    );
  }

  async function persistRowIndexBlob(blobKey: string, rowIndex: RowIndex) {
    await storeBlob(
      blobKey,
      new Blob([JSON.stringify(rowIndex)], {
        type: "application/json",
      }),
    );
  }

  // ─── Emit a LoadedFile (if it has parsed data) to the registry ───────────
  const emitToRegistry = useCallback(
    async (f: LoadedFile, id: string) => {
      if (!f.parsed) return;
      const blobKey = f.blobKey || `dataset-${id}`;
      if (!f.blobKey) {
        await persistDatasetBlob(blobKey, f.parsed.headers, f.parsed.rows);
        f.blobKey = blobKey;
      }
      const records = f.parsed.rows.map((row) => {
        const rec: Record<string, string | number> = {};
        f.parsed!.headers.forEach((h, i) => {
          rec[h] = row[i];
        });
        return rec;
      });
      const source: DataSource = {
        access: "inline",
        id,
        name: f.name,
        folderPath: f.folder,
        formatId: f.type,
        headers: f.parsed.headers,
        rows: f.parsed.rows,
        records,
        parsed: { headers: f.parsed.headers, rows: f.parsed.rows },
        format: f.type,
        size: f.size ?? f.file.size,
        blobKey,
        addedAt: Date.now(),
      };

      // Keep the live in-memory registry populated with the FULL dataset —
      // the manifest cap below only affects what gets persisted to localStorage.
      onDataRegistryChange((prev) => {
        const existingIdx = prev.sources.findIndex((s) => s.id === id);
        const sources =
          existingIdx >= 0
            ? prev.sources.map((s, i) => (i === existingIdx ? source : s))
            : [...prev.sources, source];
        return { sources, activeId: id };
      });

      const shouldSpill = shouldSpillInline(source.headers, source.rows);
      const inlineSpillKey = shouldSpill ? `inline-spill-${id}` : undefined;
      const persistedDataset: DataSource = shouldSpill
        ? {
            ...source,
            rows: source.rows.slice(0, INLINE_SPILL_PREVIEW_ROWS),
            records: source.records.slice(0, INLINE_SPILL_PREVIEW_ROWS),
            parsed: {
              headers: source.headers,
              rows: source.rows.slice(0, INLINE_SPILL_PREVIEW_ROWS),
            },
            inlineSpillKey,
          }
        : source;

      const asset = upsertAsset({
        id,
        type: "dataSource",
        name: f.name,
        status: "ready",
        module: "dataHub",
        metadata: {
          format: f.type,
          folderPath: f.folder,
          size: f.size ?? f.file.size,
          rowCount: source.rows.length,
          columnCount: source.headers.length,
          dataset: persistedDataset,
          blobKey,
          schema: { headers: f.parsed.headers },
        },
      });
      const assetId = asset?.id || id;
      setActiveAsset("datasetId", assetId);
      onDataRegistryChange((prev) => ({ ...prev, activeId: assetId }));

      if (shouldSpill && inlineSpillKey) {
        hydratedSpillKeysRef.current.add(inlineSpillKey);
        const payload = JSON.stringify({
          headers: source.headers,
          rows: source.rows,
          records: source.records,
        });
        storeBlob(
          inlineSpillKey,
          new Blob([payload], { type: "application/json" }),
        ).catch((err) => {
          toast({
            title: "Could not save full dataset offline",
            description: err instanceof Error ? err.message : String(err),
          });
        });
      }
    },
    [onDataRegistryChange, toast],
  );

  // ─── Media manifest rows (images/audio/video) ─────────────────────────────
  // Shared by addFile's per-file path and the folder-batch merge paths in
  // handleOpenFolder/handleDroppedFiles below — extracted so a whole folder of
  // labeled images can be merged into ONE manifest table instead of one
  // one-row dataset per file, without changing addFile's per-file contract.

  interface MediaBatchItem {
    row: ManifestRowInput;
    extraHeaders: string[];
    loaded: LoadedFile;
  }

  const buildMediaManifestRow = useCallback(
    async (
      file: File,
      folder: string | undefined,
      formatId: string,
      // Reuse the caller's queue item (addFile already pushed one for this
      // file) instead of creating a second, never-finished entry. Batch
      // callers (handleOpenFolder/handleDroppedFiles) omit this, so each
      // file in a folder import still gets its own progress entry.
      existingQueueId?: string,
    ): Promise<MediaBatchItem | null> => {
      const queueId = existingQueueId ?? genId();
      if (!existingQueueId) {
        pushQueueItem({ id: queueId, name: file.name, status: "reading" });
      }
      const id = genId();
      const mediaKey = `media-${id}`;
      try {
        await storeBlob(mediaKey, file);
        updateQueueItem(queueId, { status: "parsing" });
        const meta = await workerParseMediaMeta(file, formatId).catch(
          () => ({}) as MediaMeta,
        );
        const isImageFile =
          formatId === "image" || formatId === "tiff" || formatId === "heic";
        const isVolumeFile = formatId === "nifti" || formatId === "dicom";
        const manifestRow: ManifestRowInput = {
          sample_id: id,
          media_ref: mediaKey,
          file_name: file.name,
          folder: folder ?? "",
          size_bytes: file.size,
          label: folder ? folder.split("/").pop() || "" : "",
        };
        let extraHeaders: string[];
        if (isImageFile) {
          manifestRow.width = meta.width ?? "";
          manifestRow.height = meta.height ?? "";
          extraHeaders = ["width", "height", "label"];
          if (meta.georeferenced) {
            manifestRow.bbox = meta.bbox ? JSON.stringify(meta.bbox) : "";
            manifestRow.epsg_code = meta.epsgCode ?? "";
            extraHeaders = ["width", "height", "bbox", "epsg_code", "label"];
          }
        } else if (isVolumeFile) {
          if (formatId === "nifti") {
            manifestRow.width = meta.width ?? "";
            manifestRow.height = meta.height ?? "";
            manifestRow.depth = meta.depth ?? "";
            manifestRow.timepoints = meta.timepoints ?? "";
            manifestRow.voxel_dtype = meta.voxelDtype ?? "";
            manifestRow.pixel_dims = meta.pixelDims ? JSON.stringify(meta.pixelDims) : "";
            extraHeaders = [
              "width",
              "height",
              "depth",
              "timepoints",
              "voxel_dtype",
              "pixel_dims",
              "label",
            ];
          } else {
            manifestRow.rows = meta.rows ?? "";
            manifestRow.columns = meta.columns ?? "";
            manifestRow.modality = meta.modality ?? "";
            manifestRow.bits_allocated = meta.bitsAllocated ?? "";
            extraHeaders = ["rows", "columns", "modality", "bits_allocated", "label"];
          }
        } else {
          manifestRow.duration_s = meta.durationSec ?? "";
          manifestRow.sample_rate = meta.sampleRate ?? "";
          manifestRow.channels = meta.channels ?? "";
          manifestRow.codec = meta.codec ?? "";
          manifestRow.title = meta.title ?? "";
          manifestRow.artist = meta.artist ?? "";
          extraHeaders = [
            "duration_s",
            "sample_rate",
            "channels",
            "codec",
            "title",
            "artist",
            "label",
          ];
        }
        const { headers, rows } = buildManifestTable([manifestRow], extraHeaders);
        const loaded: LoadedFile = {
          id,
          name: file.name,
          file,
          folder,
          size: file.size,
          type: formatId as LoadedFile["type"],
          parsed: { headers, rows },
        };
        finishQueueItem(queueId, { status: "done" });
        return { row: manifestRow, extraHeaders, loaded };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateQueueItem(queueId, { status: "error", error: message });
        toast({ title: "Failed to load media file", description: message });
        deleteBlob(mediaKey).catch(() => {});
        return null;
      }
    },
    [pushQueueItem, updateQueueItem, finishQueueItem, workerParseMediaMeta, toast],
  );

  // Registers a (possibly merged) media manifest LoadedFile into the file
  // browser + project registry — the tail end shared by a single media file
  // and a merged folder-batch dataset alike.
  const registerMediaResult = useCallback(
    (loaded: LoadedFile) => {
      setInternalFiles((prev) => {
        const idx = prev.findIndex(
          (f) => f.name === loaded.name && f.folder === loaded.folder,
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = loaded;
          return next;
        }
        return [...prev, loaded];
      });
      emitToRegistry(loaded, loaded.id);
      bumpCounter("datasetsLoaded");
      logActivity(`Loaded dataset ${loaded.name}`);
    },
    [emitToRegistry],
  );

  // Merges N per-file media manifest rows (gathered while walking a folder)
  // into ONE manifest table/dataset, so a folder of class-labeled images
  // (train/cats/*.jpg, train/dogs/*.jpg) becomes one trainable N-row dataset
  // instead of N one-row datasets.
  const buildMergedMediaLoaded = useCallback(
    (items: MediaBatchItem[], batchName: string): LoadedFile => {
      const headersUnion = unionExtraHeaders(items.map((it) => it.extraHeaders));
      const { headers, rows } = buildManifestTable(items.map((it) => it.row), headersUnion);
      const size = items.reduce(
        (sum, it) => sum + (typeof it.row.size_bytes === "number" ? it.row.size_bytes : 0),
        0,
      );
      return {
        id: genId(),
        name: batchName,
        file: new File([], batchName),
        folder: undefined,
        size,
        type: items[0].loaded.type,
        parsed: { headers, rows },
      };
    },
    [],
  );

  // Picks a dataset name for a merged batch: the shared top-level folder
  // segment if every item came from the same root, otherwise a generic
  // fallback (drag-and-drop has no single canonical root the way a directory
  // picker's dirHandle.name does — a user can drag multiple sibling folders
  // or loose files together in one drop).
  function resolveBatchName(folders: (string | undefined)[], count: number): string {
    const roots = new Set(
      folders.map((f) => (f ? f.split("/")[0] : "")).filter(Boolean),
    );
    if (roots.size === 1) return [...roots][0]!;
    return `Imported media (${count} files)`;
  }

  // ─── Load file content ────────────────────────────────────────────────────
  // addFileRef lets the archive branch recurse (unzip -> addFile each entry)
  // without addFile referencing its own useCallback binding directly.
  const addFileRef = useRef<
    (
      file: File,
      folder?: string,
      archiveDepth?: number,
    ) => Promise<{ loaded: LoadedFile; id: string }>
  >(null!);

  const addFile = useCallback(
    async (
      file: File,
      folder?: string,
      archiveDepth = 0,
    ): Promise<{ loaded: LoadedFile; id: string }> => {
      const queueId = genId();
      pushQueueItem({ id: queueId, name: file.name, status: "reading" });

      const detection = await detectFileFormat(file);
      if (detection.mismatchWarning) {
        toast({
          title: "Format looks different than its extension",
          description: detection.mismatchWarning,
        });
      }
      const formatId = detection.formatId;
      const descriptor = getFormat(formatId);
      const isCsv = formatId === "csv";
      const isTsv = formatId === "tsv";
      const isPsv = formatId === "psv";
      const isJsonl = formatId === "jsonl";
      const isXml = formatId === "xml";
      const isJson = formatId === "json";
      const isTxt = formatId === "txt";
      const isArchive =
        formatId === "zip" || formatId === "gzip" || formatId === "tar";
      const isBinaryTabular =
        formatId === "xlsx" ||
        formatId === "parquet" ||
        formatId === "arrow" ||
        formatId === "avro" ||
        formatId === "sqlite" ||
        formatId === "pdf" ||
        formatId === "docx" ||
        formatId === "hdf5" ||
        formatId === "netcdf" ||
        formatId === "npy" ||
        formatId === "npz" ||
        formatId === "safetensors" ||
        formatId === "onnx" ||
        formatId === "ply" ||
        formatId === "obj" ||
        formatId === "stl" ||
        formatId === "gltf" ||
        formatId === "glb";
      const isPyodideBridge =
        formatId === "stata" ||
        formatId === "sas" ||
        formatId === "mat" ||
        formatId === "orc" ||
        formatId === "tfrecord";
      const isDocText =
        formatId === "rtf" ||
        formatId === "srt" ||
        formatId === "vtt" ||
        formatId === "markdown";
      const isAnnotation =
        formatId === "coco" ||
        formatId === "voc" ||
        formatId === "yolo" ||
        formatId === "labelme";
      const isGeoText = formatId === "geojson" || formatId === "topojson";
      const isMainThreadDoc =
        formatId === "html" ||
        formatId === "epub" ||
        formatId === "kml" ||
        formatId === "kmz";
      const isImage =
        formatId === "image" || formatId === "tiff" || formatId === "heic";
      const isAudioVideo = formatId === "audio" || formatId === "video";
      // NIfTI/DICOM scans routinely exceed MAX_READ_BYTES (a 4D fMRI series can be
      // hundreds of MB to multi-GB) — readNiftiMeta/readDicomMeta only ever read a
      // small bounded header prefix, never the whole file, so — like isAudioVideo —
      // this must stay exempt from the size guard below or large scans silently fall
      // into the opaque-blob bucket and never reach the manifest branch at all.
      const isVolume = formatId === "nifti" || formatId === "dicom";
      // Plain raster images only — tiff/heic metadata readers still read the
      // whole file into memory (see mediaDispatch.ts), so they stay behind
      // the size guard below until those readers do header-only reads.
      const isSafeRasterImage = formatId === "image";
      const canCursor = descriptor?.sizeStrategy === "line-cursor";

      if (isArchive) {
        if (archiveDepth >= MAX_ARCHIVE_DEPTH) {
          const message = `Archive nesting too deep (max ${MAX_ARCHIVE_DEPTH} levels).`;
          updateQueueItem(queueId, { status: "error", error: message });
          return { loaded: null as unknown as LoadedFile, id: "" };
        }
        try {
          updateQueueItem(queueId, { status: "extracting" });
          const entries = await extractArchive(file, formatId);
          updateQueueItem(queueId, { status: "parsing" });
          const baseName = archiveBaseName(file.name);
          let firstLoaded: LoadedFile | null = null;
          let firstId = "";
          for (const entry of entries) {
            const { dir, base } = splitEntryPath(entry.path);
            if (!base) continue;
            const entryFolder = joinFolderPath(folder, baseName, dir);
            const entryFile = new File([entry.data as BlobPart], base);
            const result = await addFileRef.current(
              entryFile,
              entryFolder,
              archiveDepth + 1,
            );
            if (result.loaded && !firstLoaded) {
              firstLoaded = result.loaded;
              firstId = result.id;
            }
          }
          finishQueueItem(queueId, { status: "done" });
          return {
            loaded: firstLoaded ?? (null as unknown as LoadedFile),
            id: firstId,
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          updateQueueItem(queueId, { status: "error", error: message });
          toast({ title: "Failed to extract archive", description: message });
          return { loaded: null as unknown as LoadedFile, id: "" };
        }
      }

      if (
        file.size > MAX_READ_BYTES &&
        !canCursor &&
        !isBinaryTabular &&
        !isMainThreadDoc &&
        !isPyodideBridge &&
        !isSafeRasterImage &&
        !isAudioVideo &&
        !isVolume
      ) {
        const id = genId();
        const blobKey = `dataset-${id}`;
        try {
          await storeBlob(blobKey, file);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          updateQueueItem(queueId, { status: "error", error: message });
          toast({ title: "Failed to store large file", description: message });
          return { loaded: null as unknown as LoadedFile, id: "" };
        }
        const loaded: LoadedFile = {
          id,
          name: file.name,
          file,
          folder,
          size: file.size,
          type: "binary",
          formatId,
          blobKey,
        };
        setInternalFiles((prev) => {
          const idx = prev.findIndex(
            (f) => f.name === file.name && f.folder === folder,
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = loaded;
            return next;
          }
          return [...prev, loaded];
        });
        finishQueueItem(queueId, { status: "done" });
        toast({
          title: "Large file stored without preview",
          description: `${file.name} is ${formatBytes(file.size)}, above the ${formatBytes(MAX_READ_BYTES)} preview limit for this format.`,
        });
        return { loaded, id };
      }

      // Determine if we should use cursor for CSV/TSV
      const useCursor = canCursor && file.size > INLINE_THRESHOLD_BYTES;

      if (useCursor) {
        const id = genId();
        const blobKey = `dataset-${id}`;
        try {
          // 1. Store file in OPFS
          await storeBlob(blobKey, file);

          // 2. Build row index via worker
          updateQueueItem(queueId, { status: "indexing", progressRows: 0 });
          const index = await indexFile(file, (doneRows) =>
            updateQueueItem(queueId, { progressRows: doneRows }),
          );
          // const index = await indexFile(file);

          const rowIndexKey = `${blobKey}.rowIndex`;
          await persistRowIndexBlob(rowIndexKey, index);

          // 3. Extract first 200 rows for preview
          updateQueueItem(queueId, { status: "parsing" });
          const byteEnd = index.offsets[200] ?? file.size;
          const slice = file.slice(0, byteEnd);
          const previewText = await slice.text();
          const cursorDelimiter = delimiterForFormat(formatId);
          const cursorParseOptions = cursorDelimiter
            ? { delimiter: cursorDelimiter }
            : undefined;
          const previewData = await workerParseText(
            previewText,
            formatId,
            cursorParseOptions,
          ).catch(() =>
            dispatchTabularParse(formatId, previewText, cursorParseOptions),
          );

          // 4. Create CursorDataSource and emit to registry
          const source: CursorDataSource = {
            access: "cursor",
            id,
            name: file.name,
            folderPath: folder,
            formatId,
            headers: previewData.headers,
            blobKey,
            rowIndexKey,
            rowIndex: index,
            totalRows: index.totalRows,
            format: formatId,
            size: file.size,
            addedAt: Date.now(),
          };
          onDataRegistryChange((prev) => {
            const newState = {
              sources: [...prev.sources, source],
              activeId: id,
            };
            return newState;
          });
          const asset = upsertAsset({
            id,
            type: "dataSource",
            name: source.name,
            status: "ready",
            module: "dataHub",
            metadata: {
              format: source.format,
              folderPath: folder,
              size: file.size,
              rowCount: source.totalRows,
              columnCount: source.headers.length,
              blobKey,
              rowIndexKey,
              schema: { headers: source.headers },
            },
          });
          setActiveAsset("datasetId", asset?.id || id);

          // 5. Create LoadedFile for UI (preview only)
          const loaded: LoadedFile = {
            id,
            name: file.name,
            file, // keep reference; size from file.size
            folder,
            size: file.size,
            type: formatId as LoadedFile["type"],
            parsed: previewData, // only first 200 rows
            cursorBacked: true,
            blobKey,
            rowIndexKey,
            rowIndex: index,
          };
          setInternalFiles((prev) => {
            const idx = prev.findIndex(
              (f) => f.name === file.name && f.folder === folder,
            );
            if (idx >= 0) {
              // Replace placeholder with the real loaded file (has actual preview rows)
              const next = [...prev];
              next[idx] = loaded;
              return next;
            }
            return [...prev, loaded];
          });
          setSelectedInternalFile(loaded);
          setHeaders(previewData.headers);
          setRows(previewData.rows); // preview rows for table
          bumpCounter("datasetsLoaded");
          logActivity(`Loaded dataset ${file.name} (cursor mode)`);
          finishQueueItem(queueId, { status: "done" });
          return { loaded, id };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          updateQueueItem(queueId, { status: "error", error: message });
          toast({
            title: "Failed to load file in cursor mode",
            description: message,
          });
          // Cleanup OPFS if failed
          deleteBlob(blobKey).catch(() => {});
          return { loaded: null as unknown as LoadedFile, id: "" };
        }
      }

      // ---------- Media path: stores the file as a blob, then builds a one-row
      // manifest dataset from its metadata (image dimensions/EXIF, or audio/video
      // duration/codec/tags). Folder-batch imports (handleOpenFolder/
      // handleDroppedFiles) call buildMediaManifestRow directly instead, so they
      // can merge many files into one dataset — see registerMediaResult. ----------
      if (isImage || isAudioVideo || isVolume) {
        const result = await buildMediaManifestRow(file, folder, formatId, queueId);
        if (!result) {
          return { loaded: null as unknown as LoadedFile, id: "" };
        }
        registerMediaResult(result.loaded);
        return { loaded: result.loaded, id: result.loaded.id };
      }

      // ---------- Inline path (existing) ----------
      try {
        const isTabularText =
          isCsv ||
          isTsv ||
          isPsv ||
          isJsonl ||
          isXml ||
          isJson ||
          isDocText ||
          isAnnotation ||
          isGeoText;
        const loaded: LoadedFile = {
          id: genId(),
          name: file.name,
          file,
          folder,
          size: file.size,
          type:
            isTabularText ||
            isBinaryTabular ||
            isMainThreadDoc ||
            isPyodideBridge
              ? (formatId as LoadedFile["type"])
              : isTxt
                ? "txt"
                : "binary",
          formatId,
        };

        if (isTabularText || isTxt) {
          updateQueueItem(queueId, { status: "parsing" });
          const text = await file.text();
          loaded.text = text;
          if (isTabularText) {
            const delimiter = delimiterForFormat(formatId);
            const parseOptions = { delimiter, fileName: file.name };
            try {
              loaded.parsed = await workerParseText(
                text,
                formatId,
                parseOptions,
              );
            } catch {
              try {
                loaded.parsed = dispatchTabularParse(
                  formatId,
                  text,
                  parseOptions,
                );
              } catch {}
            }
          } else {
            // Plain .txt has no tabular shape, but still needs a `parsed` value —
            // it's what gates persistence to the project registry below. Without
            // it the file previews fine this session but silently isn't saved.
            loaded.parsed = {
              headers: ["file_name", "size_bytes", "char_count", "line_count"],
              rows: [[file.name, file.size, text.length, text.split("\n").length]],
            };
          }
        }

        if (isBinaryTabular) {
          updateQueueItem(queueId, { status: "parsing" });
          try {
            const result = await workerParseBinary(
              file,
              formatId,
              { fileName: file.name },
              (doneRows) =>
                updateQueueItem(queueId, { progressRows: doneRows }),
            );
            loaded.parsed = { headers: result.headers, rows: result.rows };
            if (result.truncated) {
              toast({
                title: "Large file — showing a partial import",
                description: `${file.name} was too large to read in full; only the first rows were imported.`,
              });
            }
          } catch (err) {
            toast({
              title: "Failed to parse file",
              description: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (isMainThreadDoc) {
          updateQueueItem(queueId, { status: "parsing" });
          try {
            const { dispatchMainThreadParse } =
              await import("@/lib/dataHub/parse/mainThreadDispatch");
            const result = await dispatchMainThreadParse(formatId, file);
            loaded.parsed = { headers: result.headers, rows: result.rows };
          } catch (err) {
            toast({
              title: "Failed to parse file",
              description: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (isPyodideBridge) {
          updateQueueItem(queueId, { status: "parsing" });
          try {
            const buffer = await file.arrayBuffer();
            const result = await parseDatasetViaPyodide(
              formatId as "stata" | "sas" | "mat" | "orc" | "tfrecord",
              buffer,
              file.name,
            );
            loaded.parsed = { headers: result.headers, rows: result.rows };
          } catch (err) {
            toast({
              title: "Failed to parse file",
              description: err instanceof Error ? err.message : String(err),
            });
          }
        }

        // Reuses loaded.id (set above) instead of generating a second, different id here —
        // emitToRegistry below uses this same `id` for the resulting DataSource/ProjectAsset,
        // so LoadedFile.id and its registry entry's id must match, not just happen to both
        // exist. A prior mismatched-id bug here is why DataHub.tsx used to match
        // dataRegistry.sources by (name, folderPath) instead of id.
        const id = loaded.id;
        setInternalFiles((prev) => {
          const idx = prev.findIndex(
            (f) => f.name === file.name && f.folder === folder,
          );
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = loaded;
            return next;
          }
          return [...prev, loaded];
        });
        if (loaded.parsed) {
          // emitToRegistry persists the blob itself (see its own `if (!f.blobKey)`
          // branch) — a second explicit persist + emit here just repeated the
          // same work and double-counted the stat/activity-log entry below.
          await emitToRegistry(loaded, id);
          bumpCounter("datasetsLoaded");
          logActivity(`Loaded dataset ${file.name}`);
        }
        finishQueueItem(queueId, { status: "done" });
        return { loaded, id };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateQueueItem(queueId, { status: "error", error: message });
        toast({ title: "Failed to load file", description: message });
        return { loaded: null as unknown as LoadedFile, id: "" };
      }
    },
    [
      emitToRegistry,
      toast,
      workerParseText,
      workerParseBinary,
      indexFile,
      extractArchive,
      onDataRegistryChange,
      pushQueueItem,
      updateQueueItem,
      finishQueueItem,
      buildMediaManifestRow,
      registerMediaResult,
    ],
  );
  useEffect(() => {
    addFileRef.current = addFile;
  }, [addFile]);

  // ─── Open files picker ────────────────────────────────────────────────────
  const handleOpenFiles = async () => {
    setIsLoading(true);
    try {
      const pickerWindow = window as FilePickerWindow;
      if (pickerWindow.showOpenFilePicker) {
        const handles = await pickerWindow.showOpenFilePicker({
          multiple: true,
          types: acceptPickerTypes(),
        });
        for (const handle of handles) {
          const file = await handle.getFile();
          const { loaded } = await addFile(file);
          if (!loaded) continue;
          setSelectedInternalFile(loaded);
          if (loaded.parsed) {
            setHeaders(loaded.parsed.headers);
            setRows(loaded.parsed.rows);
          }
        }
      } else {
        fileInputRef.current?.click();
      }
    } catch {
      /* user cancelled */
    }
    setIsLoading(false);
  };

  // ─── Open folder picker (recursive) ─────────────────────────────────────
  const handleOpenFolder = async () => {
    setIsLoading(true);
    try {
      const pickerWindow = window as FilePickerWindow;
      if (pickerWindow.showDirectoryPicker) {
        const dirHandle = await pickerWindow.showDirectoryPicker();
        const loadedResults: LoadedFile[] = [];
        // Images/audio/video encountered while walking this folder are
        // collected here instead of registered one-by-one, so a folder of
        // class-labeled images (train/cats/*.jpg, train/dogs/*.jpg) becomes
        // ONE trainable N-row dataset instead of N one-row datasets — see
        // buildMergedMediaLoaded.
        const mediaBatch: MediaBatchItem[] = [];
        // Matches dropEntries.ts's DataTransfer-drop walker: generous enough that no realistic
        // extracted-zip/Kaggle folder structure hits the depth cap, with a total-file safety
        // valve (independent of depth) so a pathologically wide tree can't run away either.
        const FOLDER_MAX_DEPTH = 12;
        const FOLDER_MAX_FILES = 20000;
        let filesSeen = 0;
        let truncated = false;

        const scanDir = async (
          handle: PickedDirectoryHandle,
          folderPath: string,
          depth: number,
        ) => {
          if (depth > FOLDER_MAX_DEPTH || truncated) return;
          for await (const [name, entry] of handle.entries()) {
            if (truncated) return;
            if (entry.kind === "file") {
              if (filesSeen >= FOLDER_MAX_FILES) {
                truncated = true;
                return;
              }
              filesSeen++;
              const file = await entry.getFile();
              const detection = await detectFileFormat(file);
              const fid = detection.formatId;
              const isMediaFile =
                fid === "image" ||
                fid === "tiff" ||
                fid === "heic" ||
                fid === "audio" ||
                fid === "video" ||
                fid === "nifti" ||
                fid === "dicom";
              if (isMediaFile) {
                const result = await buildMediaManifestRow(file, folderPath, fid);
                if (result) mediaBatch.push(result);
              } else {
                const { loaded } = await addFile(file, folderPath);
                if (loaded) loadedResults.push(loaded);
              }
            } else if (entry.kind === "directory" && depth < FOLDER_MAX_DEPTH) {
              await scanDir(entry, `${folderPath}/${name}`, depth + 1);
            }
          }
        };

        await scanDir(dirHandle, dirHandle.name, 0);
        if (truncated) {
          toast({
            title: `Stopped after ${FOLDER_MAX_FILES.toLocaleString()} files`,
            description: "This folder contained more files than that — only the first batch was imported.",
          });
        }

        if (mediaBatch.length === 1) {
          registerMediaResult(mediaBatch[0].loaded);
          loadedResults.unshift(mediaBatch[0].loaded);
        } else if (mediaBatch.length > 1) {
          const merged = buildMergedMediaLoaded(mediaBatch, dirHandle.name);
          registerMediaResult(merged);
          loadedResults.unshift(merged);
        }

        const firstLoaded = loadedResults[0];
        if (firstLoaded) {
          setSelectedInternalFile(firstLoaded);
          if (firstLoaded.parsed) {
            setHeaders(firstLoaded.parsed.headers);
            setRows(firstLoaded.parsed.rows);
          }
        }
      } else {
        fileInputRef.current?.click();
      }
    } catch {
      /* user cancelled */
    }
    setIsLoading(false);
  };

  function formatFileName(name: string, maxBaseChars = 5): string {
    const dotIndex = name.lastIndexOf(".");
    if (dotIndex === -1) {
      // No extension, just truncate to maxBaseChars + '…'
      return name.length > maxBaseChars
        ? name.slice(0, maxBaseChars) + "…"
        : name;
    }
    const base = name.slice(0, dotIndex);
    const ext = name.slice(dotIndex); // includes dot
    if (base.length <= maxBaseChars) return name; // no truncation needed
    return base.slice(0, maxBaseChars) + "…" + ext;
  }

  // ─── Fallback input handler ───────────────────────────────────────────────
  const handleInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    setIsLoading(true);
    const loadedResults: LoadedFile[] = [];
    for (const file of files) {
      const { loaded } = await addFile(file);
      if (loaded) loadedResults.push(loaded);
    }
    const firstLoaded = loadedResults[0];
    if (firstLoaded) {
      setSelectedInternalFile(firstLoaded);
      if (firstLoaded.parsed) {
        setHeaders(firstLoaded.parsed.headers);
        setRows(firstLoaded.parsed.rows);
      }
    }
    setIsLoading(false);
    e.target.value = "";
  };

  // ─── Import from URL — fetches client-side, then reuses addFile's normal
  // format-detection/ingest pipeline (same code path as a manual upload).
  const handleImportFromUrl = useCallback(
    async (file: File) => {
      setIsLoading(true);
      const { loaded } = await addFile(file);
      if (loaded) {
        setSelectedInternalFile(loaded);
        if (loaded.parsed) {
          setHeaders(loaded.parsed.headers);
          setRows(loaded.parsed.rows);
        }
      }
      setIsLoading(false);
    },
    [addFile],
  );

  const handleImportFromKaggle = useCallback(
    async (file: File, ref: { ownerSlug: string; datasetSlug: string }) => {
      setIsLoading(true);
      const { loaded, id } = await addFile(file);
      if (loaded && id) {
        setSelectedInternalFile(loaded);
        if (loaded.parsed) {
          setHeaders(loaded.parsed.headers);
          setRows(loaded.parsed.rows);
        }
        // addFile/emitToRegistry has no extra-metadata hook, so the Kaggle
        // provenance tag is applied as a follow-up patch to the just-created
        // source/asset rather than threaded through the whole ingestion path.
        const kaggleRef = { ...ref, fileName: file.name, importedAt: Date.now() };
        onDataRegistryChange((prev) => ({
          ...prev,
          sources: prev.sources.map((s) =>
            s.id === id ? { ...s, origin: "kaggle_import" as const, kaggleRef } : s,
          ),
        }));
        const existingAsset = getActiveProject()?.assets[id];
        if (existingAsset?.metadata?.dataset) {
          upsertAsset({
            id,
            type: "dataSource",
            name: existingAsset.name,
            status: existingAsset.status,
            module: "dataHub",
            metadata: {
              dataset: { ...(existingAsset.metadata.dataset as object), origin: "kaggle_import", kaggleRef },
            },
          });
        }
      }
      setIsLoading(false);
    },
    [addFile, onDataRegistryChange],
  );

  const handleDroppedFiles = useCallback(
    async (dropped: DroppedFile[]) => {
      setIsLoading(true);
      const loadedResults: LoadedFile[] = [];
      const mediaBatch: MediaBatchItem[] = [];
      for (const { file, folderPath } of dropped) {
        const detection = await detectFileFormat(file);
        const fid = detection.formatId;
        const isMediaFile =
          fid === "image" ||
          fid === "tiff" ||
          fid === "heic" ||
          fid === "audio" ||
          fid === "video";
        if (isMediaFile) {
          const result = await buildMediaManifestRow(file, folderPath, fid);
          if (result) mediaBatch.push(result);
        } else {
          const { loaded } = await addFile(file, folderPath);
          if (loaded) loadedResults.push(loaded);
        }
      }
      if (mediaBatch.length === 1) {
        registerMediaResult(mediaBatch[0].loaded);
        loadedResults.unshift(mediaBatch[0].loaded);
      } else if (mediaBatch.length > 1) {
        // Drag-and-drop has no single canonical root the way a directory
        // picker's dirHandle.name does — resolve a sensible batch name.
        const batchName = resolveBatchName(
          mediaBatch.map((it) => it.loaded.folder),
          mediaBatch.length,
        );
        const merged = buildMergedMediaLoaded(mediaBatch, batchName);
        registerMediaResult(merged);
        loadedResults.unshift(merged);
      }
      const firstLoaded = loadedResults[0];
      if (firstLoaded) {
        setSelectedInternalFile(firstLoaded);
        if (firstLoaded.parsed) {
          setHeaders(firstLoaded.parsed.headers);
          setRows(firstLoaded.parsed.rows);
        }
      }
      setIsLoading(false);
    },
    [addFile, buildMediaManifestRow, registerMediaResult, buildMergedMediaLoaded],
  );

  const selectFile = (f: LoadedFile) => {
    setSelectedInternalFile(f);
    if (f.parsed) {
      setHeaders(f.parsed.headers);
      setRows(f.parsed.rows);
      if (f.cursorBacked) {
        // The cursor source is already in the registry, just switch activeId
        onDataRegistryChange((prev) => ({ ...prev, activeId: f.id }));
        setActiveAsset("datasetId", f.id);
        return;
      }
      const existing = dataRegistry.sources.find(
        (s) => s.name === f.name && s.folderPath === f.folder,
      );
      if (f.type === "database" && existing) {
        setActiveAsset("datasetId", existing.id);
        onDataRegistryChange((prev) => ({ ...prev, activeId: existing.id }));
        return;
      }

      if (existing) {
        setActiveAsset("datasetId", existing.id);
        onDataRegistryChange((prev) => ({ ...prev, activeId: existing.id }));
        return;
      }
      // Reuse f.id (not a fresh genId()) for the same reason as addFile's inline path above —
      // keeps this LoadedFile's id and its newly-created registry entry's id in sync.
      const id = f.id;
      emitToRegistry(f, id);
      setActiveAsset("datasetId", id);
    } else {
      onDataRegistryChange((prev) => ({ ...prev, activeId: null }));
    }
  };

  useEffect(() => {
    if (selectedInternalFile) {
      const h = selectedInternalFile.parsed?.headers ?? [];
      const r = selectedInternalFile.parsed?.rows ?? [];
      setHeaders(h);
      setRows(r);
    }
  }, [selectedInternalFile]);

  const removeFile = (name: string, folder?: string) => {
    const fileToRemove = internalFiles.find(
      (f) => f.name === name && f.folder === folder,
    );
    // Remove from registry and the matching project asset.
    const asset = dataRegistry.sources.find(
      (source) => source.name === name && source.folderPath === folder,
    );
    // Collect every OPFS blob key this dataset could have created. fileToRemove.blobKey is
    // unreliable once a project has been reloaded — the internalFiles restore mapping zeroes
    // blobKey/rowIndexKey out for inline sources — so also fall back to the authoritative
    // DataSource fields (asset.blobKey/rowIndexKey/inlineSpillKey), which is what was actually
    // persisted at ingest time. Without this, deleting a dataset after a reload silently leaked
    // its "dataset-<id>" blob in OPFS forever.
    // Manifest datasets (images/audio/video — single-file or a merged folder
    // batch, see buildMergedMediaLoaded) carry one extra OPFS blob PER ROW via
    // a "media_ref" column, none of which match the dataset's own top-level
    // blobKey (that key only holds the manifest table itself). Without this,
    // every media_ref blob leaks in OPFS forever on delete.
    const mediaRefBlobKeys: string[] = [];
    if (asset?.access === "inline") {
      const mediaRefIdx = asset.headers.indexOf("media_ref");
      if (mediaRefIdx >= 0) {
        for (const row of asset.rows) {
          const key = row[mediaRefIdx];
          if (typeof key === "string" && key) mediaRefBlobKeys.push(key);
        }
      }
    }
    const blobKeysToDelete = new Set(
      [
        fileToRemove?.blobKey,
        fileToRemove?.rowIndexKey,
        asset?.blobKey,
        asset?.rowIndexKey,
        asset?.access === "inline" ? asset.inlineSpillKey : undefined,
        ...mediaRefBlobKeys,
      ].filter((key): key is string => !!key),
    );
    blobKeysToDelete.forEach((key) => {
      deleteBlob(key).catch(() => {});
    });
    // Large PrepFlow materializations are also mirrored to .dlway/datasets/<projectId>/ on disk
    // (see lib/dataHub/materialize.ts) — clean that copy up too, or it's left behind forever.
    // Only the authoritative DataSource (asset) carries diskPath; LoadedFile doesn't.
    const diskPath = asset?.diskPath;
    if (diskPath) {
      const projectId = getActiveProject()?.id;
      const fileName = diskPath.split("/").pop();
      if (projectId && fileName) {
        window.dispatchEvent(
          new CustomEvent("studio:deleteDataset", { detail: { projectId, fileName } }),
        );
      }
    }
    setInternalFiles((prev) =>
      prev.filter((f) => !(f.name === name && f.folder === folder)),
    );
    if (selectedFile?.name === name && selectedFile?.folder === folder) {
      setSelectedInternalFile(null);
      setHeaders([]);
      setRows([]);
    }
    // PrepFlow pipelines saved against this dataset (see PrepFlowPanel's handleSave) are their
    // own "prepFlow" project assets, linked only via metadata.artifact.inputDatasetId — not
    // through the normal inputs/outputs lineage edges removeAsset() already scrubs. Left alone
    // they'd sit in the project manifest (localStorage) forever, pointing at a dataset id that no
    // longer exists and can never run again. Same UI already surfaces these as "Linked Pipelines"
    // (see linkedPipelines/linkedPipelineCountForFile above) — deleting the dataset now deletes
    // them too instead of leaking orphaned entries.
    if (asset) {
      projectAssets
        .filter((candidate) => {
          if (candidate.type !== "prepFlow") return false;
          const artifact = candidate.metadata?.artifact as
            | { inputDatasetId?: string }
            | undefined;
          return artifact?.inputDatasetId === asset.id;
        })
        .forEach((pipeline) => removeAsset(pipeline.id));
      removeAsset(asset.id);
    }
    onDataRegistryChange((prev) => {
      const sources = prev.sources.filter(
        (s) => !(s.name === name && s.folderPath === folder),
      );
      const activeId =
        prev.activeId && sources.find((s) => s.id === prev.activeId)
          ? prev.activeId
          : (sources[0]?.id ?? null);
      return { sources, activeId };
    });
  };

  const activeHeaders = headers.length
    ? headers
    : (selectedFile?.parsed?.headers ?? []);
  const activeRows = rows.length ? rows : (selectedFile?.parsed?.rows ?? []);
  // Matches by id first (correct now that addFile/selectFile above keep LoadedFile.id and its
  // registry entry's id consistent) — the (name, folderPath) match remains only as a fallback
  // for any ingestion path that doesn't reuse the id this way (e.g. cursor-backed/media flows
  // not audited here), so a real mismatch degrades to the old best-effort behavior instead of
  // silently showing no source at all.
  const selectedSource = selectedFile
    ? (dataRegistry.sources.find((source) => source.id === selectedFile.id) ??
      dataRegistry.sources.find(
        (source) =>
          source.name === selectedFile.name &&
          source.folderPath === selectedFile.folder,
      ))
    : null;
  const linkedPipelines = selectedSource
    ? projectAssets.filter((asset) => {
        const artifact = asset.metadata?.artifact as
          | { inputDatasetId?: string }
          | undefined;
        return (
          asset.type === "prepFlow" &&
          artifact?.inputDatasetId === selectedSource.id
        );
      })
    : [];
  // One pass over projectAssets building id -> count, instead of re-scanning
  // all assets (and re-finding the source) for every file row on every
  // render — this list is rendered once per loaded file, so that was
  // O(files * assets) work repeated on every unrelated re-render too.
  const linkedPipelineCountBySourceId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const asset of projectAssets) {
      if (asset.type !== "prepFlow") continue;
      const artifact = asset.metadata?.artifact as { inputDatasetId?: string } | undefined;
      const id = artifact?.inputDatasetId;
      if (!id) continue;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [projectAssets]);
  const linkedPipelineCountForFile = (file: LoadedFile) => {
    const source = dataRegistry.sources.find(
      (item) => item.name === file.name && item.folderPath === file.folder,
    );
    return source ? (linkedPipelineCountBySourceId.get(source.id) ?? 0) : 0;
  };

  // ─── Dataset Info ──────────────────────────────────────────────────────────
  // Scans every row for every column (O(rows * cols)) — memoized so it only
  // re-runs when the active dataset actually changes, not on every render
  // triggered by unrelated state elsewhere in the Studio shell.
  const dtypes = useMemo(() => {
    if (!activeHeaders.length) return "—";
    return [
      ...new Set(
        activeHeaders.map((_, colIdx) => detectDtype(activeRows.map((r) => r[colIdx]))),
      ),
    ].join(", ");
  }, [activeHeaders, activeRows]);

  // Per-column name/dtype/min/max for the Columns panel table — single pass
  // per column instead of the two (dtype + numeric filter) the inline JSX
  // used to redo on every render, and a manual min/max loop instead of
  // `Math.min(...arr)`, which can blow the call stack on a large column.
  const columnStats = useMemo(
    () =>
      activeHeaders.map((col, ci) => {
        const colData = activeRows.map((r) => r[ci]);
        const dtype = detectDtype(colData);
        let min = Infinity;
        let max = -Infinity;
        let hasNumeric = false;
        for (const v of colData) {
          if (v === null || v === undefined || isNaN(Number(v))) continue;
          const n = Number(v);
          hasNumeric = true;
          if (n < min) min = n;
          if (n > max) max = n;
        }
        return { col, dtype, min: hasNumeric ? min : null, max: hasNumeric ? max : null };
      }),
    [activeHeaders, activeRows],
  );

  const selectedDatabaseConnection =
    databaseConnections.find(
      (connection) => connection.id === selectedConnectionId,
    ) ?? null;
  const databaseTables =
    databaseSchema?.schemas.flatMap((schema) => schema.tables) ?? [];
  const dbInputClass =
    "h-8 w-full rounded border border-studio-border bg-studio-bg px-2 text-xs text-foreground outline-none focus:border-primary";

  const renderDatabasePanel = () => {
    if (!databasePanelOpen) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5">
        <div className="flex h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-studio-border bg-studio-panel shadow-2xl">
          <div className="flex h-12 items-center justify-between border-b border-studio-border px-4">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" />
              <span className="text-sm font-semibold">
                Database Connections
              </span>
              {selectedDatabaseConnection && (
                <Badge variant="outline" className="h-5 text-[10px]">
                  {selectedDatabaseConnection.engine}
                </Badge>
              )}
            </div>
            <button
              onClick={() => setDatabasePanelOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-[300px_320px_1fr] overflow-hidden">
            <aside className="flex min-h-0 flex-col border-r border-studio-border">
              <div className="border-b border-studio-border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Saved
                  </span>
                  <button
                    onClick={() => void loadDatabaseConnections()}
                    className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted"
                    title="Refresh connections"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${databaseBusy ? "animate-spin" : ""}`}
                    />
                  </button>
                </div>
                <div className="space-y-1">
                  {databaseConnections.length === 0 ? (
                    <div className="rounded border border-dashed border-studio-border p-3 text-[11px] text-muted-foreground">
                      No saved database connections.
                    </div>
                  ) : (
                    databaseConnections.map((connection) => (
                      <div
                        key={connection.id}
                        className="flex items-center gap-1"
                      >
                        <button
                          onClick={() => {
                            setSelectedConnectionId(connection.id);
                            setDatabaseSchema(connection.schemaCache ?? null);
                            setSelectedTable(null);
                            setDatabasePreview(null);
                          }}
                          className={`flex-1 rounded border px-2 py-2 text-left text-xs transition-colors ${
                            selectedConnectionId === connection.id
                              ? "border-primary/50 bg-primary/10"
                              : "border-studio-border hover:bg-muted/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">
                              {connection.name}
                            </span>
                            {connection.adminMode && (
                              <ShieldCheck className="h-3.5 w-3.5 text-warning" />
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                            <span>{connection.engine}</span>
                            <span>
                              {connection.lastTestStatus || "untested"}
                            </span>
                          </div>
                        </button>
                        <button
                          onClick={() => deleteConnection(connection.id)}
                          className="h-6 w-6 flex items-center justify-center rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
                          title="Delete connection"
                          disabled={databaseBusy}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
                {selectedConnectionId && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      disabled={databaseBusy}
                      onClick={() =>
                        void testDatabaseConnection(selectedConnectionId)
                      }
                    >
                      <PlugZap className="h-3 w-3" /> Test
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      disabled={databaseBusy}
                      onClick={() =>
                        void loadDatabaseSchema(selectedConnectionId, true)
                      }
                    >
                      <RefreshCw className="h-3 w-3" /> Schema
                    </Button>
                  </div>
                )}
              </div>

              <ScrollArea className="flex-1 p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  New Connection
                </div>
                <div className="space-y-2">
                  <input
                    className={dbInputClass}
                    placeholder="Connection name"
                    value={databaseForm.name}
                    onChange={(e) =>
                      setDatabaseForm((prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                  />
                  <select
                    className={dbInputClass}
                    value={databaseForm.engine}
                    onChange={(e) => {
                      const engine = e.target.value as DatabaseEngine;
                      setDatabaseForm((prev) => ({
                        ...initialDatabaseForm(engine),
                        name: prev.name,
                      }));
                    }}
                  >
                    {databaseEngines.map((engine) => (
                      <option key={engine.value} value={engine.value}>
                        {engine.label}
                      </option>
                    ))}
                  </select>

                  {databaseForm.engine !== "snowflake" &&
                    databaseForm.engine !== "bigquery" &&
                    databaseForm.engine !== "http" &&
                    databaseForm.engine !== "vector" && (
                      <div className="grid grid-cols-[1fr_72px] gap-2">
                        <input
                          className={dbInputClass}
                          placeholder="Host"
                          value={databaseForm.host}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              host: e.target.value,
                            }))
                          }
                        />
                        <input
                          className={dbInputClass}
                          placeholder="Port"
                          value={databaseForm.port}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              port: e.target.value,
                            }))
                          }
                        />
                      </div>
                    )}

                  {databaseForm.engine === "snowflake" && (
                    <>
                      <input
                        className={dbInputClass}
                        placeholder="Account"
                        value={databaseForm.account}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            account: e.target.value,
                          }))
                        }
                      />
                      <input
                        className={dbInputClass}
                        placeholder="Warehouse"
                        value={databaseForm.warehouse}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            warehouse: e.target.value,
                          }))
                        }
                      />
                      <input
                        className={dbInputClass}
                        placeholder="Role"
                        value={databaseForm.role}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            role: e.target.value,
                          }))
                        }
                      />
                    </>
                  )}

                  {databaseForm.engine !== "http" &&
                    databaseForm.engine !== "vector" &&
                    (databaseForm.engine === "bigquery" ? (
                      <>
                        <input
                          className={dbInputClass}
                          placeholder="Project ID"
                          value={databaseForm.projectId}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              projectId: e.target.value,
                            }))
                          }
                        />
                        <input
                          className={dbInputClass}
                          placeholder="Default dataset"
                          value={databaseForm.dataset}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              dataset: e.target.value,
                            }))
                          }
                        />
                        <input
                          className={dbInputClass}
                          placeholder="Location"
                          value={databaseForm.location}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              location: e.target.value,
                            }))
                          }
                        />
                        <textarea
                          className={`${dbInputClass} h-24 resize-none py-2`}
                          placeholder="Service account JSON"
                          value={databaseForm.serviceAccountJson}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              serviceAccountJson: e.target.value,
                            }))
                          }
                        />
                      </>
                    ) : (
                      <>
                        <input
                          className={dbInputClass}
                          placeholder="Database"
                          value={databaseForm.database}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              database: e.target.value,
                            }))
                          }
                        />
                        <input
                          className={dbInputClass}
                          placeholder="Schema"
                          value={databaseForm.schema}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              schema: e.target.value,
                            }))
                          }
                        />
                        <input
                          className={dbInputClass}
                          placeholder="Username"
                          value={databaseForm.username}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              username: e.target.value,
                            }))
                          }
                        />
                        <input
                          className={dbInputClass}
                          placeholder="Password"
                          type="password"
                          value={databaseForm.password}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              password: e.target.value,
                            }))
                          }
                        />
                        <textarea
                          className={`${dbInputClass} h-16 resize-none py-2`}
                          placeholder="Connection string"
                          value={databaseForm.connectionString}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              connectionString: e.target.value,
                            }))
                          }
                        />
                        {databaseForm.engine === "snowflake" && (
                          <textarea
                            className={`${dbInputClass} h-16 resize-none py-2`}
                            placeholder="Private key"
                            value={databaseForm.privateKey}
                            onChange={(e) =>
                              setDatabaseForm((prev) => ({
                                ...prev,
                                privateKey: e.target.value,
                              }))
                            }
                          />
                        )}
                      </>
                    ))}

                  {databaseForm.engine === "http" && (
                    <>
                      <input
                        className={dbInputClass}
                        placeholder="Base URL (e.g. https://api.example.com/items)"
                        value={databaseForm.baseUrl}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            baseUrl: e.target.value,
                          }))
                        }
                      />
                      <input
                        className={dbInputClass}
                        placeholder="Records path (optional, e.g. data.items)"
                        value={databaseForm.recordsPath}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            recordsPath: e.target.value,
                          }))
                        }
                      />
                      <select
                        className={dbInputClass}
                        value={databaseForm.paginationStrategy}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            paginationStrategy: e.target
                              .value as DatabaseFormState["paginationStrategy"],
                          }))
                        }
                      >
                        <option value="none">No pagination</option>
                        <option value="offset">
                          Offset-based (?offset=&limit=)
                        </option>
                        <option value="page">Page-based (?page=&limit=)</option>
                      </select>
                      {databaseForm.paginationStrategy !== "none" && (
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            className={dbInputClass}
                            placeholder={
                              databaseForm.paginationStrategy === "page"
                                ? "Page param (page)"
                                : "Offset param (offset)"
                            }
                            value={databaseForm.pageParam}
                            onChange={(e) =>
                              setDatabaseForm((prev) => ({
                                ...prev,
                                pageParam: e.target.value,
                              }))
                            }
                          />
                          <input
                            className={dbInputClass}
                            placeholder="Limit param (limit)"
                            value={databaseForm.limitParam}
                            onChange={(e) =>
                              setDatabaseForm((prev) => ({
                                ...prev,
                                limitParam: e.target.value,
                              }))
                            }
                          />
                        </div>
                      )}
                      <select
                        className={dbInputClass}
                        value={databaseForm.authMode}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            authMode: e.target.value as HttpAuthMode,
                          }))
                        }
                      >
                        <option value="none">No auth</option>
                        <option value="bearer">Bearer token</option>
                        <option value="header">Custom header</option>
                        <option value="basic">Basic auth</option>
                      </select>
                      {databaseForm.authMode === "header" && (
                        <input
                          className={dbInputClass}
                          placeholder="Header name (e.g. X-API-Key)"
                          value={databaseForm.headerName}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              headerName: e.target.value,
                            }))
                          }
                        />
                      )}
                      {databaseForm.authMode === "basic" ? (
                        <>
                          <input
                            className={dbInputClass}
                            placeholder="Username"
                            value={databaseForm.username}
                            onChange={(e) =>
                              setDatabaseForm((prev) => ({
                                ...prev,
                                username: e.target.value,
                              }))
                            }
                          />
                          <input
                            className={dbInputClass}
                            placeholder="Password"
                            type="password"
                            value={databaseForm.password}
                            onChange={(e) =>
                              setDatabaseForm((prev) => ({
                                ...prev,
                                password: e.target.value,
                              }))
                            }
                          />
                        </>
                      ) : (
                        (databaseForm.authMode === "bearer" ||
                          databaseForm.authMode === "header") && (
                          <input
                            className={dbInputClass}
                            placeholder="Token / API key"
                            type="password"
                            value={databaseForm.token}
                            onChange={(e) =>
                              setDatabaseForm((prev) => ({
                                ...prev,
                                token: e.target.value,
                              }))
                            }
                          />
                        )
                      )}
                    </>
                  )}

                  {databaseForm.engine === "vector" && (
                    <>
                      <select
                        className={dbInputClass}
                        value={databaseForm.vectorProvider}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            vectorProvider: e.target.value as VectorProvider,
                          }))
                        }
                      >
                        <option value="qdrant">Qdrant</option>
                        <option value="chroma">Chroma</option>
                        <option value="pinecone">Pinecone</option>
                      </select>
                      <input
                        className={dbInputClass}
                        placeholder={
                          databaseForm.vectorProvider === "pinecone"
                            ? "Index host URL (https://your-index-xxxx.svc...pinecone.io)"
                            : "Base URL (e.g. http://localhost:6333)"
                        }
                        value={databaseForm.baseUrl}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            baseUrl: e.target.value,
                          }))
                        }
                      />
                      {databaseForm.vectorProvider === "pinecone" ? (
                        <input
                          className={dbInputClass}
                          placeholder="Namespace (optional)"
                          value={databaseForm.namespace}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              namespace: e.target.value,
                            }))
                          }
                        />
                      ) : (
                        <input
                          className={dbInputClass}
                          placeholder="Collection name (optional — leave blank to list all)"
                          value={databaseForm.collection}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              collection: e.target.value,
                            }))
                          }
                        />
                      )}
                      <input
                        className={dbInputClass}
                        placeholder="API key"
                        type="password"
                        value={databaseForm.token}
                        onChange={(e) =>
                          setDatabaseForm((prev) => ({
                            ...prev,
                            token: e.target.value,
                          }))
                        }
                      />
                    </>
                  )}

                  {databaseForm.engine !== "http" &&
                    databaseForm.engine !== "vector" && (
                      <label className="flex items-center justify-between rounded border border-studio-border px-2 py-1.5 text-xs">
                        <span className="text-muted-foreground">SSL</span>
                        <input
                          type="checkbox"
                          checked={databaseForm.ssl}
                          onChange={(e) =>
                            setDatabaseForm((prev) => ({
                              ...prev,
                              ssl: e.target.checked,
                            }))
                          }
                        />
                      </label>
                    )}
                  <label className="flex items-center justify-between rounded border border-studio-border px-2 py-1.5 text-xs">
                    <span className="text-muted-foreground">Admin mode</span>
                    <input
                      type="checkbox"
                      checked={databaseForm.adminMode}
                      onChange={(e) =>
                        setDatabaseForm((prev) => ({
                          ...prev,
                          adminMode: e.target.checked,
                        }))
                      }
                    />
                  </label>
                  <Button
                    size="sm"
                    className="h-8 w-full text-xs gap-1"
                    disabled={databaseBusy}
                    onClick={() => void saveDatabaseConnection()}
                  >
                    {databaseBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Save className="h-3 w-3" />
                    )}
                    Save Connection
                  </Button>
                </div>
              </ScrollArea>
            </aside>

            <aside className="flex min-h-0 flex-col border-r border-studio-border">
              <div className="flex h-10 items-center justify-between border-b border-studio-border px-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Schema Browser
                </span>
                {databaseSchema && (
                  <Badge variant="outline" className="h-5 text-[10px]">
                    {databaseTables.length} objects
                  </Badge>
                )}
              </div>
              <ScrollArea className="flex-1 p-2">
                {!databaseSchema ? (
                  <div className="p-3 text-xs text-muted-foreground">
                    Select a connection and load its schema.
                  </div>
                ) : (
                  databaseSchema.schemas.map((schema) => (
                    <div
                      key={`${schema.database || ""}:${schema.name}`}
                      className="mb-3"
                    >
                      <div className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {schema.database ? `${schema.database}.` : ""}
                        {schema.name}
                      </div>
                      <div className="space-y-1">
                        {schema.tables.map((table) => {
                          const key = tableKey(
                            selectedConnectionId!,
                            table.ref,
                          );
                          const imported = importedTableKeys.has(key);
                          return (
                            <div
                              key={tableDisplayName(table.ref)}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-xs hover:bg-muted/40 ${
                                selectedTable &&
                                tableDisplayName(selectedTable.ref) ===
                                  tableDisplayName(table.ref)
                                  ? "bg-primary/10 text-primary"
                                  : "text-muted-foreground"
                              }`}
                            >
                              <button
                                onClick={() =>
                                  selectedConnectionId &&
                                  void previewDatabaseTable(
                                    selectedConnectionId,
                                    table,
                                  )
                                }
                                className="flex-1 text-left truncate"
                              >
                                {table.ref.name}
                                <span className="ml-1 text-[10px] uppercase opacity-60">
                                  {table.ref.kind}
                                </span>
                              </button>
                              <button
                                disabled={imported || databaseBusy}
                                onClick={() =>
                                  selectedConnectionId &&
                                  void importDatabaseTable(
                                    selectedConnectionId,
                                    table,
                                  )
                                }
                                className={`h-5 w-5 flex items-center justify-center rounded ${
                                  imported
                                    ? "text-emerald-400"
                                    : "hover:bg-primary/20 text-primary"
                                }`}
                                title={
                                  imported
                                    ? "Already imported"
                                    : "Import into Files"
                                }
                              >
                                {imported ? (
                                  <CheckCircle className="h-3.5 w-3.5" />
                                ) : (
                                  <Upload className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </ScrollArea>
            </aside>

            <section className="flex min-w-0 flex-col overflow-hidden">
              <div className="flex h-10 items-center justify-between border-b border-studio-border px-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Table className="h-4 w-4 text-muted-foreground" />
                  <span className="truncate text-xs font-medium">
                    {selectedTable
                      ? tableDisplayName(selectedTable.ref)
                      : "No table selected"}
                  </span>
                </div>
                <Button
                  size="sm"
                  className="h-7 text-xs gap-1"
                  disabled={
                    !selectedTable || !selectedConnectionId || databaseBusy
                  }
                  onClick={() => {
                    if (selectedConnectionId && selectedTable) {
                      void importDatabaseTable(
                        selectedConnectionId,
                        selectedTable,
                      );
                    }
                  }}
                >
                  <Database className="h-3 w-3" /> Import Table
                </Button>
              </div>

              <div className="grid min-h-0 flex-1 grid-rows-[150px_1fr]">
                <div className="min-h-0 border-b border-studio-border p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Raw Schema
                    </span>
                    {databaseBusy && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    )}
                  </div>
                  <pre className="h-[104px] overflow-auto rounded border border-studio-border bg-studio-bg p-2 text-[10px] text-muted-foreground">
                    {selectedTable
                      ? JSON.stringify(selectedTable, null, 2)
                      : databaseSchema
                        ? JSON.stringify(
                            {
                              schemas: databaseSchema.schemas.length,
                              refreshedAt: databaseSchema.refreshedAt,
                            },
                            null,
                            2,
                          )
                        : "{}"}
                  </pre>
                </div>

                <div className="min-h-0 overflow-hidden">
                  {databasePreview ? (
                    <ScrollArea className="h-full">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs font-mono">
                          <thead>
                            <tr className="border-b border-studio-border bg-muted/30">
                              <th className="w-10 px-3 py-2 text-left text-muted-foreground">
                                #
                              </th>
                              {databasePreview.headers.map((header) => (
                                <th
                                  key={header}
                                  className="min-w-[90px] px-3 py-2 text-left text-muted-foreground"
                                >
                                  {header}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {databasePreview.rows.map((row, rowIndex) => (
                              <tr
                                key={rowIndex}
                                className="border-b border-studio-border hover:bg-muted/30"
                              >
                                <td className="px-3 py-2 text-muted-foreground/50">
                                  {rowIndex}
                                </td>
                                {row.map((cell, cellIndex) => (
                                  <td key={cellIndex} className="px-3 py-2">
                                    {String(cell)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </ScrollArea>
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                      Select a table or collection to preview rows.
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>

          <div className="flex h-9 items-center justify-between border-t border-studio-border px-4 text-[11px] text-muted-foreground">
            <span>{databaseStatus || "Ready"}</span>
            <span>
              {databasePreview
                ? `${databasePreview.rows.length} sampled rows`
                : "No preview"}
            </span>
          </div>
        </div>
      </div>
    );
  };
  // ─── Empty state ──────────────────────────────────────────────────────────
  if (loadedFiles.length === 0) {
    return (
      <DropZone
        onFiles={handleDroppedFiles}
        className="flex-1 flex flex-col overflow-hidden"
      >
        {renderDatabasePanel()}
        <StorageManager
          open={storageManagerOpen}
          onClose={() => setStorageManagerOpen(false)}
        />
        <FormatMatrix
          open={formatMatrixOpen}
          onClose={() => setFormatMatrixOpen(false)}
        />
        <ImportFromUrl
          open={importFromUrlOpen}
          onClose={() => setImportFromUrlOpen(false)}
          onImport={handleImportFromUrl}
        />
        <KaggleImportPanel
          open={kaggleImportOpen}
          onClose={() => setKaggleImportOpen(false)}
          onImport={handleImportFromKaggle}
        />
        <ImportQueue items={importQueue} onDismiss={dismissQueueItem} />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          accept={acceptInputAttribute()}
          onChange={handleInputChange}
        />
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
          <span className="text-xs font-semibold">Data Hub</span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center gap-6 p-8">
          <div className="flex flex-col items-center gap-3">
            <div className="h-16 w-16 rounded-2xl bg-primary/10 flex items-center justify-center">
              <Database className="h-8 w-8 text-primary" />
            </div>
            <h2 className="text-base font-semibold">Connect Your Data</h2>
            <p className="text-xs text-muted-foreground text-center max-w-xs">
              Open local files, folders, or database tables as shared datasets
              for dashboards and model code.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <Button
              variant="outline"
              className="gap-2 text-xs"
              onClick={handleOpenFiles}
              disabled={isLoading}
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileUp className="h-4 w-4" />
              )}
              Open Files…
            </Button>
            <Button
              variant="outline"
              className="gap-2 text-xs"
              onClick={handleOpenFolder}
              disabled={isLoading}
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FolderOpen className="h-4 w-4" />
              )}
              Open Folder…
            </Button>
            <Button
              variant="outline"
              className="gap-2 text-xs"
              onClick={openDatabasePanel}
            >
              <Server className="h-4 w-4" />
              Connect Database
            </Button>
            <Button
              variant="outline"
              className="gap-2 text-xs"
              onClick={() => setImportFromUrlOpen(true)}
            >
              <Link2 className="h-4 w-4" />
              Import from URL
            </Button>
            <Button
              variant="outline"
              className="gap-2 text-xs"
              onClick={() => setKaggleImportOpen(true)}
            >
              <CloudDownload className="h-4 w-4" />
              Import from Kaggle
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5 justify-center max-w-sm">
            {supportedFormatLabels.slice(0, 4).map((t) => (
              <Badge key={t} variant="outline" className="text-[10px] h-5">
                {t}
              </Badge>
            ))}
            {supportedFormatLabels.length > 4 && (
              <button onClick={() => setFormatMatrixOpen(true)}>
                <Badge variant="outline" className="text-[10px] h-5 text-muted-foreground hover:text-foreground cursor-pointer">
                  +{supportedFormatLabels.length - 4} more
                </Badge>
              </button>
            )}
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => setStorageManagerOpen(true)}
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground/60 hover:text-muted-foreground"
            >
              <HardDrive className="h-3 w-3" /> Manage local storage…
            </button>
            <button
              onClick={() => setFormatMatrixOpen(true)}
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground/60 hover:text-muted-foreground"
            >
              <Table className="h-3 w-3" /> Supported formats…
            </button>
          </div>
        </div>
      </DropZone>
    );
  }

  // ─── Loaded state ─────────────────────────────────────────────────────────
  return (
    <DropZone
      onFiles={handleDroppedFiles}
      className="flex-1 overflow-hidden"
    >
      {renderDatabasePanel()}
      <StorageManager
        open={storageManagerOpen}
        onClose={() => setStorageManagerOpen(false)}
      />
      <FormatMatrix
        open={formatMatrixOpen}
        onClose={() => setFormatMatrixOpen(false)}
      />
      <ImportFromUrl
        open={importFromUrlOpen}
        onClose={() => setImportFromUrlOpen(false)}
        onImport={handleImportFromUrl}
      />
      <ImportQueue items={importQueue} onDismiss={dismissQueueItem} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        accept={acceptInputAttribute()}
        onChange={handleInputChange}
      />

      <ResizablePanelGroup direction="horizontal" className="h-full">
      {/* File list sidebar */}
      <ResizablePanel id="datahub-files" order={1} defaultSize={18} minSize={12} maxSize={30}>
      <aside className="w-full h-full bg-studio-sidebar flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center justify-between">
          Files
          <div className="flex gap-1">
            <button
              onClick={handleOpenFiles}
              title="Add files"
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            >
              <FileUp className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={handleOpenFolder}
              title="Add folder"
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={openDatabasePanel}
              title="Connect database"
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            >
              <Server className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setImportFromUrlOpen(true)}
              title="Import from URL"
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            >
              <Link2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setKaggleImportOpen(true)}
              title="Import from Kaggle"
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            >
              <CloudDownload className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <ScrollArea className="flex-1 p-1">
          {loadedFiles.map((f) => {
            const linkedPipelineCount = linkedPipelineCountForFile(f);
            return (
              <div
                key={f.id}
                className="group flex items-center gap-1.5 py-1 px-2 rounded-sm hover:bg-muted/50"
              >
                <button
                  onClick={() => selectFile(f)}
                  className={`flex items-center gap-1.5 flex-1 text-left text-xs min-w-0 ${selectedFile?.name === f.name ? "text-primary" : "text-muted-foreground"}`}
                >
                  {f.type === "database" ? (
                    <Database className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate" title={f.name}>
                    {formatFileName(f.name)}
                  </span>

                  {f.folder && (
                    <span className="text-[9px] text-muted-foreground/40 shrink-0 truncate max-w-[40px]">
                      {f.folder}/
                    </span>
                  )}
                  {linkedPipelineCount > 0 && (
                    <Workflow
                      className="h-3 w-3 shrink-0 text-primary"
                      aria-label={`${linkedPipelineCount} linked pipeline(s)`}
                    />
                  )}
                </button>
                {f.type !== "database" && (
                  <FormatBadge formatId={f.formatId ?? f.type} />
                )}
                <span className="text-[10px] text-muted-foreground/50 shrink-0">
                  {f.type === "database"
                    ? "DB"
                    : formatBytes(f.size ?? f.file.size)}
                </span>
                <button
                  onClick={() => removeFile(f.name, f.folder)}
                  className="h-4 w-4 flex items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            onClick={handleOpenFiles}
            className="flex items-center gap-1.5 w-full text-left py-2 px-2 text-xs text-muted-foreground/50 hover:text-muted-foreground hover:bg-muted/30 rounded-sm mt-1 border border-dashed border-muted"
          >
            <Upload className="h-3 w-3" /> Add more files…
          </button>
          <button
            onClick={openDatabasePanel}
            className="flex items-center gap-1.5 w-full text-left py-2 px-2 text-xs text-muted-foreground/50 hover:text-muted-foreground hover:bg-muted/30 rounded-sm mt-1 border border-dashed border-muted"
          >
            <Server className="h-3 w-3" /> Connect database…
          </button>
          <button
            onClick={() => setStorageManagerOpen(true)}
            className="flex items-center gap-1.5 w-full text-left py-2 px-2 text-xs text-muted-foreground/50 hover:text-muted-foreground hover:bg-muted/30 rounded-sm mt-1 border border-dashed border-muted"
          >
            <HardDrive className="h-3 w-3" /> Manage local storage…
          </button>
          <button
            onClick={() => setFormatMatrixOpen(true)}
            className="flex items-center gap-1.5 w-full text-left py-2 px-2 text-xs text-muted-foreground/50 hover:text-muted-foreground hover:bg-muted/30 rounded-sm mt-1 border border-dashed border-muted"
          >
            <Table className="h-3 w-3" /> Supported formats…
          </button>
        </ScrollArea>
      </aside>
      </ResizablePanel>
      <ResizableHandle withHandle />

      {/* Preview area */}
      <ResizablePanel id="datahub-preview" order={2} minSize={30}>
      <div className="h-full flex flex-col overflow-hidden">
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center justify-between gap-3 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Table className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-xs font-medium truncate" title={selectedFile?.name}>
              {selectedFile?.name ?? "No file selected"}
            </span>
            {activeHeaders.length > 0 && (
              <Badge variant="outline" className="text-[10px] h-5 shrink-0">
                {selectedSource?.access === "cursor"
                  ? selectedSource.totalRows.toLocaleString()
                  : activeRows.length}{" "}
                rows × {activeHeaders.length} cols
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {edaMode !== "off" && headers.length > 0 && (
              <div className="flex items-center rounded-md border border-studio-border p-0.5 text-xs">
                {(["overview", "table"] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setPreviewTab(tab)}
                    className={`px-2.5 py-1 rounded capitalize transition-colors ${
                      previewTab === tab
                        ? "bg-primary/10 text-primary font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            )}
            <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5">
              <Filter className="h-3 w-3" /> Filter
            </Button>
          </div>
        </div>

        {selectedFile ? (
          previewTab === "overview" && edaMode !== "off" && headers.length > 0 ? (
            <ScrollArea className="flex-1">
              <EDAPanel headers={headers} rows={rows} mode={edaMode} />
            </ScrollArea>
          ) : (
            // DataGrid owns its own virtualized scroll container — nesting it inside Radix's
            // ScrollArea (which sizes its viewport to content, not the other way around) would
            // leave the grid's body unbounded and defeat virtualization entirely.
            <div className="flex-1 min-h-0">
              <PreviewRouter
                file={selectedFile}
                headers={headers}
                rows={rows}
                formatBytes={formatBytes}
              />
            </div>
          )
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
            Select a file from the sidebar to preview it
          </div>
        )}
      </div>
      </ResizablePanel>

      {/* Right info panel */}
      <ResizableHandle withHandle />
      <ResizablePanel id="datahub-info" order={3} defaultSize={20} minSize={14} maxSize={32}>
      <aside className="w-full h-full bg-studio-sidebar flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Dataset Info
        </div>
        {selectedFile ? (
          <div className="p-3 space-y-3 border-b border-studio-border">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <Rows3 className="h-3 w-3" /> Shape
              </span>
              <span className="font-mono">
                {selectedSource?.access === "cursor"
                  ? selectedSource.totalRows.toLocaleString()
                  : activeRows.length}{" "}
                × {activeHeaders.length || "—"}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <Database className="h-3 w-3" /> Dtypes
              </span>
              <span className="font-mono text-[10px]">{dtypes}</span>
            </div>
            {selectedFile.type !== "database" && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <HardDrive className="h-3 w-3" /> Size
                </span>
                <span className="font-mono">
                  {formatBytes(selectedFile.size ?? selectedFile.file.size)}
                </span>
              </div>
            )}
            {linkedPipelines.length > 0 && (
              <div className="space-y-1 pt-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  Linked Pipelines
                </p>
                {linkedPipelines.map((asset) => {
                  const artifact = asset.metadata.artifact as {
                    pipeline?: { name?: string; steps?: unknown[] };
                  };
                  return (
                    <div
                      key={asset.id}
                      className="flex items-center gap-2 text-xs"
                    >
                      <Workflow className="h-3 w-3 text-primary" />
                      <span className="min-w-0 flex-1 truncate">
                        {artifact.pipeline?.name || asset.name}
                      </span>
                      <span className="text-muted-foreground">
                        {artifact.pipeline?.steps?.length ?? 0} steps
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="p-3 text-xs text-muted-foreground">
            No file selected
          </div>
        )}
        {activeHeaders.length > 0 && selectedFile && (
          <div className="flex-1 flex flex-col min-h-0 border-t border-studio-border">
            <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">
              Columns
            </div>
            <ScrollArea className="flex-1 p-2">
              <table className="w-full text-[10px]">
                <thead>
                  <tr className="text-muted-foreground border-b border-studio-border">
                    <th className="text-left font-medium py-1">Name</th>
                    <th className="text-left font-medium py-1">Type</th>
                    <th className="text-right font-medium py-1">Min</th>
                    <th className="text-right font-medium py-1">Max</th>
                  </tr>
                </thead>
                <tbody>
                  {columnStats.map(({ col, dtype, min, max }) => (
                    <tr key={col} className="border-b border-studio-border/30">
                      <td className="py-1 max-w-[90px] truncate">{col}</td>
                      <td className="py-1 text-muted-foreground">{dtype}</td>
                      <td className="py-1 text-right">
                        {min !== null ? min.toLocaleString() : "—"}
                      </td>
                      <td className="py-1 text-right">
                        {max !== null ? max.toLocaleString() : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
          </div>
        )}
      </aside>
      </ResizablePanel>
      </ResizablePanelGroup>
    </DropZone>
  );
});
