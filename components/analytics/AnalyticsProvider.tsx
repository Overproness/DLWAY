"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAccountStore } from "@/lib/account-store";
import { checkAnalytics, enterAnalyticsModule, startAnalytics } from "@/lib/analytics/browser";

/** Starts usage analytics for the whole site. Draws nothing. See lib/analytics/events.ts for what is recorded. */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const email = useAccountStore((s) => s.user?.email ?? null);

  useEffect(() => startAnalytics(), []);
  // Signing in or out can change the answer: the account may be one that is left out.
  useEffect(() => {
    void checkAnalytics();
  }, [email]);
  useEffect(() => {
    enterAnalyticsModule(pathname);
  }, [pathname]);

  return null;
}
