import { NextRequest, NextResponse } from "next/server";
import { FEEDBACK_MODULES, feedbackSchema } from "@/lib/feedback";
import { sendFeedbackReport } from "@/lib/email";
import { logger } from "@/lib/logger";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { captureServerEvent } from "@/lib/posthog-events";

/** A bug report or suggestion, emailed to the support inbox. Open to anyone: no account needed. */
export async function POST(req: NextRequest) {
  try {
    if (!rateLimit(`feedback:ip:${clientIp(req)}`, 5, 10 * 60_000)) {
      return NextResponse.json({ error: "You've sent a few reports already. Please try again in a few minutes." }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    const parsed = feedbackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Please check the form and try again." }, { status: 400 });
    }
    const report = parsed.data;

    // A bot filled the hidden field. Say it worked and send nothing.
    if (report.website) return NextResponse.json({ ok: true });

    const moduleLabel = FEEDBACK_MODULES.find((m) => m.id === report.module)?.label ?? report.module;
    const delivered = await sendFeedbackReport({
      kind: report.kind,
      moduleLabel,
      summary: report.summary,
      details: report.details,
      name: report.name || undefined,
      email: report.email || undefined,
      diagnostics: report.diagnostics,
    });

    if (!delivered) {
      // Not delivering must not look like delivering. The page offers the email address instead.
      return NextResponse.json({ error: "Sending isn't set up on this server right now. Please email support@dlway.org instead." }, { status: 503 });
    }
    await captureServerEvent({
      event: "feedback_submitted",
      properties: { feedback_kind: report.kind, module: report.module },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, route: "/api/feedback" }, "Unexpected error");
    return NextResponse.json({ error: "Something went wrong on our side. Please email support@dlway.org instead." }, { status: 500 });
  }
}
