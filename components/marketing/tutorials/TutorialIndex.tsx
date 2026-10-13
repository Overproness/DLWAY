"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen, Clock, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DIFFICULTY_STYLES, TUTORIALS, TUTORIAL_CATEGORIES } from "@/lib/content/tutorials";

/** The tutorial list with its search box and category filter. Every card is a link to the tutorial's own page. */
export function TutorialIndex() {
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");

  const query = search.trim().toLowerCase();
  const shown = TUTORIALS.filter(
    (tutorial) =>
      (category === "All" || tutorial.category === category) &&
      (!query || `${tutorial.title} ${tutorial.description}`.toLowerCase().includes(query)),
  );

  return (
    <>
      <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by category">
          {["All", ...TUTORIAL_CATEGORIES].map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={category === name}
              onClick={() => setCategory(name)}
              className={`rounded-full border px-4 py-1.5 text-xs font-medium transition-colors ${
                category === name
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="relative md:w-72">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            name="tutorial-search"
            aria-label="Search tutorials"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tutorials..."
            className="w-full rounded-md border border-border bg-muted/50 py-2 pl-9 pr-3 text-sm outline-none focus:border-primary"
          />
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="py-20 text-center text-muted-foreground">No tutorials match your search.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {shown.map((tutorial) => (
            <li key={tutorial.slug}>
              <Link
                href={`/tutorials/${tutorial.slug}`}
                className="group flex h-full flex-col rounded-xl border border-border p-5 transition-all hover:border-primary/50 hover:bg-primary/5"
              >
                <div className="mb-3 flex items-start justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
                    <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />
                  </div>
                  <Badge className={`border text-[10px] ${DIFFICULTY_STYLES[tutorial.difficulty]}`}>{tutorial.difficulty}</Badge>
                </div>
                <h2 className="mb-1.5 text-sm font-semibold transition-colors group-hover:text-primary">{tutorial.title}</h2>
                <p className="mb-3 flex-1 text-xs leading-relaxed text-muted-foreground">{tutorial.description}</p>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {tutorial.time}
                  </span>
                  <span className="text-primary">{tutorial.category}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
