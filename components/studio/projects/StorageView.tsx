"use client";

// Storage: which module is using the most space in a project, exactly what in it is using the space, and a way to delete what is
// not wanted. Two numbers on every row: what it holds, and what deleting it gives back (a file another item also uses is not
// given back until the last one goes). Sizes of files are exact; records are measured as saved text and are about.

import { useMemo, useState } from "react";
import { HardDrive, Lock, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requestOpenView } from "@/lib/studioNavigation";
import { STORAGE_MODULE_INFO, type StorageActionId, type StorageItem, type StorageReport } from "@/lib/storage";
import { browserParts } from "@/lib/storage/browserBreakdown";
import { Callout, Hint, HubButton, ProgressBar, SectionLabel, Tag } from "../datahub/ui/hub";
import { formatBytes, formatRelativeTime, plural } from "../datahub/ui/format";
import { Card, EmptyState, SectionHeader, SelectField } from "../research/kit";
import { useStorage, type PendingDelete, type StorageController } from "./useStorage";

const NEAR_QUOTA_PERCENT = 80;

const ACTION_LABEL: Record<StorageActionId, { button: string; verb: string }> = {
  delete: { button: "Delete", verb: "Delete" },
  removeOldVersions: { button: "Remove old versions", verb: "Remove old versions of" },
  pruneRuns: { button: "Trim run history", verb: "Trim the run history of" },
};

function BrowserCard({ report, ctl }: { report: StorageReport; ctl: StorageController }) {
  const browser = report.browser;
  const near = !!browser && browser.usagePercent >= NEAR_QUOTA_PERCENT;
  const modelBytes = (ctl.encoders ?? []).reduce((sum, group) => sum + group.bytes, 0);
  const parts = browser ? browserParts({ usageBytes: browser.usageBytes, projectBytes: report.totalBytes, modelBytes, breakdown: ctl.breakdown }) : [];
  const largestPart = Math.max(1, ...parts.map((part) => part.bytes));
  return (
    <Card className="space-y-3 p-4">
      <SectionHeader
        title="This browser"
        description="What this site is allowed to keep on your computer, and how much of it is used."
        right={
          browser ? (
            browser.persisted ? (
              <Tag tone="success" filled title="The browser will not clear this site's data when space runs low">kept</Tag>
            ) : (
              <HubButton size="sm" variant="outline" onClick={() => void ctl.keepStorage()} title="Ask the browser not to clear this data when space runs low">
                Keep my data
              </HubButton>
            )
          ) : undefined
        }
      />
      {browser ? (
        <>
          <div role="meter" aria-label="Browser storage used" aria-valuemin={0} aria-valuemax={browser.quotaBytes} aria-valuenow={browser.usageBytes} aria-valuetext={`${formatBytes(browser.usageBytes)} of ${formatBytes(browser.quotaBytes)}`}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12px]">
              <span className="text-muted-foreground">{formatBytes(browser.usageBytes)} of {formatBytes(browser.quotaBytes)} used</span>
              <span className={cn("font-mono tabular-nums", near ? "text-hub-danger" : "text-muted-foreground")}>{browser.usagePercent < 10 ? browser.usagePercent.toFixed(1) : Math.round(browser.usagePercent)}%</span>
            </div>
            <ProgressBar pct={browser.usagePercent} tone={near ? "warn" : "gradient"} />
          </div>
          {near && <Callout tone="danger">Storage is nearly full. Delete what you no longer need below, or the browser may refuse to save more.</Callout>}
          <div>
            <p className="mb-1.5 text-[12px] text-muted-foreground">What the {formatBytes(browser.usageBytes)} is made of{ctl.breakdown ? "" : " (still reading the browser's file storage…)"}:</p>
            <ul className="space-y-1">
              {parts.map((part) => (
                <li key={part.id} title={part.note} className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto] items-center gap-3 text-[12px]">
                  <span className="truncate text-foreground">{part.label}</span>
                  <ProgressBar pct={(part.bytes / largestPart) * 100} />
                  <span className="whitespace-nowrap text-right font-mono text-[11.5px] tabular-nums text-foreground/90">{formatBytes(part.bytes)}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : (
        <p className="text-[12px] text-muted-foreground">This browser does not say how much storage is used or allowed.</p>
      )}
    </Card>
  );
}

function ModulesCard({ report, ctl }: { report: StorageReport; ctl: StorageController }) {
  const largest = Math.max(1, ...report.modules.map((m) => m.bytes));
  return (
    <Card className="space-y-3 p-4">
      <SectionHeader
        title="Where the space goes"
        description="Each file is counted once, in the first module that uses it, so these add up to the project's total."
        right={
          <HubButton size="sm" variant={ctl.module === "all" ? "solid" : "outline"} onClick={() => ctl.setModule("all")}>
            All modules
          </HubButton>
        }
      />
      {report.modules.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">Nothing is stored for this project yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {report.modules.map((usage) => {
            const share = report.totalBytes > 0 ? (usage.bytes / report.totalBytes) * 100 : 0;
            const active = ctl.module === usage.module;
            return (
              <li key={usage.module}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => ctl.setModule(active ? "all" : usage.module)}
                  className={cn("grid w-full grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors", active ? "border-primary/50 bg-primary/[0.07]" : "border-transparent hover:bg-foreground/[0.04]")}
                >
                  <span className="truncate text-[12.5px] font-medium text-foreground">{usage.label}</span>
                  <ProgressBar pct={(usage.bytes / largest) * 100} />
                  <span className="whitespace-nowrap text-right font-mono text-[11.5px] tabular-nums text-foreground/90">
                    {formatBytes(usage.bytes)} <span className="text-muted-foreground">· {share < 1 && usage.bytes > 0 ? "<1" : Math.round(share)}% · {plural(usage.items, "item")}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function open(item: StorageItem) {
  if (!item.target) return;
  // Data Hub opens on a dataset; the other views open as themselves.
  requestOpenView({ view: item.target.view, target: item.target.view === "data" && item.target.assetId ? { datasetId: item.target.assetId } : undefined });
}

function ItemRow({ item, ctl }: { item: StorageItem; ctl: StorageController }) {
  const extras = item.actions.filter((action) => action !== "delete");
  const canDelete = item.actions.includes("delete") && !item.viewOnly;
  const title = item.sharesWith.length > 0 ? `Shares files with ${item.sharesWith.map((s) => s.title).join(", ")}` : undefined;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
      {canDelete ? (
        <input type="checkbox" aria-label={`Select ${item.title}`} checked={ctl.selected.has(item.id)} onChange={() => ctl.toggle(item.id)} className="h-3.5 w-3.5 accent-primary" />
      ) : (
        <span title={item.viewOnly} className="grid h-3.5 w-3.5 place-items-center text-muted-foreground"><Lock aria-hidden className="h-3 w-3" /><span className="sr-only">{item.viewOnly ?? "Cannot be deleted from here"}</span></span>
      )}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate text-[13px] font-medium text-foreground">{item.title}</span>
          {item.sharesWith.length > 0 && <Tag tone="accent" title={title}>shares files with {item.sharesWith.length === 1 ? item.sharesWith[0].title : plural(item.sharesWith.length, "other item")}</Tag>}
          {item.missingFiles > 0 && <Tag tone="warn" title="Files this item names that are not in this browser's storage (kept on disk, or lost)">{plural(item.missingFiles, "file")} not stored here</Tag>}
        </div>
        <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
          {[item.subtitle, item.records > 1 ? plural(item.records, "record") : null, item.updatedAt ? formatRelativeTime(item.updatedAt) : null].filter(Boolean).join(" · ")}
        </p>
        {item.viewOnly && <p className="mt-0.5 text-[11.5px] text-muted-foreground/90">{item.viewOnly}</p>}
      </div>
      <div className="flex items-center gap-3">
        <div className="text-right font-mono text-[11.5px] tabular-nums">
          <div className="text-foreground">{formatBytes(item.bytes)}</div>
          <div className="text-muted-foreground" title="What deleting it gives back">frees {formatBytes(item.frees)}</div>
        </div>
        <div className="flex items-center gap-1.5">
          {item.target && <HubButton size="xs" variant="text" onClick={() => open(item)}>Open</HubButton>}
          {ctl.isOpenProject && extras.map((action) => (
            <HubButton key={action} size="xs" variant="outline" disabled={ctl.working} onClick={() => void ctl.ask([item], action)}>{ACTION_LABEL[action].button}</HubButton>
          ))}
          {ctl.isOpenProject && canDelete && (
            <HubButton size="xs" variant="danger" disabled={ctl.working} onClick={() => void ctl.ask([item])} aria-label={`Delete ${item.title}`}>
              <Trash2 className="h-3 w-3" /> Delete
            </HubButton>
          )}
        </div>
      </div>
    </li>
  );
}

function ItemsCard({ ctl, report }: { ctl: StorageController; report: StorageReport }) {
  const [showSmall, setShowSmall] = useState(false);
  const label = ctl.module === "all" ? "Everything in this project" : STORAGE_MODULE_INFO[ctl.module].label;
  const rows = showSmall ? [...ctl.shown, ...ctl.small] : ctl.shown;
  const chosen = useMemo(() => report.items.filter((item) => ctl.selected.has(item.id)), [report, ctl.selected]);
  const chosenFrees = chosen.reduce((sum, item) => sum + item.frees, 0);
  return (
    <Card className="overflow-hidden">
      <div className="space-y-3 p-4 pb-3">
        <SectionHeader
          title={label}
          count={plural(ctl.shown.length + ctl.small.length, "item")}
          description="Largest first. “Frees” is what deleting the item gives back."
          right={
            chosen.length > 0 && ctl.isOpenProject ? (
              <>
                <span className="text-[12px] text-muted-foreground">{chosen.length} selected · frees {formatBytes(chosenFrees)}</span>
                <HubButton size="sm" variant="outline" onClick={ctl.clearSelection}>Clear</HubButton>
                <HubButton size="sm" variant="danger" disabled={ctl.working} onClick={() => void ctl.ask(chosen)}>Delete selected</HubButton>
              </>
            ) : undefined
          }
        />
        {!ctl.isOpenProject && <Callout tone="neutral">This project is not the one you have open. Open it to delete from it; here you can only look.</Callout>}
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-border px-4 py-6 text-center text-[12.5px] text-muted-foreground">Nothing here yet.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {rows.map((item) => <ItemRow key={item.id} item={item} ctl={ctl} />)}
        </ul>
      )}
      {ctl.small.length > 0 && (
        <div className="border-t border-border px-4 py-2.5">
          <HubButton size="sm" variant="text" onClick={() => setShowSmall((v) => !v)}>
            {showSmall ? "Hide the small ones" : `Show ${plural(ctl.small.length, "small item")} under 1 KB`}
          </HubButton>
        </div>
      )}
    </Card>
  );
}

function DownloadsCard({ ctl }: { ctl: StorageController }) {
  const downloads = ctl.breakdown?.downloads ?? [];
  if (downloads.length === 0) return null;
  const total = downloads.reduce((sum, download) => sum + download.bytes, 0);
  return (
    <Card className="space-y-3 p-4">
      <SectionHeader
        title="Downloads kept in pieces"
        description="A downloaded file is saved here first, so a dropped connection or a closed tab carries on instead of starting again. It is cleared once the dataset is in your library; one that was cancelled or failed is kept for a day (a stopped one for a week) in case you try again. It belongs to no project, so it is not in the lists below. Delete what you will not need."
        right={
          <>
            <Tag>{formatBytes(total)}</Tag>
            {downloads.length > 1 && (
              <HubButton size="xs" variant="danger" disabled={ctl.working || downloads.every((download) => download.active)} onClick={() => void ctl.removeDownloads(downloads)}>
                Delete all
              </HubButton>
            )}
          </>
        }
      />
      <ul className="divide-y divide-border rounded-lg border border-border">
        {downloads.map((download) => (
          <li key={download.id} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] text-foreground">{download.label}</p>
              <p className="text-[11.5px] text-muted-foreground">
                {[
                  plural(download.files, "piece"),
                  download.total && download.bytes < download.total ? `${formatBytes(download.bytes)} of ${formatBytes(download.total)} so far` : download.status === "done" ? "finished" : null,
                  download.active ? "downloading now" : download.updatedAt ? formatRelativeTime(download.updatedAt) : null,
                ].filter(Boolean).join(" · ")}
              </p>
            </div>
            <span className="font-mono text-[11.5px] tabular-nums text-foreground/90">{formatBytes(download.bytes)}</span>
            <HubButton size="xs" variant="danger" disabled={ctl.working || download.active} title={download.active ? "It is downloading right now" : undefined} onClick={() => void ctl.removeDownloads([download])} aria-label={`Delete ${download.label}`}>
              <Trash2 className="h-3 w-3" /> Delete
            </HubButton>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function EncodersCard({ ctl }: { ctl: StorageController }) {
  const groups = ctl.encoders ?? [];
  const total = groups.reduce((sum, g) => sum + g.bytes, 0);
  return (
    <Card className="space-y-3 p-4">
      <SectionHeader
        title="Downloaded models"
        description="Models the browser fetched to read text or images (fine-tuning a head, running it in Deployment). They are kept for the whole browser, not for one project. Another project may use the same one; it is downloaded again the next time it is needed."
        right={groups.length > 0 ? <Tag>{formatBytes(total)}</Tag> : undefined}
      />
      {ctl.encoders === null ? (
        <p className="text-[12.5px] text-muted-foreground">Looking…</p>
      ) : groups.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">No models have been downloaded in this browser.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {groups.map((group) => (
            <li key={group.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-[12px] text-foreground">{group.kind === "runtime" ? "Runtime files (shared by every model)" : group.id}</p>
                <p className="text-[11.5px] text-muted-foreground">{plural(group.files, "file")}</p>
              </div>
              <span className="font-mono text-[11.5px] tabular-nums text-foreground/90">{formatBytes(group.bytes)}</span>
              <HubButton size="xs" variant="danger" disabled={ctl.working} onClick={() => void ctl.removeEncoder(group)} aria-label={`Delete ${group.id}`}>
                <Trash2 className="h-3 w-3" /> Delete
              </HubButton>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ConfirmDialog({ pending, onConfirm, onCancel }: { pending: PendingDelete | null; onConfirm: () => void; onCancel: () => void }) {
  const plans = pending?.plans ?? [];
  const blocked = plans.filter((plan) => plan.refusal);
  const allowed = plans.filter((plan) => !plan.refusal);
  const frees = allowed.reduce((sum, plan) => sum + plan.frees, 0);
  const verb = pending ? ACTION_LABEL[pending.action].verb : "Delete";
  const one = plans.length === 1 ? plans[0] : null;
  return (
    <AlertDialog open={!!pending} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{one ? `${verb} “${one.item.title}”?` : `${verb} ${plural(plans.length, "item")}?`}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-[13px]">
              {allowed.length > 0 && (
                <p>This gives back about <strong>{formatBytes(frees)}</strong> and cannot be undone.</p>
              )}
              {allowed.map((plan) => plan.usedBy.length > 0 && (
                <div key={plan.item.id}>
                  <p className="font-medium text-foreground">{one ? "What this affects" : `“${plan.item.title}”`}</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {plan.usedBy.map((reason) => <li key={reason}>{reason}</li>)}
                  </ul>
                </div>
              ))}
              {allowed.some((plan) => plan.item.sharesWith.length > 0) && (
                <p className="text-muted-foreground">Files that another item also uses stay until that one is deleted too.</p>
              )}
              {[...new Set(allowed.map((plan) => plan.note).filter((note): note is string => !!note))].map((note) => (
                <p key={note} className="whitespace-pre-line text-muted-foreground">{note}</p>
              ))}
              {blocked.map((plan) => (
                <p key={plan.item.id} className="text-hub-danger">“{plan.item.title}” cannot be done: {plan.refusal}</p>
              ))}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={allowed.length === 0} onClick={onConfirm} className={buttonVariants({ variant: "destructive" })}>
            {verb === "Delete" ? "Delete" : "Do it"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function StorageView() {
  const ctl = useStorage();
  const { report } = ctl;
  const [cleanOpen, setCleanOpen] = useState(false);
  return (
    <div className="hub-surface flex min-h-0 flex-1 flex-col overflow-hidden text-foreground">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border/70 px-6 py-3">
        <span aria-hidden className="hub-gradient grid h-6 w-6 shrink-0 place-items-center rounded-[7px] text-primary-foreground"><HardDrive className="h-3.5 w-3.5" /></span>
        <h2 className="font-display text-[14px] font-semibold tracking-tight">Storage</h2>
        <SectionLabel className="ml-1">project</SectionLabel>
        <label className="sr-only" htmlFor="storage-project">Project</label>
        <SelectField id="storage-project" size="sm" className="w-56" value={ctl.projectId ?? ""} onChange={(event) => ctl.setProjectId(event.target.value || null)} disabled={ctl.projects.length === 0}>
          {ctl.projects.length === 0 && <option value="">No saved projects</option>}
          {ctl.projects.map((project) => <option key={project.id} value={project.id}>{project.projectName}</option>)}
        </SelectField>
        <span className="flex-1" />
        {ctl.scanning && <span className="text-[12px] text-muted-foreground" role="status">Reading storage…</span>}
        <HubButton
          size="sm"
          variant="outline"
          onClick={() => setCleanOpen(true)}
          disabled={ctl.working || ctl.scanning || !ctl.isOpenProject}
          title={ctl.isOpenProject ? "Remove files that nothing in any of your saved projects uses any more" : "Open this project to clean it up"}
        >
          <Sparkles className="h-3 w-3" /> Clean up unused files
        </HubButton>
        <HubButton size="sm" variant="outline" onClick={() => void ctl.rescan()} disabled={ctl.scanning || !ctl.projectId}>
          <RefreshCw className={cn("h-3 w-3", ctl.scanning && "animate-spin")} /> Rescan
        </HubButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-6 py-6">
          {ctl.error && <Callout tone="danger" actions={<HubButton size="xs" variant="outline" onClick={() => void ctl.rescan()}>Try again</HubButton>}>Could not read storage: {ctl.error}</Callout>}
          {!ctl.projectId ? (
            <EmptyState icon={<HardDrive className="h-5 w-5" />} title="No project to look at">Create or open a project, and its storage shows here.</EmptyState>
          ) : !report ? (
            !ctl.error && <p className="text-[12.5px] text-muted-foreground">Reading storage…</p>
          ) : (
            <>
              <BrowserCard report={report} ctl={ctl} />
              <DownloadsCard ctl={ctl} />
              <ModulesCard report={report} ctl={ctl} />
              <ItemsCard report={report} ctl={ctl} />
              <EncodersCard ctl={ctl} />
              <Hint>File sizes are exact. Records (a dataset&apos;s versions, a pipeline&apos;s runs) are measured as saved text, so those are about. Deleting asks the module that owns the item to do it, and files that nothing uses any more go with it.</Hint>
            </>
          )}
        </div>
      </div>
      <ConfirmDialog pending={ctl.pending} onConfirm={() => void ctl.confirm()} onCancel={ctl.cancel} />
      <AlertDialog open={cleanOpen} onOpenChange={setCleanOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clean up unused files?</AlertDialogTitle>
            <AlertDialogDescription>
              Removes the files that no dataset in any of your saved projects uses any more: what a past fault left behind and no delete could find. Files still in use, in this project or another, are left alone. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setCleanOpen(false);
                void ctl.cleanUp();
              }}
              className={buttonVariants({ variant: "destructive" })}
            >
              Clean up
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
