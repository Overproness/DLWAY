import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { later } from "@/lib/analytics/later";
import { asksNotToBeCounted, recordAccountActive } from "@/lib/analytics/accounts";
import { verifyRefreshToken, isRefreshTokenValid, findUserById } from "@/app/api/auth/_lib";
import { StudioAuthGate } from "@/components/auth/StudioAuthGate";
import type { Metadata } from "next";
import { Studio } from "@/components/studio/StudioShell";
import { STUDIO_ROOT, parseStudioPath, studioTitle } from "@/lib/studio/views";
import { GUEST_COOKIE } from "@/lib/guest";

// One route for every Studio view (/studio, /studio/datahub, /studio/explorer/search, …). The
// shell reads the view from the address and moves between views with the History API, so its
// mounted panels survive a switch; lib/studio/views.ts holds the mapping.
//
// Studio sits behind sign-in (proxy.ts), so there is nothing here for a search engine to index.
export async function generateMetadata({ params }: { params: Promise<{ view?: string[] }> }): Promise<Metadata> {
  const { view = [] } = await params;
  const at = parseStudioPath(`${STUDIO_ROOT}/${view.join("/")}`);
  return {
    // The bare /studio opens the Explorer.
    title: studioTitle(at?.view ?? "code"),
    robots: { index: false, follow: false },
  };
}

export default async function StudioPage() {
  const jar = await cookies();
  const token = jar.get("dlway_refresh")?.value;
  const session = token ? await verifyRefreshToken(token) : null;
  if (!session || !token || !(await isRefreshTokenValid(token))) {
    // Trying the Studio without an account (/try, lib/guest.ts): the page opens on what runs in the browser; nothing is looked up or
    // counted for a guest, and the server's routes still refuse one.
    if (jar.get(GUEST_COOKIE)?.value === "1") return <StudioAuthGate><Studio /></StudioAuthGate>;
    redirect("/login");
  }
  const user = await findUserById(session.sub);
  if (!user) redirect("/login");
  // Opening the Studio counts the account as active today (kept apart from usage events: see lib/analytics/accounts.ts).
  const optedOut = asksNotToBeCounted(await headers());
  later(() => recordAccountActive({ userId: user.id, email: user.email, optedOut }));
  return <StudioAuthGate><Studio /></StudioAuthGate>;
}
