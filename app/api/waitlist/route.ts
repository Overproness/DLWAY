import { NextRequest, NextResponse } from "next/server";
import { sendWaitlistNotification } from "@/lib/email";
import { logger } from "@/lib/logger";
import { rateLimit, clientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const { email, plan } = await req.json().catch(() => ({}));

    if (!email || typeof email !== "string") {
      return NextResponse.json({ error: "Email is required." }, { status: 400 });
    }

    if (!rateLimit(`waitlist:ip:${clientIp(req)}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many requests. Please try again shortly." }, { status: 429 });
    }

    await sendWaitlistNotification(email.slice(0, 200), String(plan || "unspecified").slice(0, 50));

    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, route: "/api/waitlist" }, "Unexpected error");
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
