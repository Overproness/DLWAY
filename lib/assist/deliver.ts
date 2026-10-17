// lib/assist/deliver.ts
// A digest sent to the people who asked for it: as a message to a webhook (Slack, Teams or plain JSON), the way a run's alert is. Nothing but the digest's own text leaves the app — metric
// names and their values — never rows.
import { sendWebhook, type WebhookResult } from "@/lib/jobs/notify";
import { webhookBody, type WebhookFormat, type WebhookMessage } from "@/lib/jobs/webhookFormat";
import type { Digest } from "./insights";

export function digestMessage(digest: Digest): WebhookMessage {
  return {
    title: digest.subject,
    text: digest.items.slice(0, 3).map((i) => i.line).join(" "),
    problem: digest.needsAttention,
    facts: digest.items.slice(0, 6).map((i): [string, string] => [i.name, `${i.current}${i.change === null ? "" : ` (${i.change >= 0 ? "+" : ""}${Math.round(i.change * 1000) / 10}%)`}`]),
  };
}

export function digestPayload(digest: Digest): object {
  return { source: "dlway", event: "digest", subject: digest.subject, needsAttention: digest.needsAttention, items: digest.items.map(({ name, current, previous, change, direction, unusual }) => ({ name, current, previous, change, direction, unusual })) };
}

/** Posts the digest to a webhook. */
export function sendDigest(url: string, digest: Digest, format: WebhookFormat | undefined, fetchImpl?: typeof fetch): Promise<WebhookResult> {
  return sendWebhook(url.trim(), webhookBody(digestMessage(digest), digestPayload(digest), format), fetchImpl);
}
