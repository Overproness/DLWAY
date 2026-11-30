import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { overviewReport } from "@/lib/analytics/reports/build";
import { AdminShell, DataTable, Empty, Limits, Message, Notes, Section, Tile, duration, exportHref, moved, percent } from "@/components/admin/ui";
import { TrendChart } from "@/components/admin/Charts";
import { LiveNow } from "@/components/admin/LiveNow";
import { moduleLabel } from "@/components/admin/names";

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const run = await runReport("overview", params, overviewReport);
  if (run.state !== "ok") return <AdminShell path="/admin" params={params} ranges={null}><Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message></AdminShell>;
  const { data: r, ranges, timeZone } = run;
  return (
    <AdminShell path="/admin" params={params} ranges={ranges} timeZone={timeZone}>
      <Notes notes={r.notes} />
      <div className="flex flex-wrap gap-3">
        <Tile label="Visitors" value={r.traffic.now.visitors.toLocaleString()} move={moved(r.traffic, (t) => t.visitors)} hint="no earlier period to compare" />
        <Tile label="Visits" value={r.traffic.now.visits.toLocaleString()} move={moved(r.traffic, (t) => t.visits)} />
        <Tile label="Signups" value={r.signups.now.toLocaleString()} move={r.signups.before ? (r.signups.now - r.signups.before) / r.signups.before : null} hint={`${r.totalAccounts.toLocaleString()} accounts in all`} />
        <Tile label="Accounts active today" value={r.activeToday.toLocaleString()} good="none" hint={`${r.activeWeek.toLocaleString()} this week · ${r.activeMonth.toLocaleString()} this month`} />
        <Tile label="Visitors who signed up" value={percent(r.conversion.now, 1)} move={r.conversion.before ? (r.conversion.now - r.conversion.before) / r.conversion.before : null} />
        <Tile label="Visiting now" value={<LiveNow initial={r.liveNow} />} good="none" hint="in the last 5 minutes" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <TrendChart title="Visitors per day" note="Browsers, counted once a day" data={r.series.map((p) => ({ day: p.day, visitors: p.visitors }))} series={[{ key: "visitors", label: "Visitors" }]} />
        <TrendChart title="Signups per day" note="Accounts created, from the accounts themselves" data={r.signupSeries.map((p) => ({ day: p.day, signups: p.total }))} series={[{ key: "signups", label: "Signups" }]} />
      </div>
      <Section title="Which modules people use" note="At least 10 seconds of active use in a visit counts as use" exportLink={exportHref("modules", params)}>
        <DataTable
          caption="Modules by people who used them"
          rows={r.topModules}
          empty="No Studio use recorded in this range."
          columns={[
            { key: "module", label: "Module", render: (m) => moduleLabel(m.module) },
            { key: "people", label: "People", align: "right", render: (m) => m.people.toLocaleString() },
            { key: "visits", label: "Visits", align: "right", render: (m) => m.visits.toLocaleString() },
            { key: "totalSeconds", label: "Time", align: "right", render: (m) => duration(m.totalSeconds) },
          ]}
        />
        {r.topModules.length === 0 && <Empty>Modules appear here once the Studio has been used with analytics on.</Empty>}
      </Section>
      <Section title="Accounts by plan">
        <p className="text-sm text-muted-foreground">{Object.entries(r.plans).map(([plan, n]) => `${n.toLocaleString()} ${plan}`).join(" · ") || "No accounts yet."}</p>
      </Section>
      <Limits>
        Visitors are browsers: one person on two browsers counts twice, and people who switched analytics off, send Do Not Track or Global Privacy Control, or are on the team are not counted, so these numbers are lower than reality. Median active time per visit: {duration(r.traffic.now.medianActiveSeconds)}. Bounce rate: {percent(r.traffic.now.bounceRate)}. Signups and active accounts are counted by the server and cannot be inflated by made-up events.
      </Limits>
    </AdminShell>
  );
}
