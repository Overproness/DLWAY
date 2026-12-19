import { pageMetadata } from "@/lib/seo";
import { TryRedirect } from "./TryRedirect";

// The link to share (a post, a talk): opens the Studio without an account, on what runs in the browser (lib/guest.ts).
export const metadata = pageMetadata({
  title: "Try DLWAY in your browser",
  description:
    "Open DLWAY Studio without signing up: load a dataset, clean it with PrepFlow, train a model and chart it, all in your browser.",
  path: "/try",
});

export default function TryPage() {
  return <TryRedirect />;
}
