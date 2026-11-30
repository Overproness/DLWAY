import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { usageReport } from "@/lib/analytics/reports/build";
import { AdminShell, DataTable, Limits, Message, Notes, Section, Tile, duration, exportHref, percent } from "@/components/admin/ui";
import { StackedBars, TrendChart } from "@/components/admin/Charts";
import { eventLabel, moduleLabel } from "@/components/admin/names";

export default async function Usage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const run = await runReport("usage", params, usageReport);
  if (run.state !== "ok") return <AdminShell path="/admin/usage" params={params} ranges={null}><Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message></AdminShell>;
  const { data: r, ranges, timeZone } = run;
  const week = (shares: (number | null)[], k: number) => (shares[k] === undefined ? "" : shares[k] === null ? "–" : percent(shares[k] as number));
  return (
    <AdminShell path="/admin/usage" params={params} ranges={ranges} timeZone={timeZone}>
      <Notes notes={r.notes} />
      <div className="flex flex-wrap gap-3">
        <Tile label="Active accounts, last day" value={r.activeToday.toLocaleString()} good="none" hint="DAU" />
        <Tile label="Active accounts, last 7 days" value={r.activeWeek.toLocaleString()} good="none" hint="WAU" />
        <Tile label="Active accounts, last 30 days" value={r.activeMonth.toLocaleString()} good="none" hint="MAU" />
        <Tile label="Stickiness" value={percent(r.stickiness)} good="none" hint="average daily ÷ monthly" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <TrendChart title="Active accounts per day" note="Accounts that opened the Studio, counted by the server" data={r.active.map((p) => ({ day: p.day, active: p.active }))} series={[{ key: "active", label: "Active accounts" }]} />
        <StackedBars title="New and returning" note="Active that day: signed up that day, or earlier" data={r.newVersusReturning.map((p) => ({ day: p.day, newAccounts: p.newAccounts, returning: p.returning }))} series={[{ key: "newAccounts", label: "New" }, { key: "returning", label: "Returning" }]} />
      </div>
      <Section title="Weekly retention" note="Of the accounts that signed up in a week, the share active that week and each week after">
        <DataTable
          caption="Weekly retention"
          rows={r.retention}
          columns={[
            { key: "week", label: "Signed up in the week of" },
            { key: "signups", label: "Accounts", align: "right", render: (w) => w.signups.toLocaleString() },
            ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ key: `w${k}`, label: k === 0 ? "That week" : `+${k}`, align: "right" as const, render: (w: { shares: (number | null)[] }) => week(w.shares, k) })),
          ]}
        />
      </Section>
      <Section title="Which modules people use" note="People who spent at least 10 seconds in a module in a visit" exportLink={exportHref("modules", params)}>
        <DataTable
          caption="Modules"
          rows={r.modules}
          empty="No Studio use recorded in this range."
          columns={[
            { key: "module", label: "Module", render: (m) => moduleLabel(m.module) },
            { key: "people", label: "People", align: "right", render: (m) => m.people.toLocaleString() },
            { key: "signed", label: "Signed in · out", align: "right", render: (m) => `${m.signedInPeople} · ${m.signedOutPeople}` },
            { key: "change", label: "On the period before", align: "right", render: (m) => (m.peopleChange === null ? (m.previousPeople === null ? "" : "new") : `${m.peopleChange > 0 ? "▲" : m.peopleChange < 0 ? "▼" : "◆"} ${percent(Math.abs(m.peopleChange))}`) },
            { key: "visits", label: "Visits", align: "right", render: (m) => m.visits.toLocaleString() },
            { key: "time", label: "Time in all", align: "right", render: (m) => duration(m.totalSeconds) },
            { key: "median", label: "Median per visit", align: "right", render: (m) => duration(m.medianSeconds) },
          ]}
        />
      </Section>
      <Section title="What people got done" note="Counts only: no name, file or value is ever recorded">
        <DataTable
          caption="Activation"
          rows={r.activation}
          columns={[
            { key: "event", label: "Event", render: (a) => eventLabel(a.event) },
            { key: "total", label: "Times", align: "right", render: (a) => a.total.toLocaleString() },
            { key: "modules", label: "In", render: (a) => Object.entries(a.byModule).sort((x, y) => y[1] - x[1]).map(([m, n]) => `${moduleLabel(m)} ${n}`).join(", ") },
            { key: "detail", label: "Kinds", render: (a) => Object.entries(a.byDetail).sort((x, y) => y[1] - x[1]).map(([d, n]) => `${d} ${n}`).join(", ") },
          ]}
        />
      </Section>
      <Limits>
        Active accounts are counted on the server, by a keyed hash of the account id, apart from the usage events: no module visit or click is tied to an account. So &ldquo;which modules&rdquo; counts browsers, split only into signed in or out, and &ldquo;how many accounts are active&rdquo; says nothing about what they did. Accounts whose browser sends Do Not Track or Global Privacy Control are not counted as active (the in-app analytics switch does not change this count). Active-account history starts the day this was switched on. The month&apos;s stickiness is the average daily active accounts over the range, divided by the accounts active in the 30 days to its end.
      </Limits>
    </AdminShell>
  );
}
