"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Callout, hubInputClass, hubSelectClass, SectionLabel, Segmented } from "@/components/studio/datahub/ui/hub";
import { formatRelativeTime } from "@/components/studio/datahub/ui/format";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { parseCron, nextCronOccurrence } from "@/lib/pipelines/cron";
import { definitionStatus, getDefinition, getRevision, setTrigger } from "@/lib/pipelines/definitions/revisionStore";
import { coerceParameterValue } from "@/lib/pipelines/parameters";
import { pipelineSettings } from "@/lib/pipelines/settings";
import { INTERVAL_CHOICES, formatClock, initialCron, initialDaily, initialInterval, parseClock } from "@/lib/pipelines/triggers";
import type { ParameterValue, PipelineDefinition, PipelineParameter, PipelineTriggerConfig } from "@/lib/pipelines/types";

type Mode = "off" | "timed" | "datasetVersion";

interface Form {
  mode: Mode;
  /** "interval:<minutes>", "daily" or "cron". */
  timed: string;
  clock: string;
  cron: string;
  datasetId: string;
  skipMissed: boolean;
  /** What was typed for each parameter of the automatic runs; blank = the default. */
  values: Record<string, string>;
}

const DEFAULT_FORM: Form = { mode: "off", timed: "interval:60", clock: "08:00", cron: "0 8 * * 1-5", datasetId: "", skipMissed: false, values: {} };

/** A new schedule's form: what the person's pipeline settings say to do about a missed run. */
const defaultForm = (): Form => ({ ...DEFAULT_FORM, skipMissed: pipelineSettings().catchUp === "skip" });

/** A form's state from a stored trigger. */
function formFrom(trigger: PipelineTriggerConfig | undefined): Form {
  if (!trigger?.enabled) return defaultForm();
  const values = Object.fromEntries(Object.entries(trigger.parameterValues ?? {}).map(([k, v]) => [k, String(v)]));
  if (trigger.kind === "datasetVersion") return { ...defaultForm(), mode: "datasetVersion", datasetId: trigger.datasetId, values };
  const skipMissed = trigger.catchUp === "skip";
  if (trigger.kind === "interval") return { ...defaultForm(), mode: "timed", timed: `interval:${trigger.everyMinutes}`, skipMissed, values };
  if (trigger.kind === "daily") return { ...defaultForm(), mode: "timed", timed: "daily", clock: formatClock(trigger.atMinutes), skipMissed, values };
  return { ...defaultForm(), mode: "timed", timed: "cron", cron: trigger.expression, skipMissed, values };
}

type CronPreview = { ok: true; text: string } | { ok: false; message: string };

/** What a cron expression means right now: when it next comes due, or what is wrong with it. */
function previewCron(expression: string): CronPreview {
  const parsed = parseCron(expression);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const at = nextCronOccurrence(parsed.spec, Date.now());
  return { ok: true, text: at ? new Date(at).toLocaleString() : "" };
}

type Built = { ok: true; trigger: PipelineTriggerConfig } | { ok: false; message: string };

/** The trigger a form describes, or what is wrong with it. */
function buildTrigger(form: Form, schema: PipelineParameter[]): Built {
  // What the automatic runs are given: only the parameters with something typed, each held to its own rules.
  const parameterValues: Record<string, ParameterValue> = {};
  for (const [name, text] of Object.entries(form.values)) {
    const parameter = schema.find((p) => p.name === name);
    if (!parameter || text === "") continue;
    const coerced = coerceParameterValue(parameter, text);
    if (!coerced.ok) return { ok: false, message: coerced.message };
    parameterValues[name] = coerced.value;
  }
  const extras = Object.keys(parameterValues).length > 0 ? { parameterValues } : {};

  if (form.mode === "datasetVersion") {
    if (!form.datasetId) return { ok: false, message: "Choose a dataset to watch." };
    // Start from the version that exists now, so nothing runs for data that was already there.
    const current = useDatasetStore.getState().datasets[form.datasetId]?.currentVersionId;
    return { ok: true, trigger: { kind: "datasetVersion", datasetId: form.datasetId, enabled: true, ...(current ? { lastVersionId: current } : {}), ...extras } };
  }

  let base: PipelineTriggerConfig | null;
  if (form.timed === "daily") {
    const at = parseClock(form.clock);
    base = at === null ? null : initialDaily(at);
    if (!base) return { ok: false, message: "Choose a time of day." };
  } else if (form.timed === "cron") {
    const parsed = parseCron(form.cron);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    base = initialCron(form.cron);
    if (!base) return { ok: false, message: "That schedule can't be read." };
  } else {
    base = initialInterval(Number(form.timed.split(":")[1]) || 60);
  }
  return { ok: true, trigger: { ...base, ...(form.skipMissed ? { catchUp: "skip" as const } : {}), ...extras } as PipelineTriggerConfig };
}

/** Runs the pipeline by itself — on an interval, daily, on a cron schedule, or when a dataset gets a new
 *  version. Honest about its limit: only while DLWAY is open in this tab, and always the last published version. */
export function ScheduleSection({ definitionId, reloadKey }: { definitionId?: string; reloadKey: number }) {
  const [definition, setDefinition] = useState<PipelineDefinition | null>(null);
  const [schema, setSchema] = useState<PipelineParameter[]>([]);
  const [form, setForm] = useState<Form>(DEFAULT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [cronPreview, setCronPreview] = useState<CronPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The form is filled from the stored trigger once per pipeline; later reads only refresh what the scheduler writes (next time, last outcome).
  const seededFor = useRef<string | null>(null);

  const datasets = useDatasetStore((s) => s.datasets);
  const datasetOrder = useDatasetStore((s) => s.datasetOrder);
  const choices = datasetOrder.map((id) => datasets[id]).filter((d) => d && !d.deletedAt);

  useEffect(() => {
    if (!definitionId) return;
    let cancelled = false;
    const load = async () => {
      const row = await getDefinition(definitionId);
      if (cancelled || !row) return;
      setDefinition(row);
      // Automatic runs use the PUBLISHED version, so its parameters are the ones that can be given values.
      const revision = row.publishedRevisionId ? await getRevision(row.publishedRevisionId) : undefined;
      if (cancelled) return;
      setSchema(revision?.parameterSchema ?? []);
      if (seededFor.current !== definitionId) {
        seededFor.current = definitionId;
        const seeded = formFrom(row.trigger);
        setForm(seeded);
        setCronPreview(seeded.timed === "cron" ? previewCron(seeded.cron) : null);
      }
    };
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

  /** Takes a change of the form to the stored trigger. `retarget`: what runs, or when, changed — so the next time is worked out afresh;
   *  otherwise only what the runs are given changed and the times are left alone. */
  const change = (patch: Partial<Form>, retarget: boolean) => {
    const next = { ...form, ...patch };
    setForm(next);
    setCronPreview(next.mode === "timed" && next.timed === "cron" ? previewCron(next.cron) : null);
    if (next.mode === "off") return void apply(null);
    const built = buildTrigger(next, schema);
    setFormError(built.ok ? null : built.message);
    if (!built.ok) return;
    const existing = definition?.trigger;
    if (!retarget && existing?.enabled && existing.kind === built.trigger.kind) {
      const { parameterValues, ...rest } = built.trigger as { parameterValues?: Record<string, ParameterValue> } & PipelineTriggerConfig;
      const kept = { ...existing } as PipelineTriggerConfig & { parameterValues?: unknown; catchUp?: unknown };
      delete kept.parameterValues;
      delete kept.catchUp;
      void apply({ ...kept, ...(parameterValues ? { parameterValues } : {}), ...("catchUp" in rest && rest.catchUp ? { catchUp: rest.catchUp } : {}) } as PipelineTriggerConfig);
      return;
    }
    void apply(built.trigger);
  };

  if (!definitionId) {
    return (
      <div>
        <SectionLabel>Schedule</SectionLabel>
        <p className="mt-2 text-xs text-muted-foreground">Run this pipeline once to publish it, then it can run on a schedule.</p>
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
        value={form.mode}
        onChange={(mode: Mode) => change({ mode }, true)}
        options={[
          { value: "off", label: "Off" },
          { value: "timed", label: "On a schedule", disabled: !published, title: published ? "Run at times you choose" : "Publish the pipeline first" },
          { value: "datasetVersion", label: "New data", disabled: !published, title: published ? "Run when a dataset gets a new version" : "Publish the pipeline first" },
        ]}
      />

      {form.mode === "timed" && (
        <div className="mt-2 space-y-2">
          <select aria-label="How often" className={`${hubSelectClass} w-full`} value={form.timed} onChange={(e) => change({ timed: e.target.value }, true)}>
            {INTERVAL_CHOICES.map((choice) => (
              <option key={choice.minutes} value={`interval:${choice.minutes}`}>
                {choice.label}
              </option>
            ))}
            <option value="daily">Every day at a time…</option>
            <option value="cron">Custom schedule…</option>
          </select>
          {form.timed === "daily" && <input type="time" aria-label="Time of day" className={hubInputClass} value={form.clock} onChange={(e) => change({ clock: e.target.value }, true)} />}
          {form.timed === "cron" && (
            <div className="space-y-1">
              <input aria-label="Schedule expression" className={hubInputClass} value={form.cron} spellCheck={false} onChange={(e) => change({ cron: e.target.value }, true)} placeholder="30 8 * * 1-5" />
              {cronPreview?.ok === false && <p className="text-[11px] text-destructive">{cronPreview.message}</p>}
              {cronPreview?.ok && <p className="text-[10px] text-muted-foreground">Next: {cronPreview.text}</p>}
              <p className="text-[10px] leading-snug text-muted-foreground">
                Five parts, minute, hour, day of month, month, day of week, in your local time. <span className="font-mono">*/15 * * * *</span> is every 15 minutes; <span className="font-mono">30 8 * * 1-5</span> is
                08:30 on weekdays.
              </p>
            </div>
          )}
          <label className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <input type="checkbox" className="mt-0.5" checked={form.skipMissed} onChange={(e) => change({ skipMissed: e.target.checked }, false)} />
            <span>Skip a run that came due while DLWAY was closed (otherwise it runs once when you&rsquo;re back).</span>
          </label>
        </div>
      )}

      {form.mode === "datasetVersion" && (
        <select aria-label="Dataset to watch" className={`${hubSelectClass} mt-2 w-full`} value={form.datasetId} onChange={(e) => change({ datasetId: e.target.value }, true)}>
          <option value="">Choose a dataset to watch…</option>
          {choices.map((dataset) => (
            <option key={dataset.id} value={dataset.id}>
              {dataset.name}
            </option>
          ))}
        </select>
      )}

      {form.mode !== "off" && schema.length > 0 && (
        <div className="mt-2 space-y-1.5">
          <p className="text-[11px] font-medium">Values for automatic runs</p>
          {schema.map((p) => (
            <label key={p.name} className="block text-[11px] text-muted-foreground">
              {p.label || p.name}
              {p.type === "boolean" || p.type === "enum" ? (
                <select
                  aria-label={`Automatic run value of ${p.name}`}
                  className={`${hubSelectClass} mt-0.5 w-full`}
                  value={form.values[p.name] ?? ""}
                  onChange={(e) => change({ values: { ...form.values, [p.name]: e.target.value } }, false)}
                >
                  <option value="">default ({String(p.default)})</option>
                  {(p.type === "boolean" ? ["true", "false"] : (p.options ?? [])).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={`Automatic run value of ${p.name}`}
                  className={`${hubInputClass} mt-0.5`}
                  value={form.values[p.name] ?? ""}
                  placeholder={`default ${String(p.default)}`}
                  onChange={(e) => change({ values: { ...form.values, [p.name]: e.target.value } }, false)}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {formError && form.mode !== "off" && <p className="mt-1 text-[11px] text-destructive">{formError}</p>}

      {trigger?.enabled && (
        <div className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
          {trigger.kind !== "datasetVersion" && trigger.nextDueAt !== undefined && <p>Next run: {formatWhen(trigger.nextDueAt)}</p>}
          {trigger.kind === "datasetVersion" && <p>Runs once when the dataset gets a version that a pipeline didn&rsquo;t write.</p>}
          {trigger.lastTriggeredAt !== undefined && (
            <p>
              Last automatic run: {formatRelativeTime(trigger.lastTriggeredAt)}
              {trigger.lastMessage ? `: ${trigger.lastMessage}` : ""}
            </p>
          )}
          {trigger.lastTriggeredAt === undefined && trigger.lastMessage && <p>{trigger.lastMessage}</p>}
        </div>
      )}
      {!trigger?.enabled && trigger?.lastMessage && <p className="mt-2 text-[11px] text-hub-warn">{trigger.lastMessage}</p>}

      {form.mode !== "off" && (
        <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
          Runs only while DLWAY is open in this browser tab. Nothing runs while the browser is closed. It always runs the last published version, one run at a time.
        </p>
      )}
      {form.mode !== "off" && stale && <Callout tone="warn">This pipeline has unpublished changes. Automatic runs use the last published version until you Publish &amp; Run.</Callout>}
      {error && <Callout tone="danger">{error}</Callout>}
    </div>
  );
}

function formatWhen(timestamp: number): string {
  const ahead = timestamp - Date.now();
  if (ahead <= 0) return "as soon as possible"; // it is already due: the next check starts it
  if (ahead < 60_000) return "in under a minute";
  const inMinutes = Math.round(ahead / 60_000);
  if (inMinutes < 60) return `in ${inMinutes} minute${inMinutes === 1 ? "" : "s"}`;
  return new Date(timestamp).toLocaleString();
}
