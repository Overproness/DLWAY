import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { adminFromRefreshCookie } from "@/lib/admin/access";
import { logger } from "@/lib/logger";

// The admin panel is for the team only: it is never indexed, never cached, and says the page does not exist to anyone who is not on the
// list, so its existence is not revealed.
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false, nocache: true } };
export const dynamic = "force-dynamic";

// The chart palette (categorical slots 1–4 in fixed order, and the greys the plots use), light and dark.
const PALETTE = `
.viz-root{--surface:#fcfcfb;--axis:#6b6a66;--grid:rgba(11,11,11,.08);--series-1:#2a78d6;--series-2:#eb6834;--series-3:#1baf7a;--series-4:#eda100}
.dark .viz-root{--surface:#1a1a19;--axis:#a8a79f;--grid:rgba(240,239,236,.1);--series-1:#3987e5;--series-2:#d95926;--series-3:#199e70;--series-4:#c98500}
`;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const decision = await adminFromRefreshCookie((await cookies()).get("dlway_refresh")?.value);
  if (!decision.ok && decision.reason === "not-admin") notFound();
  if (!decision.ok) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-3 px-4">
        <h1 className="text-lg font-semibold">Turn on two-factor sign-in first</h1>
        <p className="text-sm text-muted-foreground">The admin panel is only open to accounts that sign in with two-factor authentication. Switch it on in Studio → Settings → Account, then come back.</p>
      </main>
    );
  }
  logger.info({ route: "/admin", admin: decision.id }, "admin panel opened");
  return (
    <main className="viz-root min-h-screen bg-background text-foreground">
      <style>{PALETTE}</style>
      {children}
    </main>
  );
}
