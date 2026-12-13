import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { signupsReport } from "@/lib/analytics/reports/build";
import { AdminShell, DataTable, Limits, Message, Notes, Section, Tile, exportHref, percent } from "@/components/admin/ui";
import { StackedBars, TrendChart } from "@/components/admin/Charts";

export default async function Signups({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const run = await runReport("signups", params, signupsReport);
  if (run.state !== "ok") return <AdminShell path="/admin/signups" params={params} ranges={null}><Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message></AdminShell>;
  const { data: r, ranges, timeZone } = run;
  const move = r.signups.before ? (r.signups.now - r.signups.before) / r.signups.before : null;
  return (
    <AdminShell path="/admin/signups" params={params} ranges={ranges} timeZone={timeZone}>
      <Notes notes={r.notes} />
      <div className="flex flex-wrap gap-3">
        <Tile label="Signups" value={r.signups.now.toLocaleString()} move={move} />
        <Tile label="Visitors who signed up" value={percent(r.conversion.now, 1)} move={r.conversion.before ? (r.conversion.now - r.conversion.before) / r.conversion.before : null} />
        <Tile label="Accounts in all" value={r.totalAccounts.toLocaleString()} good="none" />
        <Tile label="By email" value={r.byMethod.email.toLocaleString()} good="none" />
        <Tile label="By Google" value={r.byMethod.google.toLocaleString()} good="none" />
        <Tile label="By GitHub" value={r.byMethod.github.toLocaleString()} good="none" />
      </div>
      <StackedBars title="Signups per day" note="By how the account was made" data={r.series.map((p) => ({ day: p.day, email: p.email, google: p.google, github: p.github }))} series={[{ key: "email", label: "Email" }, { key: "google", label: "Google" }, { key: "github", label: "GitHub" }]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TrendChart title="Visitors who signed up, per day" note="Signups divided by that day's visitors" data={r.conversionSeries.map((p) => ({ day: p.day, rate: p.rate }))} series={[{ key: "rate", label: "Share of visitors" }]} as="percent" height={190} />
        <TrendChart title="Accounts in all" note="At the end of each day" data={r.totalSeries} series={[{ key: "total", label: "Accounts" }]} height={190} />
      </div>
      <Section title="Where signups came from" note="the referring site or campaign when the visitor allowed it" exportLink={exportHref("signups", params)}>
        <DataTable caption="Signup sources" rows={r.sources} empty="No signups in this range." columns={[{ key: "key", label: "Source" }, { key: "count", label: "Signups", align: "right", render: (s) => s.count.toLocaleString() }]} />
      </Section>
      <Section title="Signups by channel" note="AI assistants, social networks, search engines, email and other sites">
        <DataTable caption="Signup channels" rows={r.channels} empty="No signups in this range." columns={[{ key: "key", label: "Channel" }, { key: "count", label: "Signups", align: "right", render: (s) => s.count.toLocaleString() }]} />
      </Section>
      <Limits>Signups are counted from the accounts themselves, so history from before analytics was switched on is here too; the team&apos;s own accounts are left out. A signup&apos;s source is known only when the visitor had analytics on, and is never matched to what that person did in the Studio.</Limits>
    </AdminShell>
  );
}
