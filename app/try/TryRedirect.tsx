"use client";

import { useEffect } from "react";
import { startGuest } from "@/lib/guest";
import { StudioLoading } from "@/components/studio/StudioLoading";

/** Marks this browser as a guest and opens the Studio. A visitor with an account is simply signed in there (the account wins). The
 *  campaign tags of the link go along, and with none the referring site stands in as the source, so a visit from a post is counted
 *  as one. */
export function TryRedirect() {
  useEffect(() => {
    startGuest();
    const here = new URL(window.location.href);
    const next = new URL("/studio/projects", window.location.origin);
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content"]) {
      const value = here.searchParams.get(key);
      if (value) next.searchParams.set(key, value);
    }
    if (!next.searchParams.has("utm_source")) {
      try {
        const ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : "";
        if (ref && ref !== window.location.hostname) next.searchParams.set("utm_source", ref);
      } catch {
        /* no referrer to name */
      }
    }
    window.location.replace(next.pathname + next.search);
  }, []);
  return <StudioLoading title="Opening DLWAY" description="No account needed: everything you do stays in this browser." />;
}
