// The admin panel's page furniture: the header with its range picker, the tiles, the tables and the messages. Server components: the
// range is chosen with ordinary links and a small form, so a page is a plain address you can bookmark or send.

import Link from "next/link";
import type { ReactNode } from "react";
import { RANGE_CHOICES, type Ranges } from "@/lib/analytics/reports/range";
import type { Compared } from "@/lib/analytics/reports/build";

const NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/traffic", label: "Traffic" },
  { href: "/admin/signups", label: "Signups" },
  { href: "/admin/people", label: "People" },
  { href: "/admin/usage", label: "Usage" },
  { href: "/admin/errors", label: "Errors" },
  { href: "/admin/downloads", label: "Downloads" },
  { href: "/admin/ai", label: "AI" },
] as const;

export interface Params {
  range?: string;
  from?: string;
  to?: string;
  compare?: string;
}

export function href(path: string, params: Params, patch: Params = {}): string {
  const merged = { ...params, ...patch };
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
  const text = q.toString();
  return text ? `${path}?${text}` : path;
}

export const percent = (v: number, digits = 0): string => `${(v * 100).toFixed(v > 0 && v < 0.1 ? Math.max(1, digits) : digits)}%`;
export const duration = (seconds: number): string => (seconds < 60 ? `${Math.round(seconds)} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s` : `${(seconds / 3600).toFixed(1)} h`);

export function AdminShell({ path, params, ranges, timeZone, children, wide }: { path: string; params: Params; ranges: Ranges | null; timeZone?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`mx-auto flex w-full flex-col gap-5 px-4 py-6 ${wide ? "max-w-7xl" : "max-w-6xl"}`}>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <h1 className="text-lg font-semibold tracking-tight">DLWAY · Admin</h1>
        <nav aria-label="Admin sections" className="flex flex-wrap gap-1">
          {NAV.map((item) => (
            <Link key={item.href} href={href(item.href, params)} aria-current={item.href === path ? "page" : undefined} className={`rounded-md px-2.5 py-1 text-sm ${item.href === path ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      {ranges && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card/40 px-3 py-2 text-sm">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Range">
            {RANGE_CHOICES.map((r) => (
              <Link key={r.id} href={href(path, params, { range: r.id, from: undefined, to: undefined })} aria-current={ranges.current.id === r.id ? "true" : undefined} className={`rounded-md px-2 py-0.5 ${ranges.current.id === r.id ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted"}`}>
                {r.label}
              </Link>
            ))}
          </div>
          <form action={path} method="get" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <input type="hidden" name="range" value="custom" />
            {params.compare ? <input type="hidden" name="compare" value={params.compare} /> : null}
            <label className="flex items-center gap-1">From <input type="date" name="from" defaultValue={ranges.current.from} max={ranges.today} className="rounded border border-border bg-background px-1.5 py-0.5 text-foreground" /></label>
            <label className="flex items-center gap-1">to <input type="date" name="to" defaultValue={ranges.current.to} max={ranges.today} className="rounded border border-border bg-background px-1.5 py-0.5 text-foreground" /></label>
            <button type="submit" className="rounded border border-border px-2 py-0.5 text-foreground hover:bg-muted">Show</button>
          </form>
          <Link href={href(path, params, { compare: ranges.previous ? "0" : undefined })} className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:underline">
            {ranges.previous ? `Comparing with ${ranges.previous.from} to ${ranges.previous.to} (turn off)` : "Compare with the period before"}
          </Link>
          <span className="w-full text-xs text-muted-foreground">
            {ranges.current.from === ranges.current.to ? ranges.current.from : `${ranges.current.from} to ${ranges.current.to}`} · days are in {timeZone ?? "UTC"}
          </span>
        </div>
      )}
      {ranges?.note && <Message tone="warn">{ranges.note}</Message>}
      {children}
    </div>
  );
}

export function Message({ tone = "neutral", children }: { tone?: "neutral" | "warn" | "danger"; children: ReactNode }) {
  const cls = tone === "danger" ? "border-destructive/50 bg-destructive/10" : tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-card/40";
  return <div role={tone === "danger" ? "alert" : undefined} className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

/** What to say when there is nothing to show yet. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function Notes({ notes }: { notes: readonly string[] }) {
  return <>{notes.map((n) => <Message key={n} tone="warn">{n}</Message>)}</>;
}

export function Limits({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

/** A number with how it moved against the period before. Up and down are words as well as arrows. */
export function Tile({ label, value, hint, move, good = "up", children }: { label: string; value: ReactNode; hint?: string; move?: number | null; good?: "up" | "down" | "none"; children?: ReactNode }) {
  const arrow = move === null || move === undefined ? null : move > 0.0005 ? "up" : move < -0.0005 ? "down" : "flat";
  const tone = arrow === "flat" || arrow === null || good === "none" ? "text-muted-foreground" : (arrow === "up") === (good === "up") ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400";
  return (
    <div className="flex min-w-[150px] flex-1 flex-col gap-0.5 rounded-xl border border-border bg-card/40 px-3.5 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {arrow && move !== null && move !== undefined && (
        <div className={`text-xs ${tone}`}>
          {arrow === "up" ? "▲ up" : arrow === "down" ? "▼ down" : "◆ about the same"} {arrow !== "flat" ? percent(Math.abs(move)) : ""} <span className="text-muted-foreground">on the period before</span>
        </div>
      )}
      {(move === null || move === undefined) && hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      {children}
    </div>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  align?: "right";
  render?: (row: T) => ReactNode;
}

export function DataTable<T>({ columns, rows, empty = "Nothing in this range yet.", caption }: { columns: Column<T>[]; rows: T[]; empty?: string; caption?: string }) {
  if (rows.length === 0) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={`px-3 py-1.5 font-medium ${c.align === "right" ? "text-right" : ""}`}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-border/60">
              {columns.map((c) => <td key={c.key} className={`px-3 py-1.5 ${c.align === "right" ? "text-right tabular-nums" : ""}`}>{c.render ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? "")}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Section({ title, note, exportLink, children }: { title: string; note?: string; exportLink?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
        {exportLink && <a href={exportLink} className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:underline" download>Download CSV</a>}
      </div>
      {children}
    </section>
  );
}

export const moved = <T,>(c: Compared<T>, pick: (v: T) => number): number | null => (c.before === null ? null : pick(c.before) === 0 ? null : (pick(c.now) - pick(c.before)) / pick(c.before));

/** The address of a report's CSV for the range being looked at. */
export function exportHref(report: string, params: Params): string {
  const q = new URLSearchParams({ report });
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return `/api/admin/analytics/export?${q.toString()}`;
}
