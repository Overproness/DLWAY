"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, ChevronDown, ChevronRight, Database, Layers, Rocket, Search, Sparkles } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useAccountStore } from "@/lib/account-store";
import { DOC_GROUPS, docPath, type DocGroup } from "@/lib/content/docs";

const GROUP_ICONS: Record<DocGroup["icon"], typeof BookOpen> = {
  start: BookOpen,
  build: Layers,
  data: Database,
  ship: Rocket,
  assist: Sparkles,
};

/** The documentation's page list. Every entry is a real link, so each page is reachable without scripts. */
export function DocsSidebar({ activeSlug }: { activeSlug: string }) {
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const user = useAccountStore((s) => s.user);

  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return DOC_GROUPS;
    return DOC_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((page) => `${page.title} ${page.description}`.toLowerCase().includes(query)),
    })).filter((group) => group.items.length > 0);
  }, [search]);

  const toggle = (title: string) => setCollapsed((prev) => (prev.includes(title) ? prev.filter((g) => g !== title) : [...prev, title]));

  return (
    <aside aria-label="Documentation menu" className="hidden min-h-0 w-72 shrink-0 flex-col border-r border-border bg-card lg:flex">
      <div className="border-b border-border p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            name="docs-search"
            aria-label="Search the documentation"
            placeholder="Search docs..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 pl-9 text-sm"
          />
        </div>
      </div>
      {/* A plain scrolling box. The page list used to sit in a custom scroll area whose track was longer than the
          visible list, so its thumb drifted out of step with the content and could stop short of the ends. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
        <nav aria-label="Documentation">
          {groups.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">No results for &quot;{search}&quot;.</p>
          ) : (
            groups.map((group) => {
              const Icon = GROUP_ICONS[group.icon];
              const open = Boolean(search) || !collapsed.includes(group.title);
              return (
                <div key={group.title} className="mb-4">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggle(group.title)}
                    className="mb-2 flex w-full items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
                  >
                    {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <Icon className="h-4 w-4" />
                    {group.title}
                  </button>
                  {open && (
                    <ul className="ml-6 space-y-1">
                      {group.items.map((page) => (
                        <li key={page.slug}>
                          <Link
                            href={docPath(page.slug)}
                            aria-current={activeSlug === page.slug ? "page" : undefined}
                            className={`block rounded-md px-3 py-1.5 text-sm transition-colors ${
                              activeSlug === page.slug
                                ? "bg-primary/10 font-medium text-primary"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground"
                            }`}
                          >
                            {page.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })
          )}
        </nav>
      </div>
      <div className="border-t border-border p-4">
        {user ? (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
              {user.name?.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "U"}
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{user.name}</div>
              <div className="truncate text-xs text-muted-foreground">{user.email}</div>
            </div>
          </div>
        ) : (
          <Link href="/login" className="text-sm text-primary hover:underline">
            Sign in for a personalized workspace
          </Link>
        )}
      </div>
    </aside>
  );
}
