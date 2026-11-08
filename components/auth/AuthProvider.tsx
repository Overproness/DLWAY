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

import { useEffect } from "react";
import { useAccountStore } from "@/lib/account-store";

interface AuthProviderProps {
  children: React.ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const rehydrate = useAccountStore((s) => s.rehydrate);

  useEffect(() => {
    void rehydrate();
    const retry = () => { void rehydrate(); };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [rehydrate]);

  return <>{children}</>;
}