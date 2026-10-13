import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

// The page itself is a client component, which cannot export metadata; this layout carries it.
export const metadata = pageMetadata({
  title: "Create Your Account",
  description:
    "Create a DLWAY account and start building machine learning projects in your browser. Nothing to install.",
  path: "/signup",
  // A sign-up form has nothing for a search to find, and thin pages in the index count against the rest of the site.
  noindex: true,
});

export default function SignupLayout({ children }: { children: ReactNode }) {
  return children;
}
