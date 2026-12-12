"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/brand/Logo";
import { useTheme } from "@/hooks/use-theme";
import { Sun, Moon, Monitor, Menu, X, ArrowRight, User } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useAccountStore } from "@/lib/account-store";

const navLinks = [
  { label: "Features", href: "/#features" },
  { label: "Download", href: "/download" },
  { label: "Docs", href: "/docs" },
  { label: "Tutorials", href: "/tutorials" },
  // { label: "Pricing", href: "/pricing" }, // Pricing is switched off for now.
  { label: "Blog", href: "/blog" },
  { label: "About", href: "/about" },
];

/** How far the page has to scroll before the navbar picks up its frosted backdrop. */
const SCROLLED_AFTER_PX = 8;

function subscribeToScroll(onChange: () => void) {
  window.addEventListener("scroll", onChange, { passive: true });
  return () => window.removeEventListener("scroll", onChange);
}

export function Navbar() {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  // Transparent at the top of a page; picks up a frosted backdrop once content scrolls under it.
  const scrolled = useSyncExternalStore(subscribeToScroll, () => window.scrollY > SCROLLED_AFTER_PX, () => false);
  // The menu is open for the page it was opened on, so going to another page closes it.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const mobileOpen = menuPath !== null && menuPath === pathname;
  const setMobileOpen = (open: boolean) => setMenuPath(open ? pathname : null);

  const user = useAccountStore((s) => s.user);
  const rehydrated = useAccountStore((s) => s.rehydrated);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isStudio = pathname?.startsWith("/studio");
  if (isStudio) return null;

  const cycleTheme = () => {
    if (theme === "system") setTheme("dark");
    else if (theme === "dark") setTheme("light");
    else setTheme("system");
  };

  const ThemeIcon = !mounted
    ? Monitor
    : theme === "system"
    ? Monitor
    : resolvedTheme === "dark"
    ? Moon
    : Sun;
  const themeLabel = mounted ? `Theme: ${theme}. Click to change.` : "Theme";

  const isAuthenticated = !!user;
  const authReady = rehydrated;

  const initials = user?.name
    ? user.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()
    : "U";

  return (
    <header
      className="navbar-glass fixed top-0 left-0 right-0 z-50"
      data-scrolled={scrolled}
      data-open={mobileOpen}
    >
      <nav className="container mx-auto flex h-16 items-center justify-between gap-4 px-6" aria-label="Main">
        <Link href="/" aria-label="DLWAY home" className="shrink-0">
          <Logo />
        </Link>

        <div className="hidden lg:flex items-center gap-7">
          {navLinks.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              {link.label}
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={cycleTheme}
            className="h-9 w-9"
            aria-label={themeLabel}
          >
            <ThemeIcon className="h-4 w-4" />
          </Button>

          {!authReady ? null : isAuthenticated ? (
            <>
              {/* Desktop: user avatar + studio link */}
              <Link href="/studio" className="hidden lg:flex items-center gap-2">
                <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center hover:bg-primary/20 transition-colors">
                  <span className="text-primary text-xs font-bold">{initials}</span>
                </div>
              </Link>
            </>
          ) : (
            <>
              <Link href="/login" className="hidden lg:block">
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
                  Sign in
                </Button>
              </Link>
              <Link href="/studio" className="hidden lg:block">
                <Button size="sm" className="gap-1.5">
                  Open Studio <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </nav>

      {mobileOpen && (
        <div className="lg:hidden border-t border-border/50 max-h-[calc(100dvh-4rem)] overflow-y-auto">
          <div className="container mx-auto px-6 py-4 flex flex-col gap-1">
            {navLinks.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                className="text-sm font-medium text-muted-foreground hover:text-foreground py-2.5"
                onClick={() => setMobileOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            <div className="flex flex-col gap-2 pt-3 border-t border-border mt-2">
              {isAuthenticated ? (
                <>
                  <div className="flex items-center gap-3 py-2 px-1">
                    <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                      <span className="text-primary text-sm font-bold">{initials}</span>
                    </div>
                    <div>
                      <div className="text-sm font-medium">{user?.name}</div>
                      <div className="text-xs text-muted-foreground">{user?.email}</div>
                    </div>
                  </div>
                  <Link href="/studio" onClick={() => setMobileOpen(false)}>
                    <Button className="w-full gap-1.5">
                      Open Studio <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/login" onClick={() => setMobileOpen(false)}>
                    <Button variant="outline" className="w-full">Sign in</Button>
                  </Link>
                  <Link href="/studio" onClick={() => setMobileOpen(false)}>
                    <Button className="w-full gap-1.5">
                      Open Studio <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}