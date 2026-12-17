import { Github, type LucideIcon } from "lucide-react";
import { siInstagram, siX, siYoutube } from "simple-icons";
import { cn } from "@/lib/utils";
import { SOCIAL_PROFILES, SITE_NAME, type SocialProfile } from "@/lib/site";

/** A brand's own mark (simple-icons), drawn in the current text colour like the Lucide icons beside it. */
function brandIcon(path: string): LucideIcon {
  const Icon = ({ className }: { className?: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d={path} />
    </svg>
  );
  return Icon as unknown as LucideIcon;
}

// LinkedIn's mark; simple-icons no longer ships it.
const LINKEDIN_PATH =
  "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z";

const ICONS: Record<SocialProfile["label"], LucideIcon> = {
  GitHub: Github,
  LinkedIn: brandIcon(LINKEDIN_PATH),
  X: brandIcon(siX.path),
  Instagram: brandIcon(siInstagram.path),
  YouTube: brandIcon(siYoutube.path),
};

/** Links to DLWAY's own profiles (lib/site.ts). Renders nothing until there are some. */
export function SocialLinks({ className, linkClassName, iconClassName }: { className?: string; linkClassName?: string; iconClassName?: string }) {
  if (SOCIAL_PROFILES.length === 0) return null;
  return (
    <div className={cn("flex items-center gap-1", className)}>
      {SOCIAL_PROFILES.map((profile) => {
        const Icon = ICONS[profile.label];
        return (
          <a
            key={profile.label}
            href={profile.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${SITE_NAME} on ${profile.label}`}
            title={`${SITE_NAME} on ${profile.label}`}
            className={linkClassName}
          >
            <Icon className={cn("h-4 w-4", iconClassName)} aria-hidden="true" />
          </a>
        );
      })}
    </div>
  );
}
