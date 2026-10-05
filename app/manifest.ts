import type { MetadataRoute } from "next";
import { SITE_DESCRIPTION, SITE_NAME_PLAIN, SITE_TAGLINE } from "@/lib/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${SITE_NAME_PLAIN}: ${SITE_TAGLINE}`,
    short_name: SITE_NAME_PLAIN,
    description: SITE_DESCRIPTION,
    start_url: "/studio",
    scope: "/",
    display: "standalone",
    background_color: "#09090b",
    theme_color: "#6C47FF",
    categories: ["developer", "productivity", "education"],
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
