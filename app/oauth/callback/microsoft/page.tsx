import type { Metadata } from "next";
import { MicrosoftCallback } from "./MicrosoftCallback";

// Where Microsoft sends the browser back after a person agrees to sign in for OneDrive (lib/cloudDrive/microsoft/msal.ts). Never indexed. The page does one thing, hand the answer to
// the window that asked; it must not be served with a Cross-Origin-Opener-Policy header, which would cut the channel back to that window (none of the site's pages are).
export const metadata: Metadata = { title: "Signing in with Microsoft", robots: { index: false, follow: false } };

export default function Page() {
  return <MicrosoftCallback />;
}
