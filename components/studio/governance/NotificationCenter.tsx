// governance/NotificationCenter.tsx
// The bell in the header: what wants the person's attention (mentions, certifications waiting, failed runs, warnings) with the unread count, and the project's activity log — who did what and when —
// that can be filtered, saved as a CSV and pruned to a retention.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getProfile } from "@/lib/account-store";
import { getActiveProjectId, subscribeProject } from "@/lib/project-store";
import { requestOpenView } from "@/lib/studioNavigation";
import { activityCsv, filterActivity, loadActivity, pruneStoredActivity, summarize, type ActivityEntry, type ActivityKind } from "@/lib/governance/activity";
import { forMe, isRead, loadNotifications, markStoredRead, NOTIFICATIONS_EVENT, unreadFor, type AppNotification } from "@/lib/governance/notifications";

const KINDS: ActivityKind[] = ["view", "export", "share", "edit", "refresh", "permission", "comment", "erase", "other"];

function person(): string {
  try {
    return getProfile().name?.trim() || "You";
  } catch {
    return "You";
  }
}

export function NotificationCenter() {
  const projectId = useSyncExternalStore(subscribeProject, getActiveProjectId, () => null);
  const me = person();
  const [list, setList] = useState<AppNotification[]>([]);
  const [log, setLog] = useState<ActivityEntry[]>([]);
  const [tab, setTab] = useState<"notifications" | "activity">("notifications");
  const [by, setBy] = useState("");
  const [kind, setKind] = useState<ActivityKind | "">("");
  const [days, setDays] = useState("90");
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    setList(await loadNotifications(projectId));
    setLog(await loadActivity(projectId));
  }, [projectId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the lists are read from the browser's database when the bell mounts
    void refresh();
    const on = () => void refresh();
    window.addEventListener(NOTIFICATIONS_EVENT, on);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, on);
  }, [refresh]);

  const unread = useMemo(() => unreadFor(list, me), [list, me]);
  const shown = useMemo(() => forMe(list, me).slice(0, 60), [list, me]);
  const entries = useMemo(() => filterActivity(log, { by: by || undefined, kind: kind || undefined }).slice(-200).reverse(), [log, by, kind]);
  const stats = useMemo(() => summarize(log), [log]);
  if (!projectId) return null;

  const saveCsv = () => {
    const url = URL.createObjectURL(new Blob([activityCsv(filterActivity(log, { by: by || undefined, kind: kind || undefined }))], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "activity.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Popover onOpenChange={(open) => open && void refresh()}>
      <PopoverTrigger asChild>
        <button className="relative h-10 w-10 rounded-md hover:bg-muted flex items-center justify-center" aria-label={`Notifications${unread.length > 0 ? `, ${unread.length} unread` : ""}`} title="Notifications and activity">
          <Bell className="h-5 w-5" />
          {unread.length > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">{unread.length > 99 ? "99+" : unread.length}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[26rem] max-h-[75vh] overflow-auto p-3 text-xs" align="end">
        <div className="mb-2 flex gap-1" role="tablist">
          {(["notifications", "activity"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`rounded px-2 py-1 ${tab === t ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground hover:bg-muted"}`} onClick={() => setTab(t)}>
              {t === "notifications" ? `Notifications${unread.length > 0 ? ` (${unread.length})` : ""}` : "Activity"}
            </button>
          ))}
        </div>
        {tab === "notifications" ? (
          <div className="space-y-1.5">
            {shown.length === 0 && <p className="text-muted-foreground">Nothing yet. Mentions, certifications waiting, failed runs and warnings are listed here.</p>}
            {unread.length > 0 && <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => void markStoredRead(projectId, me).then(refresh)}>Mark all read</Button>}
            {shown.map((n) => (
              <div key={n.id} className={`rounded border p-2 ${!isRead(n, me) ? "border-primary/40 bg-primary/5" : "border-border/50"}`}>
                <p className="font-semibold">{n.attention ? "⚠ " : ""}{n.title}</p>
                <p className="text-muted-foreground">{n.body}</p>
                <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{new Date(n.at).toLocaleString()}</span>
                  <span className="flex gap-2">
                    {n.link && <button className="underline" onClick={() => { void markStoredRead(projectId, me, n.id).then(refresh); requestOpenView({ view: n.link!.view as never, target: n.link!.target as never }); }}>Open</button>}
                    {!isRead(n, me) && <button className="underline" onClick={() => void markStoredRead(projectId, me, n.id).then(refresh)}>Mark read</button>}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-muted-foreground">{log.length} entries; {stats.byPerson.slice(0, 3).map((p) => `${p.by} ${p.count}`).join(", ") || "nobody yet"}.</p>
            <div className="flex gap-1">
              <select className="h-7 rounded-md border border-border bg-background px-1" aria-label="Person" value={by} onChange={(e) => setBy(e.target.value)}>
                <option value="">Everyone</option>
                {stats.byPerson.map((p) => <option key={p.by}>{p.by}</option>)}
              </select>
              <select className="h-7 rounded-md border border-border bg-background px-1" aria-label="Kind of activity" value={kind} onChange={(e) => setKind(e.target.value as ActivityKind | "")}>
                <option value="">Everything</option>
                {KINDS.map((k) => <option key={k}>{k}</option>)}
              </select>
              <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={saveCsv}>Save as CSV</Button>
            </div>
            <ul className="space-y-1">
              {entries.map((e) => (
                <li key={e.id} className="border-b border-border/40 pb-1">
                  <span className="text-muted-foreground">{new Date(e.at).toLocaleString()}</span> · <b>{e.by}</b> · <span className="uppercase text-[9px] tracking-wide text-muted-foreground">{e.kind}</span>
                  <p>{e.action}{e.target ? <span className="text-muted-foreground"> ({e.target})</span> : null}</p>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-1 border-t border-border/60 pt-2">
              <span>Keep the last</span>
              <Input className="h-7 w-16 text-xs" aria-label="Days to keep" value={days} onChange={(e) => setDays(e.target.value)} />
              <span>days</span>
              <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={async () => { const out = await pruneStoredActivity(projectId, { olderThanDays: Math.max(1, Number(days) || 90) }); setNote(`${out.removed} entries older than ${days} days removed; ${out.kept} kept.`); await refresh(); }}>Remove older</Button>
            </div>
            {note && <p className="text-muted-foreground" role="status">{note}</p>}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
