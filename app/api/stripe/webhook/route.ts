/**
 * POST /api/stripe/webhook
 *
 * Handles Stripe webhook events for subscription lifecycle management.
 * Events handled:
 *   - checkout.session.completed  → upgrade user plan
 *   - customer.subscription.updated → sync plan changes
 *   - customer.subscription.deleted → downgrade to free
 *
 * Requires env vars:
 *   STRIPE_SECRET_KEY
 *   STRIPE_WEBHOOK_SECRET
 */

import { NextRequest, NextResponse } from "next/server";
import { updateUserPlan, getUserByStripeCustomerId } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";
import connectDB from "@/lib/db";
import { ProcessedWebhookEvent } from "@/lib/models";
import { captureServerEvent } from "@/lib/posthog-events";

async function getStripe() {
  const { default: Stripe } = await import("stripe");
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  return new Stripe(key, { apiVersion: "2025-06-16.acacia" as any });
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  const signature = req.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    logger.error("STRIPE_WEBHOOK_SECRET is not set");
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
  }

  try {
    const stripe = await getStripe();
    const rawBody = await req.text();

    // Verify signature
    let event: any;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    } catch {
      logger.warn("Invalid Stripe webhook signature");
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    logger.info({ eventType: event.type }, "Stripe webhook received");

    // Idempotency: Stripe retries delivery on anything but a 2xx response,
    // and the same event can legitimately arrive more than once even
    // without a retry. The unique index on eventId makes this insert fail
    // for a duplicate — that's the actual "only one delivery wins" guarantee
    // under concurrent/racing deliveries, not just this in-process check.
    try {
      await connectDB();
      await ProcessedWebhookEvent.create({ eventId: event.id });
    } catch (err: unknown) {
      const isDuplicateKey = typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === 11000;
      if (isDuplicateKey) {
        logger.info({ eventId: event.id, eventType: event.type }, "Duplicate Stripe webhook delivery, already processed");
        return NextResponse.json({ received: true, duplicate: true });
      }
      throw err;
    }

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const userId = session.metadata?.userId || session.client_reference_id;
        const planType = session.metadata?.planType || "pro";
        const customerId = session.customer as string;
        const subscriptionId = session.subscription as string;

        if (!userId) {
          logger.warn({ sessionId: session.id }, "No userId in checkout session");
          break;
        }

        await updateUserPlan(userId, planType, {
          stripeCustomerId: customerId,
          subscriptionId,
          subscriptionStatus: "active",
        });

        logger.info(
          { userId, planType, customerId, subscriptionId },
          "Plan upgraded via checkout",
        );
        await captureServerEvent({
          distinctId: userId,
          event: "subscription_activated",
          properties: { plan_type: planType },
        });
        break;
      }

      case "customer.subscription.updated": {
        const subscription = event.data.object;
        const customerId = subscription.customer as string;

        const user = await getUserByStripeCustomerId(customerId);
        if (!user) {
          logger.warn({ customerId }, "No user found for Stripe customer");
          break;
        }

        const status = subscription.status as "active" | "canceled" | "past_due" | "incomplete";
        // Map Stripe price to plan type. An unrecognized priceId used to
        // silently fall back to "pro" — e.g. a past_due subscription on an
        // unmapped price would get upgraded rather than left alone. Safer to
        // leave the plan as-is and flag it for a human than guess.
        const priceId = subscription.items?.data?.[0]?.price?.id;
        let planType: "free" | "pro" | "max" | null = null;
        if (priceId === process.env.STRIPE_PRO_PRICE_ID) planType = "pro";
        else if (priceId === process.env.STRIPE_MAX_PRICE_ID) planType = "max";

        if (!planType) {
          logger.error(
            { customerId, priceId, userId: user.userId },
            "Stripe subscription.updated with an unrecognized price ID, leaving plan unchanged, only syncing status",
          );
        }

        await updateUserPlan(user.userId as string, planType ?? (user.plan as "free" | "pro" | "max"), {
          subscriptionStatus: status,
        });

        logger.info(
          { userId: user.userId, planType, status },
          "Subscription updated",
        );
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object;
        const customerId = subscription.customer as string;

        const user = await getUserByStripeCustomerId(customerId);
        if (!user) {
          logger.warn({ customerId }, "No user found for Stripe customer");
          break;
        }

        await updateUserPlan(user.userId as string, "free", {
          subscriptionStatus: null,
        });

        logger.info(
          { userId: user.userId },
          "Subscription canceled, downgraded to free",
        );
        break;
      }

      default:
        logger.info({ eventType: event.type }, "Unhandled Stripe webhook event");
    }

    logger.info(
      { eventType: event.type, durationMs: Date.now() - start },
      "Webhook processed",
    );

    return NextResponse.json({ received: true });
  } catch (err) {
    logger.error({ err, route: "/api/stripe/webhook" }, "Webhook processing failed");
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
