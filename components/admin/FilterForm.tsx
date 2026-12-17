"use client";

// A GET form that applies itself: a change to a select, a date or a box submits at once, and typing in the search box submits after a
// short pause. Without JavaScript it is still an ordinary form with a button.

import { useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";

export function FilterForm({ action, children, className }: { action: string; children: ReactNode; className?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  const go = () => {
    const el = form.current;
    if (!el) return;
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(el).entries()) {
      // Defaults are left out of the address, and any change starts again at the first page.
      if (typeof value === "string" && value !== "" && key !== "page") params.set(key, value);
    }
    const query = params.toString();
    router.replace(query ? `${action}?${query}` : action, { scroll: false });
  };

  return (
    <form
      ref={form}
      action={action}
      method="get"
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
      onChange={(e) => {
        const target = e.target as unknown as HTMLInputElement;
        if (timer.current) clearTimeout(timer.current);
        if (target.type === "search" || target.type === "text") timer.current = setTimeout(go, 300);
        else go();
      }}
    >
      {children}
    </form>
  );
}
