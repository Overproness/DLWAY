// Turning one batch of allowed events into the writes that record it. The planning is pure (a batch and a few facts in, MongoDB update
// documents out), so every rule about what is kept is tested without a database; storeIngestPlan only runs the writes.
//
// What is kept of a visit: counters and times on one session document (page views per module and per website page, active seconds per
// module), the first page and where it came from, and coarse facts the server learned (country, device, browser and operating system
// families, signed in or not). Clicks, errors and "what people got done" are counted per day. AI requests and agent tools are counted
// per day too, with their tokens, seconds and failures added up: numbers only. No event is stored by itself, and no IP
// address, user-agent text, raw browser id, file name, prompt or value is stored anywhere.

import { ACTIVATION_EVENTS, AI_EVENTS, normalizeEvent, type AnalyticsBatch, type AnalyticsEventName, type NormalizedEvent } from "./events";
import { dayOf } from "./day";
import { analyticsKey } from "./keys";

const DAY_MS = 86_400_000;
/** How long what is kept lives: a visit 400 days (13 months), a click or an error 90 days, a count of what people got done 400 days. */
export const RETENTION_DAYS = { session: 400, short: 90, activation: 400 } as const;

export interface IngestContext {
  secret: string;
  timeZone: string;
  now: number;
  country?: string | null;
  device?: string | null;
  browser?: string | null;
  os?: string | null;
  /** The visit is from a signed-in account (decided on the server from a valid token or session cookie, never from the browser). */
  signedIn: boolean;
}

export interface TallyWrite {
  filter: { day: string; name: string; module: string; a: string; b: string };
  /** `count` always; AI events also add up `inputTokens`, `outputTokens`, `seconds` and `failed`. */
  update: { $inc: { count: number } & Record<string, number>; $setOnInsert: { expireAt: Date }; $addToSet?: { visitors: string } };
}

export interface IngestPlan {
  sessionKey: string;
  visitorKey: string;
  /** The update for the visit's document (an upsert). */
  sessionUpdate: Record<string, Record<string, unknown>>;
  tallies: TallyWrite[];
  /** Events that passed the allowlist. */
  accepted: number;
}

const plain = (v: string | null | undefined, max = 24): string | undefined => {
  const s = (v ?? "").toLowerCase().replace(/[^a-z0-9 ._-]/g, "").trim().slice(0, max);
  return s || undefined;
};

function eventTime(event: NormalizedEvent, now: number): number {
  return event.at !== undefined && event.at > now - DAY_MS && event.at < now + 60_000 ? event.at : now;
}

const text = (value: string | number | boolean | undefined): string => (value === undefined ? "" : String(value));

/** Which details of an event say what kind of thing it was: the two short text slots a daily count is kept under. */
function slotsOf(event: NormalizedEvent): { a: string; b: string } {
  const p = event.properties;
  switch (event.name) {
    case "ui_click":
    case "rage_click":
      return { a: text(p.role), b: text(p.label) };
    case "client_error":
      return { a: text(p.kind), b: text(p.message) };
    case "user_error":
      return { a: "", b: text(p.message) };
    case "feedback_sent":
    case "model_trained":
      return { a: text(p.kind), b: "" };
    case "dataset_added":
      return { a: text(p.source), b: "" };
    case "pipeline_run":
      return { a: text(p.trigger), b: p.ok === undefined ? "" : p.ok ? "ok" : "failed" };
    case "deployment_published":
      return { a: text(p.target), b: "" };
    case "device_connected":
      return { a: text(p.transport), b: "" };
    case "ai_call":
      return { a: text(p.surface), b: `${text(p.provider) || "unknown"} ${text(p.model) || "unknown"}` };
    case "ai_tool":
      return { a: text(p.surface), b: text(p.tool) };
    default:
      return { a: "", b: "" };
  }
}

const COUNTED: ReadonlySet<AnalyticsEventName> = new Set<AnalyticsEventName>(["ui_click", "rage_click", "client_error", "user_error", "feedback_sent", ...ACTIVATION_EVENTS, ...AI_EVENTS]);
const LONG_KEPT: ReadonlySet<string> = new Set<string>([...ACTIVATION_EVENTS, ...AI_EVENTS]);

/** What an AI event adds to its day's tally besides one more to the count. */
function aiSums(event: NormalizedEvent): Record<string, number> {
  const p = event.properties;
  const sums: Record<string, number> = {};
  if (typeof p.input_tokens === "number") sums.inputTokens = p.input_tokens;
  if (typeof p.output_tokens === "number") sums.outputTokens = p.output_tokens;
  if (typeof p.seconds === "number") sums.seconds = p.seconds;
  if (p.ok === false) sums.failed = 1;
  return sums;
}
const WITH_VISITORS: ReadonlySet<AnalyticsEventName> = new Set<AnalyticsEventName>(["client_error", "user_error"]);

export function buildIngestPlan(batch: AnalyticsBatch, ctx: IngestContext): IngestPlan | null {
  const events = batch.events.map((e) => normalizeEvent(e)).filter((e): e is NormalizedEvent => e !== null);
  if (events.length === 0) return null;

  const visitorKey = analyticsKey(ctx.secret, "visitor", batch.anonId);
  const sessionKey = analyticsKey(ctx.secret, "session", batch.sessionId);
  const times = events.map((e) => eventTime(e, ctx.now));
  const first = Math.min(...times);
  const last = Math.max(...times);

  const inc: Record<string, number> = { events: events.length };
  interface Entry { module?: string; page?: string; ref?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string }
  let entry: Entry | null = null;
  const tallies = new Map<string, TallyWrite>();
  const retention = (days: number) => new Date(ctx.now + days * DAY_MS);
  const day = dayOf(ctx.now, ctx.timeZone);

  for (const event of events) {
    const moduleId = text(event.properties.module) || "other";
    if (event.name === "module_view") {
      inc.views = (inc.views ?? 0) + 1;
      inc[`viewsBy.${moduleId}`] = (inc[`viewsBy.${moduleId}`] ?? 0) + 1;
      const page = text(event.properties.page);
      if (page) inc[`pages.${page}`] = (inc[`pages.${page}`] ?? 0) + 1;
      // The first view the batch holds that came with a referrer or a page is the visit's entry; the database keeps only the first batch's.
      if (!entry) {
        entry = {
          module: moduleId,
          page: page || undefined,
          ref: text(event.properties.ref) || undefined,
          utmSource: text(event.properties.utm_source) || undefined,
          utmMedium: text(event.properties.utm_medium) || undefined,
          utmCampaign: text(event.properties.utm_campaign) || undefined,
          utmContent: text(event.properties.utm_content) || undefined,
        };
      }
    } else if (event.name === "module_time") {
      const seconds = Number(event.properties.seconds);
      if (Number.isFinite(seconds) && seconds > 0) inc[`seconds.${moduleId}`] = Math.round(((inc[`seconds.${moduleId}`] ?? 0) + seconds) * 10) / 10;
    }
    if (COUNTED.has(event.name)) {
      const { a, b } = slotsOf(event);
      const key = `${event.name}|${moduleId}|${a}|${b}`;
      let tally = tallies.get(key);
      if (!tally) {
        tally = {
          filter: { day, name: event.name, module: moduleId, a, b },
          update: { $inc: { count: 0 }, $setOnInsert: { expireAt: retention(LONG_KEPT.has(event.name) ? RETENTION_DAYS.activation : RETENTION_DAYS.short) } },
        };
        if (WITH_VISITORS.has(event.name)) tally.update.$addToSet = { visitors: visitorKey };
        tallies.set(key, tally);
      }
      tally.update.$inc.count += 1;
      if ((AI_EVENTS as readonly string[]).includes(event.name)) {
        for (const [field, value] of Object.entries(aiSums(event))) tally.update.$inc[field] = Math.round(((tally.update.$inc[field] ?? 0) + value) * 10) / 10;
      }
    }
  }

  const setOnInsert: Record<string, unknown> = { sessionKey, visitorKey, day: dayOf(first, ctx.timeZone), expireAt: retention(RETENTION_DAYS.session) };
  const add = (field: string, value: string | undefined | null) => {
    if (value) setOnInsert[field] = value;
  };
  const first_view = entry as Entry | null;
  add("entryModule", first_view?.module);
  add("entryPage", first_view?.page);
  add("ref", first_view?.ref);
  add("utmSource", first_view?.utmSource);
  add("utmMedium", first_view?.utmMedium);
  add("utmCampaign", first_view?.utmCampaign);
  add("utmContent", first_view?.utmContent);
  add("country", ctx.country && /^[A-Za-z]{2}$/.test(ctx.country) ? ctx.country.toUpperCase() : undefined);
  add("device", plain(ctx.device));
  add("browser", plain(ctx.browser));
  add("os", plain(ctx.os));

  return {
    sessionKey,
    visitorKey,
    accepted: events.length,
    sessionUpdate: {
      $setOnInsert: setOnInsert,
      $min: { firstAt: new Date(first) },
      $max: { lastAt: new Date(last), signedIn: ctx.signedIn ? 1 : 0 },
      $inc: inc,
    },
    tallies: [...tallies.values()],
  };
}

function isDuplicateKey(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as { code?: number }).code === 11000;
}

/** Runs the writes. Two requests for the same new visit can race to create it; the loser simply updates what the winner made. */
export async function storeIngestPlan(plan: IngestPlan): Promise<void> {
  const { analyticsModels } = await import("./models");
  const { Session, Tally } = await analyticsModels();
  for (let attempt = 0; ; attempt++) {
    try {
      await Session.updateOne({ sessionKey: plan.sessionKey }, plan.sessionUpdate, { upsert: true });
      break;
    } catch (error) {
      if (attempt >= 1 || !isDuplicateKey(error)) throw error;
    }
  }
  if (plan.tallies.length > 0) {
    await Tally.bulkWrite(plan.tallies.map((t) => ({ updateOne: { filter: t.filter, update: t.update, upsert: true } })), { ordered: false }).catch((error) => {
      if (!isDuplicateKey(error)) throw error;
    });
  }
}
