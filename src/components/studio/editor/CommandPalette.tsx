// Command Palette component (Cmd+K)

import { useState, useEffect, useCallback } from "react";
import {
  CommandDialog, CommandInput, CommandList, CommandEmpty,
  CommandGroup, CommandItem
} from "@/components/ui/command";
import {
  FileText, Play, Sun, Moon, Monitor, Terminal,
  ZoomIn, ZoomOut, Save, Columns2, Search
} from "lucide-react";

interface Command {
  id: string;
  label: string;
  icon: typeof FileText;
  shortcut?: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: Command[];
}

export function CommandPalette({ open, onOpenChange, commands }: CommandPaletteProps) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Type a command or search..." />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Commands">
          {commands.map(cmd => (
            <CommandItem
              key={cmd.id}
              onSelect={() => { cmd.action(); onOpenChange(false); }}
              className="gap-2"
            >
              <cmd.icon className="h-4 w-4 text-muted-foreground" />
              <span>{cmd.label}</span>
              {cmd.shortcut && (
                <span className="ml-auto text-[10px] text-muted-foreground/60">{cmd.shortcut}</span>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

export type { Command };
