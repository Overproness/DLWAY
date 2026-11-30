import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { aiReport } from "@/lib/analytics/reports/build";
import { AdminShell, DataTable, Limits, Message, Notes, Section, Tile, duration, exportHref, percent } from "@/components/admin/ui";
import { TrendChart } from "@/components/admin/Charts";

const SURFACES: Record<string, string> = {
  copilot: "Copilot agent",
  chat: "Copilot chat",
  agent: "Studio Agent",
  research: "Research analysis",
  "page-reading": "Research page reading",
  completion: "Inline completion",
};
const surfaceLabel = (s: string) => SURFACES[s] ?? s;
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n.toLocaleString());

export default async function AiUse({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const run = await runReport("ai", params, aiReport);
  if (run.state !== "ok") return <AdminShell path="/admin/ai" params={params} ranges={null}><Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message></AdminShell>;
  const { data: r, ranges, timeZone } = run;
  return (
    <AdminShell path="/admin/ai" params={params} ranges={ranges} timeZone={timeZone} wide>
      <Notes notes={r.notes} />
      <div className="flex flex-wrap gap-3">
        <Tile label="AI requests" value={r.calls.toLocaleString()} good="none" />
        <Tile label="Failed" value={r.calls ? percent(r.failed / r.calls, 1) : "–"} good="down" hint={`${r.failed.toLocaleString()} requests`} />
        <Tile label="Tokens in / out" value={`${tokens(r.inputTokens)} / ${tokens(r.outputTokens)}`} good="none" hint="as providers reported them" />
        <Tile label="Mean time per request" value={r.calls ? duration(r.meanSeconds) : "–"} good="down" />
        <Tile label="Agent tool runs" value={r.toolCalls.toLocaleString()} good="none" />
      </div>
      <TrendChart title="AI requests per day" data={r.series.map((p) => ({ day: p.day, calls: p.calls }))} series={[{ key: "calls", label: "Requests" }]} />
      <Section title="By feature and model" note="Which features ask which models, how much, and how well" exportLink={exportHref("ai", params)}>
        <DataTable
          caption="AI requests by feature and model"
          rows={r.models}
          empty="No AI requests recorded in this range."
          columns={[
            { key: "surface", label: "Feature", render: (m) => surfaceLabel(m.surface) },
            { key: "provider", label: "Provider" },
            { key: "model", label: "Model", render: (m) => <span className="font-mono text-xs">{m.model}</span> },
            { key: "calls", label: "Requests", align: "right", render: (m) => m.calls.toLocaleString() },
            { key: "failed", label: "Failed", align: "right", render: (m) => (m.calls ? percent(m.failed / m.calls, 1) : "") },
            { key: "inputTokens", label: "Tokens in", align: "right", render: (m) => tokens(m.inputTokens) },
            { key: "outputTokens", label: "Tokens out", align: "right", render: (m) => tokens(m.outputTokens) },
            { key: "meanSeconds", label: "Mean time", align: "right", render: (m) => duration(m.meanSeconds) },
          ]}
        />
      </Section>
      <Section title="Agent tools" note="Tools the Copilot agent and Studio Agent ran">
        <DataTable
          caption="Agent tools"
          rows={r.tools}
          empty="No agent tools ran in this range."
          columns={[
            { key: "surface", label: "Agent", render: (t) => surfaceLabel(t.surface) },
            { key: "tool", label: "Tool", render: (t) => <span className="font-mono text-xs">{t.tool}</span> },
            { key: "calls", label: "Runs", align: "right", render: (t) => t.calls.toLocaleString() },
            { key: "failed", label: "Failed", align: "right", render: (t) => (t.calls ? percent(t.failed / t.calls, 1) : "") },
            { key: "meanSeconds", label: "Mean time", align: "right", render: (t) => duration(t.meanSeconds) },
          ]}
        />
      </Section>
      <Limits>Numbers only: which feature, provider and model, the token counts the provider reported, how long each request or tool took, and whether it failed. Never a prompt, an answer, a tool&apos;s input or result, or a key. Sent from the browser with the other usage events, so nothing is counted for people who switched analytics off or whose browser asks not to be tracked. A model on the person&apos;s own computer shows as provider &ldquo;local&rdquo;. Counts are kept 13 months.</Limits>
    </AdminShell>
  );
}
