"use client";

// The admin panel's charts. Thin 2 px lines, no markers until you hover, a faint horizontal grid, a tooltip that reads off every series
// at the day under the pointer, a legend whenever there is more than one line, and a table view of the same numbers for anyone who
// cannot or would rather not read a plot. Two measures of different size are two charts, never one chart with two scales. Colours come
// from the palette variables the admin layout defines (blue, orange, aqua for identity; grey dashed for "the period before").

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export interface Series {
  key: string;
  label: string;
  /** A CSS colour or variable; defaults follow the palette order. */
  color?: string;
  dashed?: boolean;
}

const ORDER = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

const shortDay = (day: string): string => {
  const [, m, d] = day.split("-");
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1] ?? m} ${Number(d)}`;
};

type Row = Record<string, string | number | null>;

function format(value: unknown, as: "number" | "percent"): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  return as === "percent" ? `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%` : Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);
}

function ChartTooltip({ active, payload, label, series, as }: { active?: boolean; payload?: { dataKey?: string; value?: number }[]; label?: string; series: Series[]; as: "number" | "percent" }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs shadow-md">
      <div className="mb-1 font-medium">{label ? shortDay(label) : ""}</div>
      {series.map((s, i) => {
        const point = payload.find((p) => p.dataKey === s.key);
        return (
          <div key={s.key} className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color ?? ORDER[i % ORDER.length] }} />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="ml-auto font-mono tabular-nums">{format(point?.value, as)}</span>
          </div>
        );
      })}
    </div>
  );
}

function TableView({ data, series, as }: { data: Row[]; series: Series[]; as: "number" | "percent" }) {
  return (
    <div className="max-h-64 overflow-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-muted/60 text-left">
          <tr>
            <th className="px-2 py-1 font-medium">Day</th>
            {series.map((s) => <th key={s.key} className="px-2 py-1 text-right font-medium">{s.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={String(row.day)} className="border-t border-border/60">
              <td className="px-2 py-1 font-mono">{String(row.day)}</td>
              {series.map((s) => <td key={s.key} className="px-2 py-1 text-right font-mono tabular-nums">{format(row[s.key], as)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartCard({ title, note, children, data, series, as = "number" }: { title: string; note?: string; children: React.ReactNode; data: Row[]; series: Series[]; as?: "number" | "percent" }) {
  const [table, setTable] = useState(false);
  return (
    <section className="rounded-xl border border-border bg-card/40 p-4">
      <div className="mb-2 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">{title}</h3>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        <button type="button" className="shrink-0 rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground" onClick={() => setTable((v) => !v)} aria-pressed={table}>
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? <TableView data={data} series={series} as={as} /> : children}
    </section>
  );
}

const axis = { tick: { fill: "var(--axis)", fontSize: 11 }, tickLine: false, axisLine: false } as const;

export function TrendChart({ title, note, data, series, as = "number", height = 220 }: { title: string; note?: string; data: Row[]; series: Series[]; as?: "number" | "percent"; height?: number }) {
  return (
    <ChartCard title={title} note={note} data={data} series={series} as={as}>
      <div style={{ height }} role="img" aria-label={`${title}. ${series.map((s) => s.label).join(", ")} by day. A table of the numbers is available.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis dataKey="day" tickFormatter={shortDay} minTickGap={24} {...axis} />
            <YAxis allowDecimals={as === "percent"} width={36} tickFormatter={(v) => (as === "percent" ? `${Math.round(v * 100)}%` : String(v))} {...axis} />
            <Tooltip content={<ChartTooltip series={series} as={as} />} cursor={{ stroke: "var(--axis)", strokeDasharray: "3 3" }} />
            {series.length > 1 && <Legend iconType="plainline" wrapperStyle={{ fontSize: 11 }} />}
            {series.map((s, i) => (
              <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color ?? ORDER[i % ORDER.length]} strokeWidth={2} strokeDasharray={s.dashed ? "4 4" : undefined} dot={false} activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }} connectNulls isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

export function StackedBars({ title, note, data, series, height = 220 }: { title: string; note?: string; data: Row[]; series: Series[]; height?: number }) {
  return (
    <ChartCard title={title} note={note} data={data} series={series}>
      <div style={{ height }} role="img" aria-label={`${title}, stacked by ${series.map((s) => s.label).join(", ")}. A table of the numbers is available.`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis dataKey="day" tickFormatter={shortDay} minTickGap={24} {...axis} />
            <YAxis allowDecimals={false} width={36} {...axis} />
            <Tooltip content={<ChartTooltip series={series} as="number" />} cursor={{ fill: "var(--grid)" }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
            {series.map((s, i) => (
              // A 2 px gap of the surface colour between stacked segments keeps neighbours apart without relying on hue alone.
              <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color ?? ORDER[i % ORDER.length]} stroke="var(--surface)" strokeWidth={2} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
