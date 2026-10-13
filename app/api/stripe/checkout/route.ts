/**
 * POST /api/stripe/checkout
 *
 * Creates a Stripe Checkout Session for Pro or Max plan subscriptions.
 * Stripe supports Pakistan (launched March 2022) with PKR currency and
 * local payment methods including cards and bank transfers.
 *
 * Requires env vars:
 *   STRIPE_SECRET_KEY
 *   NEXT_PUBLIC_APP_URL (e.g. http://localhost:3000)
 *   STRIPE_PRO_PRICE_ID
 *   STRIPE_MAX_PRICE_ID
 */

import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";
import { captureServerEvent } from "@/lib/posthog-events";

// Stripe is loaded dynamically so builds don't fail when the key is missing
async function getStripe() {
  const { default: Stripe } = await import("stripe");
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  return new Stripe(key, { apiVersion: "2025-06-16.acacia" as any });
}

const PRICE_IDS: Record<string, string | undefined> = {
  pro: process.env.STRIPE_PRO_PRICE_ID,
  max: process.env.STRIPE_MAX_PRICE_ID,
};

export async function POST(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/stripe/checkout" }, "Checkout request received");

    // Authenticate
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const decoded = await verifyAccessToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Parse body
    const body = await req.json();
    const { planType } = body as { planType: string };

    if (!planType || !["pro", "max"].includes(planType)) {
      return NextResponse.json({ error: "Invalid plan type. Must be 'pro' or 'max'." }, { status: 400 });
    }

    // Get price ID
    const priceId = PRICE_IDS[planType];
    if (!priceId) {
      logger.error({ planType }, "Missing Stripe price ID");
      return NextResponse.json({ error: "Pricing configuration error." }, { status: 500 });
    }

    const stripe = await getStripe();
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      payment_method_types: ["card"],
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: decoded.sub,
      metadata: { userId: decoded.sub, planType },
      success_url: `${appUrl}/studio?checkout=success`,
      cancel_url: `${appUrl}/pricing?checkout=canceled`,
      // Enable Pakistan-compatible payment methods
      payment_method_options: {
        card: {
          request_three_d_secure: "automatic" as any,
        },
      },
    });

    logger.info(
      {
        userId: decoded.sub,
        planType,
        sessionId: session.id,
        durationMs: Date.now() - start,
      },
      "Checkout session created",
    );

    await captureServerEvent({
      distinctId: decoded.sub,
      event: "checkout_started",
      properties: { plan_type: planType },
    });

    return NextResponse.json({ url: session.url });
  } catch (err) {
    logger.error(
      { err, route: "/api/stripe/checkout" },
      "Checkout session creation failed",
    );
    return NextResponse.json(
      { error: "Failed to create checkout session." },
      { status: 500 },
    );
  }
}
