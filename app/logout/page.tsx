"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAccountStore } from "@/lib/account-store";

export default function LogoutPage() {
  const router = useRouter();
  const signOut = useAccountStore((s) => s.signOut);

  useEffect(() => {
    signOut().then(() => router.replace("/login"));
  }, [signOut, router]);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
      <div className="h-10 w-10 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
      <p className="text-muted-foreground text-sm">Signing you out…</p>
    </div>
  );
}