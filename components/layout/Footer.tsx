import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import type { LucideIcon } from "lucide-react";
// import { Github, Twitter, Linkedin } from "lucide-react"; // for the profile links below, once they exist
import { timeAgo } from "@/lib/timeAgo";
import version from "@/public/version.json";

const footerLinks = {
  Product: [
    { label: "Studio", href: "/studio" },
    { label: "Features", href: "/#modules" },
    // { label: "Pricing", href: "/pricing" }, // Pricing is switched off for now.
    { label: "FAQ", href: "/#faq" },
  ],
  Resources: [
    { label: "Documentation", href: "/docs" },
    { label: "Quick start", href: "/docs/quick-start" },
    { label: "Tutorials", href: "/tutorials" },
    { label: "Blog", href: "/blog" },
  ],
  Company: [
    { label: "About", href: "/about" },
    { label: "Contact", href: "/contact" },
    { label: "Report a bug or idea", href: "/feedback" },
    { label: "Privacy", href: "/privacy" },
  ],
};

const socialLinks: { label: string; href: string; icon: LucideIcon }[] = [
  // These pointed at the front pages of the three sites, not at DLWAY's own profiles. Add the real
  // profile addresses back here (and in lib/seo.ts as sameAs) once they exist.
  // { label: "GitHub", href: "https://github.com", icon: Github },
  // { label: "Twitter", href: "https://twitter.com", icon: Twitter },
  // { label: "LinkedIn", href: "https://linkedin.com", icon: Linkedin },
];

export function Footer() {
  return (
    <footer className="border-t border-border bg-background">
      <div className="container mx-auto px-6 py-16">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-10">
          <div className="col-span-2 md:col-span-1">
            <Link
              href="/"
              aria-label="DLWAY home"
              className="inline-block mb-4"
            >
              <Logo />
            </Link>
            <p className="text-sm text-muted-foreground mb-5 max-w-xs leading-relaxed">
              Deep learning, your way. The professional ML workspace that runs
              entirely in your browser.
            </p>
            <div className="flex items-center gap-2 mb-5">
              <div className="h-2 w-2 rounded-full bg-success animate-pulse-glow" />
              <span className="text-xs text-muted-foreground">
                Last updated: {timeAgo(version.buildTime)}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {socialLinks.map((s) => (
                <a
                  key={s.label}
                  href={s.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`DLWAY on ${s.label}`}
                  className="h-9 w-9 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <s.icon className="h-4 w-4" />
                </a>
              ))}
            </div>
          </div>

          {Object.entries(footerLinks).map(([category, links]) => (
            <nav key={category} aria-label={category}>
              <h2 className="font-semibold text-sm mb-4">{category}</h2>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="border-t border-border mt-12 pt-8 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-xs text-muted-foreground">
            © {new Date().getFullYear()} DLWAY. All rights reserved.
          </p>
          <span className="text-xs text-muted-foreground">
            Version v{version.version} • {version.commit}
          </span>
        </div>
      </div>
    </footer>
  );
}
