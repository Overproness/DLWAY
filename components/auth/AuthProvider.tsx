/**
 * components/auth/AuthProvider.tsx
 *
 * Drop this inside your root layout (app/layout.tsx) to silently
 * rehydrate the session from the refresh-token cookie on every page load.
 *
 * Usage in app/layout.tsx:
 *   import { AuthProvider } from "@/components/auth/AuthProvider";
 *   ...
 *   <AuthProvider>{children}</AuthProvider>
 */

"use client";

import { useEffect, useRef } from "react";
import posthog from "posthog-js";
import { useAccountStore } from "@/lib/account-store";

interface AuthProviderProps {
  children: React.ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const rehydrate = useAccountStore((s) => s.rehydrate);
  const user = useAccountStore((s) => s.user);
  const identifiedUserId = useRef<string | null>(null);

  useEffect(() => {
    // rehydrate() now calls fetchProfile() internally after a successful
    // token refresh, so no extra .then() chaining is needed here.
    rehydrate();
  }, []);

  useEffect(() => {
    if (!user) {
      if (identifiedUserId.current) {
        posthog.reset();
        identifiedUserId.current = null;
      }
      return;
    }

    if (identifiedUserId.current === user.id) return;

    // An account may change without an intervening sign-out, so ensure its
    // anonymous activity is not merged into the prior user's person.
    if (identifiedUserId.current) posthog.reset();

    posthog.identify(user.id, {
      email: user.email,
      name: user.name,
    });
    identifiedUserId.current = user.id;
  }, [user]);

  return <>{children}</>;
}