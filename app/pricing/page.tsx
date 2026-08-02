"use client";

import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { motion } from "framer-motion";
import { Check, X, ArrowRight, Sparkles, Zap, Crown, Loader2, BellRing } from "lucide-react";
import { PLANS, type PlanType } from "@/lib/plans";
import { useAccountStore } from "@/lib/account-store";
import { toast } from "sonner";

/* ─── Plan definitions for the pricing page ──────────────────────────────── */

interface PricingPlan {
  type: PlanType;
  name: string;
  tagline: string;
  price: string; // display string
  priceMonthly: string; // e.g. "Free" / "PKR 2,500"
  icon: typeof Sparkles;
  features: { text: string; included: boolean }[];
  highlighted?: boolean;
}

const pricingPlans: PricingPlan[] = [
  {
    type: "free",
    name: "Free",
    tagline: "For tinkering & exploration",
    price: "Free",
    priceMonthly: "PKR 0",
    icon: Sparkles,
    highlighted: false,
    features: [
      { text: `${PLANS.free.apiCallsLimit.toLocaleString()} API calls / month`, included: true },
      { text: `${PLANS.free.storageGb} GB storage`, included: true },
      { text: `${PLANS.free.modelsLimit} model deployments`, included: true },
      { text: "Community support", included: true },
      { text: "GPU training", included: false },
      { text: "Priority support", included: false },
      { text: "Custom domains", included: false },
      { text: "Team collaboration", included: false },
    ],
  },
  {
    type: "pro",
    name: "Pro",
    tagline: "For serious ML practitioners",
    price: "PKR 2,500",
    priceMonthly: "PKR 2,500 / month",
    icon: Zap,
    highlighted: true,
    features: [
      { text: `${PLANS.pro.apiCallsLimit.toLocaleString()} API calls / month`, included: true },
      { text: `${PLANS.pro.storageGb} GB storage`, included: true },
      { text: `${PLANS.pro.modelsLimit} model deployments`, included: true },
      { text: "GPU training (T4)", included: true },
      { text: "Priority email support", included: true },
      { text: "Custom domains", included: true },
      { text: "Team collaboration", included: false },
      { text: "Dedicated support", included: false },
    ],
  },
  {
    type: "max",
    name: "Max",
    tagline: "For teams & power users",
    price: "PKR 7,500",
    priceMonthly: "PKR 7,500 / month",
    icon: Crown,
    highlighted: false,
    features: [
      { text: `${PLANS.max.apiCallsLimit.toLocaleString()} API calls / month`, included: true },
      { text: `${PLANS.max.storageGb} GB storage`, included: true },
      { text: `${PLANS.max.modelsLimit} model deployments`, included: true },
      { text: "GPU training (A100)", included: true },
      { text: "Dedicated support engineer", included: true },
      { text: "Custom domains", included: true },
      { text: "Team collaboration", included: true },
      { text: "SLA guarantee", included: true },
    ],
  },
];

export default function PricingPage() {
  const user = useAccountStore((s) => s.user);
  const currentPlan = (useAccountStore((s) => s.profile?.plan) ?? "free") as PlanType;
  const [waitlistEmail, setWaitlistEmail] = useState(user?.email ?? "");
  const [joiningPlan, setJoiningPlan] = useState<PlanType | null>(null);
  const [joinedPlans, setJoinedPlans] = useState<PlanType[]>([]);

  const handleJoinWaitlist = async (planType: PlanType) => {
    if (!waitlistEmail) {
      toast.error("Enter your email to get notified.");
      return;
    }
    setJoiningPlan(planType);
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: waitlistEmail, plan: planType }),
      });
      if (!res.ok) throw new Error("Failed to join waitlist.");
      setJoinedPlans((prev) => [...prev, planType]);
      toast.success(`You're on the ${planType === "pro" ? "Pro" : "Max"} waitlist, we'll email you at launch.`);
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setJoiningPlan(null);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      <main className="pt-16">
        {/* Hero */}
        <section className="container mx-auto px-6 py-20 text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <Badge className="mb-4 bg-primary/10 text-primary border-primary/20 text-xs px-3 py-1">
              Pricing
            </Badge>
            <h1 className="text-4xl md:text-5xl lg:text-6xl font-display font-bold tracking-tight">
              Simple, transparent pricing
            </h1>
            <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
              Start free, scale as you grow. No hidden fees, no surprise bills.
              All prices in Pakistani Rupees (PKR) with local payment support.
            </p>
          </motion.div>
        </section>

        {/* Plan Cards */}
        <section className="container mx-auto px-6 pb-24">
          <div className="grid md:grid-cols-3 gap-8 max-w-5xl mx-auto">
            {pricingPlans.map((plan, i) => {
              const isCurrentPlan = plan.type === currentPlan && !!user;

              return (
                <motion.div
                  key={plan.type}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: i * 0.1 }}
                  className={`relative rounded-2xl border-2 p-8 flex flex-col ${
                    plan.highlighted
                      ? "border-primary shadow-lg shadow-primary/10 bg-primary/5"
                      : "border-border bg-card"
                  }`}
                >
                  {plan.highlighted && (
                    <Badge className="absolute -top-3 left-1/2 -translate-x-1/2 bg-primary text-primary-foreground text-[11px] px-3 py-1">
                      Most Popular
                    </Badge>
                  )}

                  {/* Plan Header */}
                  <div className="flex items-center gap-3 mb-4">
                    <div className={`h-10 w-10 rounded-xl flex items-center justify-center ${
                      plan.highlighted ? "bg-primary/20" : "bg-muted"
                    }`}>
                      <plan.icon className={`h-5 w-5 ${
                        plan.highlighted ? "text-primary" : "text-muted-foreground"
                      }`} />
                    </div>
                    <div>
                      <h3 className="text-lg font-semibold">{plan.name}</h3>
                      <p className="text-xs text-muted-foreground">{plan.tagline}</p>
                    </div>
                  </div>

                  {/* Price */}
                  <div className="mb-6">
                    <span className="text-4xl font-bold font-display">{plan.price}</span>
                    {plan.type !== "free" && (
                      <span className="text-sm text-muted-foreground ml-1">/mo</span>
                    )}
                    <p className="text-xs text-muted-foreground mt-1">{plan.priceMonthly}</p>
                  </div>

                  {/* Features */}
                  <ul className="space-y-3 flex-1 mb-8">
                    {plan.features.map((feature, j) => (
                      <li key={j} className="flex items-start gap-2.5 text-sm">
                        {feature.included ? (
                          <Check className="h-4 w-4 text-green-500 shrink-0 mt-0.5" />
                        ) : (
                          <X className="h-4 w-4 text-muted-foreground/40 shrink-0 mt-0.5" />
                        )}
                        <span className={
                          feature.included ? "text-foreground" : "text-muted-foreground/50"
                        }>
                          {feature.text}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {/* CTA */}
                  {isCurrentPlan ? (
                    <Button variant="outline" className="w-full" disabled>
                      <Check className="h-4 w-4 mr-1.5" /> Current Plan
                    </Button>
                  ) : plan.type === "free" ? (
                    <a href="/studio" className="w-full">
                      <Button variant={plan.highlighted ? "default" : "outline"} className="w-full gap-1.5">
                        Get Started <ArrowRight className="h-4 w-4" />
                      </Button>
                    </a>
                  ) : joinedPlans.includes(plan.type) ? (
                    <Button variant="outline" className="w-full gap-1.5" disabled>
                      <BellRing className="h-4 w-4" /> You&apos;re on the list
                    </Button>
                  ) : (
                    <div className="space-y-2">
                      <Input
                        type="email"
                        placeholder="you@example.com"
                        value={waitlistEmail}
                        onChange={(e) => setWaitlistEmail(e.target.value)}
                        className="h-9 text-sm"
                      />
                      <Button
                        variant={plan.highlighted ? "default" : "outline"}
                        className="w-full gap-1.5"
                        disabled={joiningPlan === plan.type}
                        onClick={() => handleJoinWaitlist(plan.type)}
                      >
                        {joiningPlan === plan.type ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>Notify me at launch <BellRing className="h-3.5 w-3.5" /></>
                        )}
                      </Button>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>
        </section>

        {/* Feature Comparison Table */}
        <section className="container mx-auto px-6 pb-24 max-w-5xl">
          <div className="text-center mb-12">
            <h2 className="text-2xl font-display font-bold">Compare plans</h2>
            <p className="text-sm text-muted-foreground mt-2">
              Detailed breakdown of what&apos;s included in each tier.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-4 px-4 font-medium">Feature</th>
                  <th className="py-4 px-4 text-center font-medium">Free</th>
                  <th className="py-4 px-4 text-center font-medium text-primary">Pro</th>
                  <th className="py-4 px-4 text-center font-medium">Max</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: "API calls / month", free: "1,000", pro: "10,000", max: "100,000" },
                  { label: "Storage", free: "1 GB", pro: "10 GB", max: "100 GB" },
                  { label: "Model deployments", free: "3", pro: "50", max: "500" },
                  { label: "Unlimited model training", free: true, pro: true, max: true },
                  { label: "GPU training", free: false, pro: "T4", max: "A100" },
                  { label: "Support", free: "Community", pro: "Priority email", max: "Dedicated engineer" },
                  { label: "Custom domains", free: false, pro: true, max: true },
                  { label: "Team collaboration", free: false, pro: false, max: true },
                  { label: "SLA", free: false, pro: false, max: "99.9%" },
                ].map((row, i) => (
                  <tr key={i} className="border-b border-border/50 hover:bg-muted/50 transition-colors">
                    <td className="py-3 px-4 font-medium">{row.label}</td>
                    {[row.free, row.pro, row.max].map((cell, j) => (
                      <td key={j} className={`py-3 px-4 text-center ${j === 0 ? "text-muted-foreground" : ""}`}>
                        {cell === false ? (
                          <X className="h-4 w-4 text-muted-foreground/40 mx-auto" />
                        ) : cell === true ? (
                          <Check className="h-4 w-4 text-green-500 mx-auto" />
                        ) : (
                          cell
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* FAQ / Payment Info */}
        <section className="container mx-auto px-6 pb-24 max-w-3xl text-center">
          <div className="rounded-2xl border border-border bg-card p-8">
            <h3 className="text-lg font-semibold mb-3">Payment Methods (Pakistan)</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">
              We use Stripe for secure payment processing. Stripe supports Pakistani debit and
              credit cards (Visa, Mastercard) issued by major banks including HBL, UBL, MCB,
              Standard Chartered, and Meezan Bank. All transactions are processed in PKR with
              no foreign exchange fees.
            </p>
            <p className="text-xs text-muted-foreground mt-4">
              Powered by <span className="font-medium">Stripe</span> · Secure · PCI Compliant
            </p>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
