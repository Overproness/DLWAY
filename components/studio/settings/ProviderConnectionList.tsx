"use client";

import { useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { getCredential } from "@/lib/ai/credentials";
import { PROVIDERS } from "@/lib/ai/providers/registry";
import type { ProviderProfile } from "@/lib/ai/settings";

interface ProviderConnectionListProps {
  profiles: ProviderProfile[];
  activeId: string | undefined;
  onUse: (id: string) => void;
  onRename: (id: string, name: string) => void;
  /** Removes a connection, or — when it is the only one, which can't be removed — clears its key and model. */
  onRemove: (id: string, isLast: boolean) => void;
  onNew: () => void;
}

/**
 * Every saved Copilot connection, each with what it points at, and the three things you do to it:
 * use it, rename it, remove it. Removing asks first and says what goes. The last connection can't be
 * removed (Copilot and Research always need one to read), so there it clears the key and model.
 */
export function ProviderConnectionList({ profiles, activeId, onUse, onRename, onRemove, onNew }: ProviderConnectionListProps) {
  const [pendingRemoval, setPendingRemoval] = useState<ProviderProfile | null>(null);
  const isLast = profiles.length < 2;

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Saved connections</span>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={onNew}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New connection
        </Button>
      </div>

      <ul className="grid gap-1.5" aria-label="Saved provider connections">
        {profiles.map((profile) => {
          const active = profile.id === activeId;
          const hasKey = !!getCredential(profile.credentialRef);
          return (
            <li
              key={profile.id}
              className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border px-3 py-2 ${active ? "border-primary/50 bg-primary/5" : "border-studio-border"}`}
            >
              {active ? (
                <span className="flex w-14 items-center gap-1 text-[11px] font-medium text-primary">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" /> In use
                </span>
              ) : (
                <Button size="sm" variant="outline" className="h-6 w-14 px-0 text-[11px]" onClick={() => onUse(profile.id)} aria-label={`Use ${profile.name}`}>
                  Use
                </Button>
              )}
              <input
                // Re-keyed on the stored name so a name that was adjusted (made unique) shows as saved.
                key={`${profile.id}:${profile.name}`}
                defaultValue={profile.name}
                aria-label={`Name of connection ${profile.name}`}
                maxLength={80}
                onBlur={(event) => onRename(profile.id, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                className="h-7 min-w-[8rem] flex-1 rounded border border-transparent bg-transparent px-1.5 text-xs font-medium outline-none hover:border-studio-border focus:border-primary focus:bg-muted"
              />
              <span className="text-[11px] text-muted-foreground">
                {PROVIDERS[profile.provider]?.label ?? profile.provider} · {profile.model || "no model"} · {hasKey ? "key saved" : "no key"}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => setPendingRemoval(profile)}
                aria-label={isLast ? `Clear ${profile.name}` : `Remove ${profile.name}`}
                title={isLast ? "At least one connection has to exist, so this clears its key and model instead" : "Remove this connection"}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {isLast ? "Clear" : "Remove"}
              </Button>
            </li>
          );
        })}
      </ul>

      <AlertDialog open={pendingRemoval !== null} onOpenChange={(open) => !open && setPendingRemoval(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{isLast ? `Clear “${pendingRemoval?.name}”?` : `Remove “${pendingRemoval?.name}”?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {isLast
                ? "This is your only connection, and at least one has to exist. Clearing it deletes its API key and model from this browser; you can enter new ones afterwards."
                : "Its API key and model are deleted from this browser. Copilot and Research will use another saved connection if this one is in use."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                if (pendingRemoval) onRemove(pendingRemoval.id, isLast);
                setPendingRemoval(null);
              }}
            >
              {isLast ? "Clear connection" : "Remove connection"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
