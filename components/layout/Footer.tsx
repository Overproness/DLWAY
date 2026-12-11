import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { SocialLinks } from "@/components/layout/SocialLinks";
import { timeAgo } from "@/lib/timeAgo";
import version from "@/public/version.json";

const footerLinks = {
  Product: [
    { label: "Studio", href: "/studio" },
    { label: "Download", href: "/download" },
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
            <SocialLinks
              linkClassName="h-9 w-9 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            />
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
