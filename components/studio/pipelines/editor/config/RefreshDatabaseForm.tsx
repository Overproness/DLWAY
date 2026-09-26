"use client";
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { RefreshDatabaseAdapterConfig } from "@/lib/pipelines/adapters/refreshDatabaseAdapter";
import { DEFAULT_DATABASE_ROWS, MAX_DATABASE_ROWS, tableLabel, type DatabaseTableRef } from "@/lib/pipelines/data/databaseRef";
import { OutputDatasetSection } from "./OutputDatasetSection";

const FIELD = "text-[11px] font-semibold uppercase tracking-wider text-muted-foreground";
const SELECT = "h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs";

interface ConnectionChoice {
  id: string;
  name: string;
  engine: string;
}

/** What DLWAY's server lists for the signed-in account: the saved connections, and one connection's tables. */
async function authorizedGet(url: string): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; message: string }> {
  try {
    const { useAccountStore } = await import("@/lib/account-store");
    const token = await useAccountStore.getState().getValidToken();
    if (!token) return { ok: false, message: "Sign in to DLWAY to see your database connections." };
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, message: typeof body.error === "string" ? body.error : `The server answered ${res.status}.` };
    return { ok: true, body };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function useConnections() {
  const [state, setState] = useState<{ list: ConnectionChoice[] | null; error: string | null }>({ list: null, error: null });
  useEffect(() => {
    let cancelled = false;
    void authorizedGet("/api/studio/database/connections").then((result) => {
      if (cancelled) return;
      if (!result.ok) return setState({ list: [], error: result.message });
      const raw = Array.isArray(result.body.connections) ? (result.body.connections as { id?: string; name?: string; engine?: string }[]) : [];
      setState({ list: raw.filter((c) => c.id).map((c) => ({ id: c.id!, name: c.name ?? c.id!, engine: c.engine ?? "" })), error: null });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

function useTables(connectionId: string) {
  const [state, setState] = useState<{ forConnection: string; tables: DatabaseTableRef[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!connectionId) return;
    let cancelled = false;
    void authorizedGet(`/api/studio/database/connections/${encodeURIComponent(connectionId)}/schema`).then((result) => {
      if (cancelled) return;
      if (!result.ok) return setState({ forConnection: connectionId, tables: [], error: result.message });
      const schemas = (result.body.schema as { schemas?: { tables?: { ref?: DatabaseTableRef }[] }[] } | undefined)?.schemas ?? [];
      const tables = schemas.flatMap((s) => (s.tables ?? []).map((t) => t.ref)).filter((ref): ref is DatabaseTableRef => !!ref?.name);
      setState({ forConnection: connectionId, tables, error: null });
    });
    return () => {
      cancelled = true;
    };
  }, [connectionId]);
  // Until this connection's answer arrives, whatever was shown is for another one.
  return connectionId && state?.forConnection === connectionId ? state : null;
}

export function RefreshDatabaseForm({ config, update }: { config: RefreshDatabaseAdapterConfig; update: (config: RefreshDatabaseAdapterConfig) => void }) {
  const id = useId();
  const connections = useConnections();
  const schema = useTables(config.connectionId);
  const chosenLabel = config.table.name ? tableLabel(config.table) : "";
  // The saved choice is always offered, even when the lists haven't loaded (or the connection has since gone).
  const tableOptions = schema?.tables ?? [];
  const tableKey = (t: DatabaseTableRef) => JSON.stringify([t.engine, t.kind, t.database ?? null, t.schema ?? null, t.name]);
  const chosenKey = config.table.name ? tableKey(config.table) : "";

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Reads a table of one of your saved database connections each run and publishes it as the next version of a dataset — but only when its rows changed since the last successful run. The database password stays on DLWAY&rsquo;s
        server.
      </p>

      <div className="space-y-1">
        <Label htmlFor={`${id}-connection`} className={FIELD}>
          Connection
        </Label>
        <select
          id={`${id}-connection`}
          className={SELECT}
          value={config.connectionId}
          onChange={(e) => {
            const chosen = connections.list?.find((c) => c.id === e.target.value);
            update({ ...config, connectionId: e.target.value, connectionName: chosen?.name, table: { engine: chosen?.engine ?? "", kind: "table", name: "" } });
          }}
        >
          <option value="">{connections.list === null ? "Loading…" : "Choose a connection"}</option>
          {config.connectionId && !connections.list?.some((c) => c.id === config.connectionId) && <option value={config.connectionId}>{config.connectionName ?? config.connectionId}</option>}
          {(connections.list ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.engine})
            </option>
          ))}
        </select>
        {connections.error && <p className="text-[11px] text-destructive">{connections.error}</p>}
        {config.connectionId && connections.list && !connections.error && !connections.list.some((c) => c.id === config.connectionId) && (
          <p className="text-[11px] text-hub-warn">
            {config.connectionName ? `“${config.connectionName}”` : "This connection"} isn&rsquo;t saved under your account — a pipeline that came from someone else points at their connection. Choose one of yours, or the step fails when it runs.
          </p>
        )}
        {connections.list && connections.list.length === 0 && !connections.error && <p className="text-[11px] text-muted-foreground">No connections saved yet — add one in Data Hub first.</p>}
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${id}-table`} className={FIELD}>
          Table
        </Label>
        <select
          id={`${id}-table`}
          className={SELECT}
          value={chosenKey}
          disabled={!config.connectionId}
          onChange={(e) => {
            const table = tableOptions.find((t) => tableKey(t) === e.target.value);
            if (table) update({ ...config, table: { ...table, displayName: tableLabel(table) } });
          }}
        >
          <option value="">{!config.connectionId ? "Choose a connection first" : schema === null ? "Loading tables…" : "Choose a table"}</option>
          {chosenKey && !tableOptions.some((t) => tableKey(t) === chosenKey) && <option value={chosenKey}>{chosenLabel}</option>}
          {tableOptions.map((t) => (
            <option key={tableKey(t)} value={tableKey(t)}>
              {tableLabel(t)}
              {t.kind !== "table" ? ` (${t.kind})` : ""}
            </option>
          ))}
        </select>
        {schema?.error && <p className="text-[11px] text-destructive">{schema.error}</p>}
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${id}-rows`} className={FIELD}>
          Most rows to read
        </Label>
        <Input
          id={`${id}-rows`}
          type="number"
          min={1}
          max={MAX_DATABASE_ROWS}
          value={config.maxRows ?? DEFAULT_DATABASE_ROWS}
          onChange={(e) => {
            const n = Math.floor(Number(e.target.value));
            update({ ...config, maxRows: Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_DATABASE_ROWS) : undefined });
          }}
          className="h-8 text-xs"
        />
        <p className="text-[10px] text-muted-foreground">
          A table with more rows than this fails the step instead of publishing part of it. Up to {MAX_DATABASE_ROWS.toLocaleString()}. You have to be signed in to DLWAY; nothing is refreshed while Studio is closed. Values arrive as text and
          numbers, so dates and decimals are text.
        </p>
      </div>

      <div className="space-y-2">
        <Label className={FIELD}>When the rows haven&rsquo;t changed</Label>
        <RadioGroup value={config.whenUnchanged ?? "skip"} onValueChange={(v) => update({ ...config, whenUnchanged: v === "pass" ? "pass" : undefined })}>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="skip" id={`${id}-skip`} />
            <Label htmlFor={`${id}-skip`} className="text-xs font-normal">
              Skip the steps after it
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="pass" id={`${id}-pass`} />
            <Label htmlFor={`${id}-pass`} className="text-xs font-normal">
              Hand on the version it delivered last time
            </Label>
          </div>
        </RadioGroup>
        <button type="button" className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted/50" onClick={() => update({ ...config, restartToken: (config.restartToken ?? 0) + 1 })}>
          Publish again on the next run, even if unchanged
        </button>
        {(config.restartToken ?? 0) > 0 && <p className="text-[10px] text-muted-foreground">Requested — it takes effect on the next run.</p>}
      </div>

      <OutputDatasetSection value={config.output} onChange={(output) => update({ ...config, output })} excludeDatasetIds={[]} defaultNameHint="<table name>" />
    </>
  );
}
