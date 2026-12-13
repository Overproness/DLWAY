import { requireAdmin } from "@/lib/admin/guard";
import { paramsOf, runReport } from "@/lib/admin/context";
import { downloadsReport } from "@/lib/analytics/reports/downloads";
import { readReleases } from "@/lib/downloads/releases";
import { downloadIdOf } from "@/lib/downloads/assets";
import { AdminShell, DataTable, Limits, Message, Section, Tile } from "@/components/admin/ui";

export default async function Downloads({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const params = paramsOf(await searchParams);
  const [run, releases] = await Promise.all([runReport("downloads", params, downloadsReport), readReleases()]);
  // GitHub's own totals: every download of a release file, however it was reached, since the release was made.
  const files = releases.flatMap((r) => r.assets.filter((a) => downloadIdOf(a.name)).map((a) => ({ version: r.version, name: a.name, downloads: a.downloads, state: r.draft ? "draft" : r.prerelease ? "early release" : "release" })));
  const github = (
    <Section title="Downloads from GitHub, all time" note="Counted by GitHub per release file, including links followed outside the website">
      <DataTable caption="Release files" rows={files} empty="No release files could be read." columns={[
        { key: "version", label: "Version" },
        { key: "name", label: "File" },
        { key: "state", label: "State" },
        { key: "downloads", label: "Downloads", align: "right", render: (f) => f.downloads.toLocaleString() },
      ]} />
    </Section>
  );
  if (run.state !== "ok") {
    return (
      <AdminShell path="/admin/downloads" params={params} ranges={null}>
        <Message tone={run.state === "error" ? "danger" : "neutral"}>{run.reason}</Message>
        {github}
      </AdminShell>
    );
  }
  const { data: r, ranges, timeZone } = run;
  return (
    <AdminShell path="/admin/downloads" params={params} ranges={ranges} timeZone={timeZone}>
      <div className="flex flex-wrap gap-3">
        <Tile label="Downloads from the website" value={r.downloads.toLocaleString()} good="none" />
        <Tile label="… while signed in" value={r.signedIn.toLocaleString()} good="none" />
        <Tile label="Installs reported" value={r.installs.toLocaleString()} good="none" hint="different computers" />
        <Tile label="Updates reported" value={r.updates.toLocaleString()} good="none" />
      </div>
      <Section title="Website downloads" note="By platform and version">
        <DataTable caption="Downloads" rows={r.byFile} columns={[
          { key: "platform", label: "Platform" },
          { key: "version", label: "Version" },
          { key: "count", label: "Downloads", align: "right", render: (x) => x.count.toLocaleString() },
        ]} />
      </Section>
      <Section title="By country" note="As the host reports it">
        <DataTable caption="Countries" rows={r.byCountry} columns={[
          { key: "country", label: "Country" },
          { key: "count", label: "Downloads", align: "right", render: (x) => x.count.toLocaleString() },
        ]} />
      </Section>
      <Section title="Where downloads came from" note="The channel and site of the visit that downloaded, when the visitor had analytics on">
        <DataTable caption="Download sources" rows={r.bySource} empty="No downloads with a known source in this range." columns={[
          { key: "channel", label: "Channel" },
          { key: "source", label: "Source" },
          { key: "count", label: "Downloads", align: "right", render: (x) => x.count.toLocaleString() },
        ]} />
      </Section>
      <Section title="Short link clicks" note="dlway.org/go/… links in posts: source, campaign and post">
        <DataTable caption="Short link clicks" rows={r.linkClicks} empty="No short link clicks in this range." columns={[
          { key: "source", label: "Source" },
          { key: "campaign", label: "Campaign" },
          { key: "post", label: "Post" },
          { key: "count", label: "Clicks", align: "right", render: (x) => x.count.toLocaleString() },
        ]} />
      </Section>
      <Section title="What got installed" note="From the app, when the person left the install count on">
        <DataTable caption="Installs" rows={r.byInstall} columns={[
          { key: "os", label: "System" },
          { key: "pack", label: "Package and distribution" },
          { key: "version", label: "Version" },
          { key: "installs", label: "Installs", align: "right", render: (x) => x.installs.toLocaleString() },
          { key: "updates", label: "Updates", align: "right", render: (x) => x.updates.toLocaleString() },
        ]} />
      </Section>
      {github}
      <Limits>No name, address, account or machine detail is kept, so this says how many and what, not who. Browsers sending Do Not Track or Global Privacy Control are not counted, and installs are counted only where the app&apos;s install count is left on.</Limits>
    </AdminShell>
  );
}
