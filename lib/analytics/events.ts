// The only things DLWAY records about use of the site, and exactly which details each one may
// carry. A browser can ask for any event, but the server keeps only the ones listed here, drops any
// property that is not listed for that event, and scrubs every text again. Nothing here ever holds
// a dataset, a file name, code, a prompt, a key or an address.

import { z } from "zod";
import { FEEDBACK_MODULES } from "@/lib/feedback";
import { scrubText } from "./sanitize";

type PropKind = "module" | "label" | "message" | "seconds" | "kind" | "flag";

/** Event name -> the details it may carry. */
export const EVENT_PROPS = {
  /** A page or Studio module was opened. */
  module_view: { module: "module", from: "module" },
  /** How long a module was actually in use before the person left it. */
  module_time: { module: "module", seconds: "seconds" },
  /** A click on a button, link, tab or menu item: what kind of thing, and its short label. */
  ui_click: { module: "module", role: "kind", label: "label" },
  /** Several fast clicks in the same spot: a sign that something did not respond. */
  rage_click: { module: "module", role: "kind", label: "label" },
  /** An error nobody handled. */
  client_error: { module: "module", kind: "kind", message: "message" },
  /** An error message shown to the person. */
  user_error: { module: "module", message: "message" },
  /** A bug report or suggestion was sent. */
  feedback_sent: { module: "module", kind: "kind" },
} as const satisfies Record<string, Record<string, PropKind>>;

export type AnalyticsEventName = keyof typeof EVENT_PROPS;

const MODULE_IDS: readonly string[] = FEEDBACK_MODULES.map((m) => m.id);

function normalizeProp(kind: PropKind, value: unknown): string | number | boolean | undefined {
  // A detail that was not given stays out, rather than turning into "other".
  if (value === undefined || value === null) return undefined;
  switch (kind) {
    case "module":
      return typeof value === "string" && MODULE_IDS.includes(value) ? value : "other";
    case "kind":
      return typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24) || undefined : undefined;
    case "label":
      return scrubText(value, 48) || undefined;
    case "message":
      return scrubText(value, 160) || undefined;
    case "seconds": {
      const n = Number(value);
      return Number.isFinite(n) ? Math.round(Math.min(Math.max(n, 0), 86_400) * 10) / 10 : undefined;
    }
    case "flag":
      return typeof value === "boolean" ? value : undefined;
  }
}

export interface NormalizedEvent {
  name: AnalyticsEventName;
  properties: Record<string, string | number | boolean>;
  /** When it happened, in milliseconds since 1970, if the browser said. */
  at?: number;
}

/** The event with only its allowed details, scrubbed; null when the name is not one we record. */
export function normalizeEvent(raw: { name: string; props?: Record<string, unknown>; at?: number }): NormalizedEvent | null {
  if (!Object.hasOwn(EVENT_PROPS, raw.name)) return null;
  const allowed = EVENT_PROPS[raw.name as AnalyticsEventName] as Record<string, PropKind>;
  const properties: Record<string, string | number | boolean> = {};
  for (const [prop, kind] of Object.entries(allowed)) {
    const value = normalizeProp(kind, raw.props?.[prop]);
    if (value !== undefined) properties[prop] = value;
  }
  return { name: raw.name as AnalyticsEventName, properties, at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : undefined };
}

const ID = /^[A-Za-z0-9-]{8,64}$/;

/** What the browser posts: a random id for this browser, one for this visit, and a few events. */
export const batchSchema = z.object({
  anonId: z.string().regex(ID),
  sessionId: z.string().regex(ID),
  events: z
    .array(
      z.object({
        name: z.string().max(40),
        props: z.record(z.string().max(40), z.unknown()).optional(),
        at: z.number().optional(),
      }),
    )
    .min(1)
    .max(25),
});
export type AnalyticsBatch = z.infer<typeof batchSchema>;
