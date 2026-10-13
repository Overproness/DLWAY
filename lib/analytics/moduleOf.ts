import { parseStudioPath } from "@/lib/studio/views";
import { feedbackModuleForView, type FeedbackModuleId } from "@/lib/feedback";

/** Which part of DLWAY a URL is: a Studio module, or the website. Only the path is read, never the
 *  query string or anything after the module name. */
export function analyticsModuleFor(pathname: string | null | undefined): FeedbackModuleId {
  const studio = parseStudioPath(pathname);
  if (studio) return feedbackModuleForView(studio.view);
  return pathname?.startsWith("/studio") ? "projects" : "website";
}
