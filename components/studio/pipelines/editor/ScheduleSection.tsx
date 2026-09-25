"use client";
import { useCallback, useEffect, useState } from "react";
import { Callout, hubInputClass, hubSelectClass, SectionLabel, Segmented } from "@/components/studio/datahub/ui/hub";
import { formatRelativeTime } from "@/components/studio/datahub/ui/format";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { definitionStatus, getDefinition, setTrigger } from "@/lib/pipelines/definitions/revisionStore";
import { INTERVAL_CHOICES, formatClock, initialDaily, initialInterval, parseClock } from "@/lib/pipelines/triggers";
import type { PipelineDefinition, PipelineTriggerConfig } from "@/lib/pipelines/types";

type Mode = "off" | "interval" | "daily" | "datasetVersion";

const DEFAULT_MINUTES = 60;
const DEFAULT_CLOCK = "08:00";

/** Runs the pipeline by itself — on an interval, daily at a time, or when a dataset gets a new version. Honest about
 *  its limit: only while DLWAY is open in this tab, and always the last published version. */
export function ScheduleSection({ definitionId, reloadKey }: { definitionId?: string; reloadKey: number }) {
  const [definition, setDefinition] = useState<PipelineDefinition | null>(null);
  const [mode, setMode] = useState<Mode>("off");
  const [minutes, setMinutes] = useState(DEFAULT_MINUTES);
  const [clock, setClock] = useState(DEFAULT_CLOCK);
  const [datasetId, setDatasetId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const datasets = useDatasetStore((s) => s.datasets);
  const datasetOrder = useDatasetStore((s) => s.datasetOrder);
  const choices = datasetOrder.map((id) => datasets[id]).filter((d) => d && !d.deletedAt);

  // Reads the definition (and follows the scheduler's own updates: next time, last outcome).
  useEffect(() => {
    if (!definitionId) return;
    let cancelled = false;
    const load = () =>
      getDefinition(definitionId).then((row) => {
        if (cancelled || !row) return;
        setDefinition(row);
        const trigger = row.trigger;
        if (trigger?.enabled) {
          setMode(trigger.kind);
          if (trigger.kind === "interval") setMinutes(trigger.everyMinutes);
          else if (trigger.kind === "daily") setClock(formatClock(trigger.atMinutes));
          else setDatasetId(trigger.datasetId);
        }
      });
    void load();
    const timer = setInterval(() => void load(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [definitionId, reloadKey]);

  const apply = useCallback(
    async (next: PipelineTriggerConfig | null) => {
      if (!definitionId) return;
      setError(null);
      try {
        const saved = await setTrigger(definitionId, next);
        if (saved) setDefinition(saved);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not save the schedule.");
      }
    },
    [definitionId],
  );

  const changeMode = (value: Mode) => {
    setMode(value);
    if (value === "off") void apply(null);
    else if (value === "interval") void apply(initialInterval(minutes));
    else if (value === "daily") {
      const at = parseClock(clock);
      if (at !== null) void apply(initialDaily(at));
    } else if (datasetId) void apply(watchDataset(datasetId));
    // Watching a dataset waits until one is chosen.
  };

  const changeMinutes = (value: number) => {
    setMinutes(value);
    void apply(initialInterval(value));
  };

  const changeClock = (value: string) => {
    setClock(value);
    const at = parseClock(value); // an input that isn't a full time yet changes nothing
    if (at !== null) void apply(initialDaily(at));
  };

  const changeDataset = (value: string) => {
    setDatasetId(value);
    if (value) void apply(watchDataset(value));
  };

  if (!definitionId) {
    return (
      <div>
        <SectionLabel>Schedule</SectionLabel>
        <p className="mt-2 text-xs text-muted-foreground">Run this pipeline once to publish it — then it can run on a schedule.</p>
      </div>
    );
  }

  const trigger = definition?.trigger;
  const published = !!definition?.publishedRevisionId;
  const stale = definition ? definitionStatus(definition) === "unpublished-changes" : false;

  return (
    <div>
      <SectionLabel>Schedule</SectionLabel>
      <Segmented
        className="mt-2 w-full"
        size="sm"
        value={mode}
        onChange={changeMode}
        options={[
          { value: "off", label: "Off" },
          { value: "interval", label: "Every…", disabled: !published, title: published ? undefined : "Publish the pipeline first" },
          { value: "daily", label: "Daily", disabled: !published, title: published ? "Run once a day at a time you choose" : "Publish the pipeline first" },
          { value: "datasetVersion", label: "New data", disabled: !published, title: published ? "Run when a dataset gets a new version" : "Publish the pipeline first" },
        ]}
      />

      {mode === "interval" && (
        <select aria-label="How often" className={`${hubSelectClass} mt-2 w-full`} value={minutes} onChange={(e) => changeMinutes(Number(e.target.value))}>
          {INTERVAL_CHOICES.map((choice) => (
            <option key={choice.minutes} value={choice.minutes}>
              {choice.label}
            </option>
          ))}
        </select>
      )}

      {mode === "daily" && <input type="time" aria-label="Time of day" className={`${hubInputClass} mt-2`} value={clock} onChange={(e) => changeClock(e.target.value)} />}

      {mode === "datasetVersion" && (
        <select aria-label="Dataset to watch" className={`${hubSelectClass} mt-2 w-full`} value={datasetId} onChange={(e) => changeDataset(e.target.value)}>
          <option value="">Choose a dataset to watch…</option>
          {choices.map((dataset) => (
            <option key={dataset.id} value={dataset.id}>
              {dataset.name}
            </option>
          ))}
        </select>
      )}

      {trigger?.enabled && (
        <div className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
          {(trigger.kind === "interval" || trigger.kind === "daily") && trigger.nextDueAt !== undefined && <p>Next run: {formatWhen(trigger.nextDueAt)}</p>}
          {trigger.kind === "datasetVersion" && <p>Runs once when the dataset gets a version that a pipeline didn&rsquo;t write.</p>}
          {trigger.lastTriggeredAt !== undefined && (
            <p>
              Last automatic run: {formatRelativeTime(trigger.lastTriggeredAt)}
              {trigger.lastMessage ? ` — ${trigger.lastMessage}` : ""}
            </p>
          )}
        </div>
      )}

      {mode !== "off" && (
        <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
          Runs only while DLWAY is open in this browser tab &mdash; nothing runs while the browser is closed. A run that came due meanwhile happens once when you&rsquo;re back. It always runs the last
          published version, one run at a time.
        </p>
      )}
      {mode !== "off" && stale && <Callout tone="warn">This pipeline has unpublished changes. Scheduled runs use the last published version until you Publish &amp; Run.</Callout>}
      {error && <Callout tone="danger">{error}</Callout>}
    </div>
  );
}

function watchDataset(datasetId: string): PipelineTriggerConfig {
  // Start from the version that exists now, so nothing runs for data that was already there.
  const current = useDatasetStore.getState().datasets[datasetId]?.currentVersionId;
  return { kind: "datasetVersion", datasetId, enabled: true, ...(current ? { lastVersionId: current } : {}) };
}

function formatWhen(timestamp: number): string {
  const inMinutes = Math.round((timestamp - Date.now()) / 60_000);
  if (inMinutes <= 0) return "as soon as possible";
  if (inMinutes < 60) return `in ${inMinutes} minute${inMinutes === 1 ? "" : "s"}`;
  return new Date(timestamp).toLocaleString();
}
