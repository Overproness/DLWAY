import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { errorsReport } from "@/lib/analytics/reports/build";
import { AdminShell, DataTable, Limits, Message, Notes, Section, exportHref } from "@/components/admin/ui";
import { moduleLabel } from "@/components/admin/names";

export default async function Errors({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const run = await runReport("errors", params, errorsReport);
  if (run.state !== "ok") return <AdminShell path="/admin/errors" params={params} ranges={null}><Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message></AdminShell>;
  const { data: r, ranges, timeZone } = run;
  return (
    <AdminShell path="/admin/errors" params={params} ranges={ranges} timeZone={timeZone} wide>
      <Notes notes={r.notes} />
      <Section title="What is going wrong" note="Errors nobody handled, and error messages shown to people" exportLink={exportHref("errors", params)}>
        <DataTable
          caption="Errors"
          rows={r.errors}
          empty="No errors recorded in this range."
          columns={[
            { key: "kind", label: "Kind", render: (e) => (e.kind === "error" ? "Unhandled" : "Shown to the person") },
            { key: "module", label: "Module", render: (e) => moduleLabel(e.module) },
            { key: "message", label: "Message", render: (e) => <span className="font-mono text-xs">{e.message || e.detail || "(no message)"}</span> },
            { key: "count", label: "Times", align: "right", render: (e) => e.count.toLocaleString() },
            { key: "visitors", label: "Browsers", align: "right", render: (e) => (e.kind === "error" || e.kind === "shown" ? e.visitors.toLocaleString() : "") },
            { key: "firstDay", label: "First seen" },
            { key: "lastDay", label: "Last seen" },
          ]}
        />
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Repeated clicks" note="Three fast clicks on the same control: it probably did not respond">
          <DataTable caption="Repeated clicks" rows={r.rageClicks} empty="No repeated clicks recorded." columns={[{ key: "module", label: "Module", render: (c) => moduleLabel(c.module) }, { key: "role", label: "Control" }, { key: "label", label: "Label", render: (c) => c.label || "(not named)" }, { key: "count", label: "Times", align: "right", render: (c) => c.count.toLocaleString() }]} />
        </Section>
        <Section title="Most clicked controls">
          <DataTable caption="Clicks" rows={r.clicks} empty="No clicks recorded." columns={[{ key: "module", label: "Module", render: (c) => moduleLabel(c.module) }, { key: "role", label: "Control" }, { key: "label", label: "Label", render: (c) => c.label || "(not named)" }, { key: "count", label: "Times", align: "right", render: (c) => c.count.toLocaleString() }]} />
        </Section>
      </div>
      <Limits>Messages are scrubbed in the browser and again on the server: addresses, email addresses, file names, quoted text and long identifiers are replaced before anything is kept. Clicks inside data grids, file trees and the code editor are counted without a label. Counts are kept 90 days.</Limits>
    </AdminShell>
  );
}
