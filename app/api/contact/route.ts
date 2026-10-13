import { NextRequest, NextResponse } from "next/server";
import { sendContactMessage } from "@/lib/email";
import { logger } from "@/lib/logger";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { captureServerEvent } from "@/lib/posthog-events";

export async function POST(req: NextRequest) {
  try {
    const { name, email, subject, message } = await req.json().catch(() => ({}));

    if (!name || !email || !message) {
      return NextResponse.json({ error: "Name, email, and message are required." }, { status: 400 });
    }

    if (!rateLimit(`contact:ip:${clientIp(req)}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many messages sent. Please try again shortly." }, { status: 429 });
    }

    await sendContactMessage({
      name: String(name).slice(0, 200),
      email: String(email).slice(0, 200),
      subject: String(subject || "General").slice(0, 100),
      message: String(message).slice(0, 5000),
    });
    await captureServerEvent({ event: "contact_message_submitted" });

    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, route: "/api/contact" }, "Unexpected error");
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
