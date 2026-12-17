import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { analyticsConfig } from "@/lib/analytics/server";
import { METHODS, PAGE_SIZES, PLANS, SORTS, parsePeopleFilter, peopleHref, readPeople, type PeoplePage } from "@/lib/admin/people";
import { AdminShell, Empty, Message, Tile } from "@/components/admin/ui";
import { FilterForm } from "@/components/admin/FilterForm";
import { logger } from "@/lib/logger";

const METHOD_LABEL: Record<string, string> = { email: "Email", google: "Google", github: "GitHub" };
const PLAN_LABEL: Record<string, string> = { free: "Free", pro: "Pro", max: "Max" };

const field = "h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground";

function ago(iso: string, now: number): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86_400 * 60) return `${Math.floor(s / 86_400)} d ago`;
  return `${Math.floor(s / (86_400 * 30))} mo ago`;
}

export default async function People({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const raw = await searchParams;
  const f = parsePeopleFilter(raw);
  const config = analyticsConfig();
  const team = [...config.excluded, ...config.admins];
  const timeZone = config.timeZone;
  let data: PeoplePage | null = null;
  let failure: string | null = null;
  try {
    data = await readPeople(f, timeZone, team);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    logger.warn({ err: failure }, "admin people: the accounts could not be read");
  }
  const now = data?.readAt ?? 0;
  const when = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const filtered = !!(f.q || f.method || f.plan || f.from || f.to || f.twoFactor || f.paid);
  const csv = peopleHref({ ...f, page: 1 }, {}, "/api/admin/people");

  return (
    <AdminShell path="/admin/people" params={{}} ranges={null} wide>
      <FilterForm action="/admin/people" className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card/40 p-3 text-xs text-muted-foreground">
        <label className="flex min-w-[220px] flex-1 flex-col gap-1">
          Search
          <input type="search" name="q" defaultValue={f.q} placeholder="Name, email or account id" className={field} autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1">
          Signed up with
          <select name="method" defaultValue={f.method} className={field}>
            <option value="">Any</option>
            {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Plan
          <select name="plan" defaultValue={f.plan} className={field}>
            <option value="">Any</option>
            {PLANS.map((p) => <option key={p} value={p}>{PLAN_LABEL[p]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Two-factor
          <select name="twofa" defaultValue={f.twoFactor} className={field}>
            <option value="">Any</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Signed up from
          <input type="date" name="from" defaultValue={f.from} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          to
          <input type="date" name="to" defaultValue={f.to} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          Sort
          <select name="sort" defaultValue={f.sort} className={field}>
            {Object.entries(SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Per page
          <select name="size" defaultValue={String(f.size)} className={field}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <div className="flex flex-col gap-1.5 pb-0.5">
          <label className="flex items-center gap-1.5"><input type="checkbox" name="paid" value="1" defaultChecked={f.paid} /> Paying only</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" name="team" value="show" defaultChecked={!f.hideTeam} /> Include the team</label>
        </div>
        <div className="flex gap-2">
          <button type="submit" className="h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">Apply</button>
          {filtered && <Link href="/admin/people" className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm text-foreground hover:bg-muted">Clear</Link>}
        </div>
      </FilterForm>

      {failure && <Message tone="danger">The accounts could not be read from the database: {failure}</Message>}

      {data && (
        <>
          <div className="flex flex-wrap gap-3">
            <Tile label={filtered ? "Matching accounts" : "Accounts"} value={data.total.toLocaleString()} good="none" hint={filtered ? `of ${data.everyone.toLocaleString()}` : f.hideTeam ? "the team left out" : "the team included"} />
            {METHODS.map((m) => <Tile key={m} label={`By ${METHOD_LABEL[m]}`} value={(data.byMethod[m] ?? 0).toLocaleString()} good="none" />)}
            {PLANS.filter((p) => p !== "free").map((p) => <Tile key={p} label={`On ${PLAN_LABEL[p]}`} value={(data.byPlan[p] ?? 0).toLocaleString()} good="none" />)}
          </div>

          <section className="flex flex-col gap-2">
            <div className="flex items-baseline gap-3">
              <h2 className="text-sm font-semibold">Who signed up</h2>
              <span className="text-xs text-muted-foreground">times in {timeZone}</span>
              <a href={csv} className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:underline" download>Download CSV</a>
            </div>
            {data.rows.length === 0 ? (
              <Empty>{filtered ? "No account matches these filters." : "No accounts yet."}</Empty>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <caption className="sr-only">Accounts</caption>
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Person</th>
                      <th scope="col" className="px-3 py-2 font-medium">Signed up</th>
                      <th scope="col" className="px-3 py-2 font-medium">With</th>
                      <th scope="col" className="px-3 py-2 font-medium">Plan</th>
                      <th scope="col" className="px-3 py-2 font-medium">Two-factor</th>
                      <th scope="col" className="px-3 py-2 font-medium">Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((p) => (
                      <tr key={p.userId} className="border-t border-border/60 align-top hover:bg-muted/30">
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2 font-medium">
                            {p.name || <span className="text-muted-foreground">No name</span>}
                            {p.team && <span className="rounded bg-muted px-1.5 py-px text-[10px] font-normal uppercase tracking-wide text-muted-foreground">team</span>}
                          </div>
                          <div className="text-xs text-muted-foreground">{p.email}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <div>{when.format(new Date(p.createdAt))}</div>
                          <div className="text-xs text-muted-foreground">{ago(p.createdAt, now)}</div>
                        </td>
                        <td className="px-3 py-2">{METHOD_LABEL[p.provider] ?? p.provider}</td>
                        <td className="px-3 py-2">
                          {PLAN_LABEL[p.plan] ?? p.plan}
                          {p.subscription && p.subscription !== "active" && <div className="text-xs text-muted-foreground">{p.subscription.replace("_", " ")}</div>}
                        </td>
                        <td className="px-3 py-2">{p.twoFactor ? "On" : <span className="text-muted-foreground">Off</span>}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{p.lastSeenAt ? ago(p.lastSeenAt, now) : "over a week ago"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.pages > 1 && (
              <nav aria-label="Pages" className="flex items-center justify-between text-sm">
                <span className="text-xs text-muted-foreground">
                  {((f.page - 1) * f.size + 1).toLocaleString()}–{Math.min(f.page * f.size, data.total).toLocaleString()} of {data.total.toLocaleString()}
                </span>
                <div className="flex gap-1">
                  {f.page > 1 ? <Link href={peopleHref(f, { page: f.page - 1 })} className="rounded-md border border-border px-3 py-1 hover:bg-muted">Previous</Link> : <span className="rounded-md border border-border px-3 py-1 opacity-40">Previous</span>}
                  <span className="px-2 py-1 text-xs text-muted-foreground">Page {f.page} of {data.pages}</span>
                  {f.page < data.pages ? <Link href={peopleHref(f, { page: f.page + 1 })} className="rounded-md border border-border px-3 py-1 hover:bg-muted">Next</Link> : <span className="rounded-md border border-border px-3 py-1 opacity-40">Next</span>}
                </div>
              </nav>
            )}
          </section>
          <p className="text-xs text-muted-foreground">
            This list comes from the accounts themselves, not from analytics, so it is complete even for people who switched analytics off. It is never matched to what anyone did in the Studio. Last seen is when the account last signed in or renewed its session; sessions are kept for a week, so anything older shows as over a week ago.
          </p>
        </>
      )}
    </AdminShell>
  );
}
