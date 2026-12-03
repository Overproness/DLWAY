import type { Metadata } from "next";
import { DropboxCallback } from "./DropboxCallback";

// Where Dropbox sends the browser back after a person agrees to sign in (lib/cloudDrive/dropbox/auth.ts). Never indexed. The page holds a one-time code in its address, takes it out of the
// address at once, and hands it to the window that asked. It is served without a Cross-Origin-Opener-Policy header (vercel.json), like the Microsoft one, so the sign-in window can
// always be closed from here and the hand-over does not depend on a link between the two windows.
export const metadata: Metadata = { title: "Signing in with Dropbox", robots: { index: false, follow: false } };

export default function Page() {
  return <DropboxCallback />;
}
