import { parseStudioPath } from "@/lib/studio/views";
import { feedbackModuleForView, type FeedbackModuleId } from "@/lib/feedback";

/** The website pages the admin panel tells apart. Anything else is "other"; a page's own address is never kept. */
export const WEBSITE_PAGES = ["home", "pricing", "docs", "tutorials", "blog", "about", "contact", "feedback", "login", "signup", "reset-password", "forgot-password", "privacy", "other"] as const;

/** Which website page a URL is, from its first path segment only; undefined for the Studio. */
export function analyticsPageFor(pathname: string | null | undefined): string | undefined {
  if (!pathname || pathname.startsWith("/studio")) return undefined;
  const first = pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
  if (first === "") return "home";
  return (WEBSITE_PAGES as readonly string[]).includes(first) ? first : "other";
}

/** Which part of DLWAY a URL is: a Studio module, or the website. Only the path is read, never the
 *  query string or anything after the module name. */
export function analyticsModuleFor(pathname: string | null | undefined): FeedbackModuleId {
  const studio = parseStudioPath(pathname);
  if (studio) return feedbackModuleForView(studio.view);
  return pathname?.startsWith("/studio") ? "projects" : "website";
}
