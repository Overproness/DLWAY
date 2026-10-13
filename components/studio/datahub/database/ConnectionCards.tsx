"use client";

// The active-connections list for the Database panel, redesigned as design artboard 15b's rich
// cards ("active connections as rich cards"). Presentation only over data the panel already
// loads (`GET /api/studio/database/connections` → DatabaseConnectionPublic[]): engine, name,
// config summary, health (lastTestStatus/lastTestedAt), and a real "tables linked" count from
// the cached schema snapshot. The Test / Schema / Delete actions call straight back into the
// panel's existing handlers — this component owns no data or behavior, it's a nicer view of the
// same list the plain `<button>` rows used to be.
//
// 15b's full screen (connector catalog grid, floating side-sheet, top-level "Connections" view,
// real snapshot-vs-live mode) is a larger effort still open — this is the active-cards slice.

import { PlugZap, RefreshCw, ShieldCheck, Trash2, Table2 } from "lucide-react";
import type { DatabaseConnectionPublic } from "@/lib/database/types";
import { engineMeta } from "./engineMeta";

function configSummary(c: DatabaseConnectionPublic): string {
  const cfg = c.config ?? {};
  if (c.engine === "http") return cfg.baseUrl || "REST endpoint";
  if (c.engine === "vector") return cfg.baseUrl || cfg.vectorProvider || "vector store";
  if (c.engine === "bigquery") return [cfg.projectId, cfg.dataset].filter(Boolean).join(".") || "BigQuery";
  if (c.engine === "snowflake") return [cfg.account, cfg.warehouse].filter(Boolean).join(" · ") || "Snowflake";
  const hostPort = [cfg.host, cfg.port].filter(Boolean).join(":");
  return [hostPort, cfg.database].filter(Boolean).join(" · ") || "not configured";
}

function tableCount(c: DatabaseConnectionPublic): number | null {
  const snap = c.schemaCache;
  if (!snap) return null;
  return snap.schemas.reduce((n, s) => n + s.tables.length, 0);
}

function relativeTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const secs = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (secs < 60) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function ConnectionCards({
  connections,
  selectedId,
  busy,
  onSelect,
  onTest,
  onRefreshSchema,
  onDelete,
}: {
  connections: DatabaseConnectionPublic[];
  selectedId: string | null;
  busy: boolean;
  onSelect: (connection: DatabaseConnectionPublic) => void;
  onTest: (id: string) => void;
  onRefreshSchema: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  if (connections.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-studio-border p-4 text-center text-[11px] text-muted-foreground">
        No database connections yet, fill in the form below to add one.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {connections.map((c) => {
        const badge = engineMeta(c.engine);
        const selected = c.id === selectedId;
        const tables = tableCount(c);
        const tested = relativeTime(c.lastTestedAt);
        const health = c.lastTestStatus;
        return (
          <div
            key={c.id}
            className={`rounded-lg border ${selected ? "border-primary/50 bg-primary/5" : "border-studio-border"}`}
          >
            <button type="button" onClick={() => onSelect(c)} className="flex w-full items-start gap-2.5 p-2.5 text-left">
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-md font-mono text-[10px] font-bold ${badge.badgeClass}`}>
                {badge.short}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12.5px] font-semibold">{c.name}</span>
                  {c.adminMode && <ShieldCheck className="h-3 w-3 shrink-0 text-amber-500" />}
                </span>
                <span className="truncate font-mono text-[10px] text-muted-foreground">{configSummary(c)}</span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[9.5px] text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${health === "ok" ? "bg-success" : health === "failed" ? "bg-destructive" : "bg-muted-foreground/40"}`}
                    />
                    {health === "ok" ? "healthy" : health === "failed" ? "failed" : "untested"}
                  </span>
                  {tables !== null && (
                    <span className="flex items-center gap-1">
                      <Table2 className="h-2.5 w-2.5" /> {tables} table{tables === 1 ? "" : "s"}
                    </span>
                  )}
                  {tested && <span>tested {tested}</span>}
                </span>
              </span>
            </button>
            {selected && (
              <div className="flex items-center gap-1.5 border-t border-studio-border/60 px-2.5 py-1.5">
                <button
                  type="button"
                  onClick={() => onTest(c.id)}
                  disabled={busy}
                  className="flex items-center gap-1 rounded border border-studio-border px-2 py-1 text-[10.5px] font-semibold hover:bg-muted disabled:opacity-50"
                >
                  <PlugZap className="h-3 w-3" /> Test
                </button>
                <button
                  type="button"
                  onClick={() => onRefreshSchema(c.id)}
                  disabled={busy}
                  className="flex items-center gap-1 rounded border border-studio-border px-2 py-1 text-[10.5px] font-semibold hover:bg-muted disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" /> Browse tables
                </button>
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={() => onDelete(c.id)}
                  disabled={busy}
                  title="Delete connection"
                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {c.lastTestStatus === "failed" && c.lastTestMessage && (
              <div className="border-t border-destructive/30 bg-destructive/5 px-2.5 py-1 font-mono text-[9.5px] text-destructive">
                {c.lastTestMessage}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
