// The tables of the admin panel as CSV: which report each download comes from, and its columns.

import { aiReport, errorsReport, signupsReport, trafficReport, usageReport, type ReportContext } from "@/lib/analytics/reports/build";
import { toCsv, type Cell } from "@/lib/analytics/reports/csv";

export const EXPORTS = ["daily", "referrers", "pages", "countries", "modules", "signups", "errors", "active", "ai"] as const;
export type ExportName = (typeof EXPORTS)[number];

export const isExportName = (value: string | null): value is ExportName => !!value && (EXPORTS as readonly string[]).includes(value);

export interface Table {
  filename: string;
  headers: string[];
  rows: Cell[][];
}

export async function exportTable(name: ExportName, ctx: ReportContext): Promise<Table> {
  const range = `${ctx.ranges.current.from}_${ctx.ranges.current.to}`;
  switch (name) {
    case "daily": {
      const [traffic, signups] = await Promise.all([trafficReport(ctx), signupsReport(ctx)]);
      const by = new Map(signups.series.map((p) => [p.day, p.total]));
      return { filename: `dlway-daily-${range}.csv`, headers: ["day", "visitors", "visits", "page_views", "signups"], rows: traffic.series.map((p) => [p.day, p.visitors, p.visits, p.pageViews, by.get(p.day) ?? 0]) };
    }
    case "referrers":
      return { filename: `dlway-referrers-${range}.csv`, headers: ["site", "visits", "visitors"], rows: (await trafficReport(ctx)).referrers.map((r) => [r.key, r.visits, r.visitors]) };
    case "pages":
      return { filename: `dlway-pages-${range}.csv`, headers: ["page", "views"], rows: (await trafficReport(ctx)).pages.map((p) => [p.page, p.views]) };
    case "countries":
      return { filename: `dlway-countries-${range}.csv`, headers: ["country", "visits", "visitors"], rows: (await trafficReport(ctx)).countries.map((c) => [c.key, c.visits, c.visitors]) };
    case "modules": {
      const usage = await usageReport(ctx);
      return { filename: `dlway-modules-${range}.csv`, headers: ["module", "people", "signed_in_people", "signed_out_people", "visits", "total_seconds", "median_seconds"], rows: usage.modules.map((m) => [m.module, m.people, m.signedInPeople, m.signedOutPeople, m.visits, Math.round(m.totalSeconds), Math.round(m.medianSeconds)]) };
    }
    case "signups": {
      const signups = await signupsReport(ctx);
      return { filename: `dlway-signup-sources-${range}.csv`, headers: ["source", "signups"], rows: signups.sources.map((s) => [s.key, s.count]) };
    }
    case "errors": {
      const errors = await errorsReport(ctx);
      return { filename: `dlway-errors-${range}.csv`, headers: ["kind", "module", "detail", "message", "times", "browsers", "first_seen", "last_seen"], rows: errors.errors.map((e) => [e.kind, e.module, e.detail, e.message, e.count, e.visitors, e.firstDay, e.lastDay]) };
    }
    case "ai": {
      const ai = await aiReport(ctx);
      return { filename: `dlway-ai-use-${range}.csv`, headers: ["feature", "provider", "model", "requests", "failed", "input_tokens", "output_tokens", "mean_seconds"], rows: ai.models.map((m) => [m.surface, m.provider, m.model, m.calls, m.failed, m.inputTokens, m.outputTokens, Math.round(m.meanSeconds * 10) / 10]) };
    }
    case "active": {
      const usage = await usageReport(ctx);
      return { filename: `dlway-active-accounts-${range}.csv`, headers: ["day", "active_accounts"], rows: usage.active.map((p) => [p.day, p.active]) };
    }
  }
}

export function tableToCsv(table: Table): string {
  return toCsv(table.headers, table.rows);
}
