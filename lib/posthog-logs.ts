import { SeverityNumber } from "@opentelemetry/api-logs";
import { after } from "next/server";
import { posthogLoggerProvider } from "@/instrumentation";

type LogAttributes = Record<string, boolean | number | string>;

const logger = posthogLoggerProvider?.getLogger("posthog-exporter");

function ensureLogger() {
  if (!logger && process.env.NODE_ENV === "development") {
    const variable = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
      ? "NEXT_PUBLIC_POSTHOG_HOST"
      : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN";
    throw new Error(
      `${variable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${variable} is configured`,
    );
  }

  return logger;
}

function emit(body: string, severityNumber: SeverityNumber, attributes: LogAttributes) {
  const posthogLogger = ensureLogger();
  const provider = posthogLoggerProvider;
  if (!posthogLogger || !provider) return;

  posthogLogger.emit({ body, severityNumber, attributes });
  after(async () => {
    await provider.forceFlush();
  });
}

export const posthogLog = {
  info(body: string, attributes: LogAttributes) {
    emit(body, SeverityNumber.INFO, attributes);
  },
};
