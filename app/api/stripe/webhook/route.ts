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
        // Map Stripe price to plan type — fallback to "pro"
        const priceId = subscription.items?.data?.[0]?.price?.id;
        let planType: "free" | "pro" | "max" = "pro";
        if (priceId === process.env.STRIPE_PRO_PRICE_ID) planType = "pro";
        else if (priceId === process.env.STRIPE_MAX_PRICE_ID) planType = "max";

        await updateUserPlan(user.userId as string, planType, {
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
          "Subscription canceled — downgraded to free",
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
