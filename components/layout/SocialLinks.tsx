import { Github, Linkedin, Twitter, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { SOCIAL_PROFILES, SITE_NAME, type SocialProfile } from "@/lib/site";

const ICONS: Record<SocialProfile["label"], LucideIcon> = { GitHub: Github, LinkedIn: Linkedin, X: Twitter };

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
            className={linkClassName}
          >
            <Icon className={cn("h-4 w-4", iconClassName)} aria-hidden="true" />
          </a>
        );
      })}
    </div>
  );
}
