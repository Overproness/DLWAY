import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { trafficReport } from "@/lib/analytics/reports/build";
import { AdminShell, DataTable, Limits, Message, Notes, Section, Tile, duration, exportHref, moved, percent } from "@/components/admin/ui";
import { TrendChart } from "@/components/admin/Charts";

export default async function Traffic({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const run = await runReport("traffic", params, trafficReport);
  if (run.state !== "ok") return <AdminShell path="/admin/traffic" params={params} ranges={null}><Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message></AdminShell>;
  const { data: r, ranges, timeZone } = run;
  const rows = r.series.map((p, i) => ({ day: p.day, visitors: p.visitors, visits: p.visits, pageViews: p.pageViews, previous: r.previousSeries?.[i]?.visitors ?? null }));
  const counts = (label: string) => [
    { key: "key", label },
    { key: "visits", label: "Visits", align: "right" as const, render: (c: { visits: number }) => c.visits.toLocaleString() },
    { key: "visitors", label: "Visitors", align: "right" as const, render: (c: { visitors: number }) => c.visitors.toLocaleString() },
  ];
  return (
    <AdminShell path="/admin/traffic" params={params} ranges={ranges} timeZone={timeZone}>
      <Notes notes={r.notes} />
      <div className="flex flex-wrap gap-3">
        <Tile label="Visitors" value={r.traffic.now.visitors.toLocaleString()} move={moved(r.traffic, (t) => t.visitors)} />
        <Tile label="Visits" value={r.traffic.now.visits.toLocaleString()} move={moved(r.traffic, (t) => t.visits)} />
        <Tile label="Page views" value={r.traffic.now.pageViews.toLocaleString()} move={moved(r.traffic, (t) => t.pageViews)} />
        <Tile label="Bounce rate" value={percent(r.traffic.now.bounceRate)} move={moved(r.traffic, (t) => t.bounceRate)} good="down" hint="one page, under 10 s" />
        <Tile label="Median active time" value={duration(r.traffic.now.medianActiveSeconds)} move={moved(r.traffic, (t) => t.medianActiveSeconds)} />
      </div>
      <TrendChart title="Visitors per day" data={rows} series={[{ key: "visitors", label: "Visitors" }, ...(r.previousSeries ? [{ key: "previous", label: "The period before", color: "var(--axis)", dashed: true }] : [])]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TrendChart title="Visits per day" data={rows} series={[{ key: "visits", label: "Visits" }]} height={180} />
        <TrendChart title="Page views per day" data={rows} series={[{ key: "pageViews", label: "Page views" }]} height={180} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Channels" note="AI assistants, social networks, search, email, tagged links, other sites">
          <DataTable caption="Channels" rows={r.channels} columns={counts("Channel")} />
        </Section>
        <Section title="AI assistants" note="visits from links in ChatGPT, Perplexity, Claude, Gemini, Copilot and others">
          <DataTable caption="AI assistants" rows={r.aiAssistants} empty="No visits from AI assistants in this range." columns={counts("Assistant")} />
        </Section>
        <Section title="Where visits came from" note="the referring site, not the address" exportLink={exportHref("referrers", params)}>
          <DataTable caption="Referrers" rows={r.referrers} columns={counts("Site")} />
        </Section>
        <Section title="Campaigns" note="source / medium / campaign / post, from the utm tags in the address">
          <DataTable caption="Campaigns" rows={r.campaigns} empty="No campaign tags seen in this range." columns={counts("Campaign")} />
        </Section>
        <Section title="Website pages" exportLink={exportHref("pages", params)}>
          <DataTable caption="Pages" rows={r.pages} columns={[{ key: "page", label: "Page" }, { key: "views", label: "Views", align: "right", render: (p) => p.views.toLocaleString() }]} />
        </Section>
        <Section title="First page of a visit">
          <DataTable caption="Entry pages" rows={r.entryPages} columns={counts("Page or module")} />
        </Section>
        <Section title="Countries" exportLink={exportHref("countries", params)}>
          <DataTable caption="Countries" rows={r.countries} columns={counts("Country")} />
        </Section>
        <Section title="Devices, browsers and systems">
          <DataTable
            caption="Devices"
            rows={[...r.devices.map((d) => ({ ...d, key: `Device: ${d.key}` })), ...r.browsers.map((d) => ({ ...d, key: `Browser: ${d.key}` })), ...r.systems.map((d) => ({ ...d, key: `System: ${d.key}` }))]}
            columns={counts("")}
          />
        </Section>
      </div>
      <Limits>The server keeps the family of the browser and system (for example Chrome on Windows) and the country from the host&apos;s own header. It keeps no IP address and no user-agent text, and a browser&apos;s random id is stored only as a keyed hash.</Limits>
    </AdminShell>
  );
}
