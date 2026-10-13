import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

// The page itself is a client component, which cannot export metadata; this layout carries it.
export const metadata = pageMetadata({
  title: "Sign In",
  description:
    "Sign in to DLWAY Studio, the machine learning workspace that runs in your browser.",
  path: "/login",
  // A sign-in form has nothing for a search to find, and thin pages in the index count against the rest of the site.
  noindex: true,
});

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
