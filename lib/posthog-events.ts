import { PostHog } from "posthog-node";

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

const posthog = token && host
  ? new PostHog(token, {
      host,
      enableExceptionAutocapture: true,
      flushAt: 1,
      flushInterval: 0,
    })
  : null;

type EventProperties = Record<string, string | number | boolean | undefined>;

function getClient(): PostHog | null {
  if (!posthog && process.env.NODE_ENV === "development") {
    const variable = token ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN";
    throw new Error(
      `${variable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${variable} is configured`,
    );
  }
  return posthog;
}

export async function captureServerEvent({
  distinctId,
  event,
  properties,
}: {
  distinctId?: string;
  event: string;
  properties?: EventProperties;
}): Promise<void> {
  const client = getClient();
  if (!client) return;

  client.capture({ distinctId, event, properties });
  await client.flush();
}
