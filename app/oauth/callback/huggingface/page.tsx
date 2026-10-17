import type { Metadata } from "next";
import { HuggingFaceCallback } from "./HuggingFaceCallback";

// Where Hugging Face sends the browser back after a person agrees to sign in. Never indexed; it holds nothing but a one-time code, which the page
// takes out of its own address the moment it loads.
export const metadata: Metadata = { title: "Signing in with Hugging Face", robots: { index: false, follow: false } };

export default function Page() {
  return <HuggingFaceCallback />;
}
