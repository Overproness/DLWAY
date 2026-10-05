import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

// The page itself is a client component, which cannot export metadata; this layout carries it.
export const metadata = pageMetadata({
  title: "Reset Your Password",
  description:
    "Request a link to reset your DLWAY password.",
  path: "/forgot-password",
  noindex: true,
});

export default function ForgotPasswordLayout({ children }: { children: ReactNode }) {
  return children;
}
