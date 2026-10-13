// dashboard/BookmarksPanel.tsx
// Power BI-style Bookmarks pane: capture the current page's filter/slicer/
// selection state under a name, then click to replay it later.
import { useState } from "react";
import { Bookmark as BookmarkIcon, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { DashboardBookmark } from "./types";

interface BookmarksPanelProps {
  bookmarks: DashboardBookmark[];
  onApply: (bookmark: DashboardBookmark) => void;
  onCapture: (name: string) => void;
  onDelete: (id: string) => void;
}

export function BookmarksPanel({ bookmarks, onApply, onCapture, onDelete }: BookmarksPanelProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5 shadow-lg bg-studio-panel">
          <BookmarkIcon className="h-4 w-4" /> Bookmarks
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3 space-y-3" align="end">
        <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Bookmarks</div>
        <ScrollArea className="max-h-48">
          <div className="space-y-1">
            {bookmarks.map((b) => (
              <div
                key={b.id}
                className="group flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer hover:bg-muted/50"
                onClick={() => {
                  onApply(b);
                  setOpen(false);
                }}
              >
                <BookmarkIcon className="h-3 w-3 text-muted-foreground shrink-0" />
                <span className="truncate flex-1">{b.name}</span>
                <button
                  className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(b.id);
                  }}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {bookmarks.length === 0 && (
              <div className="text-[10px] text-muted-foreground p-2 text-center">
                No bookmarks yet, capture the current filters/slicers below.
              </div>
            )}
          </div>
        </ScrollArea>
        <div className="flex items-center gap-1.5 border-t border-studio-border pt-2">
          <Input
            className="h-7 text-xs"
            placeholder="Bookmark name…"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim()) {
                onCapture(name.trim());
                setName("");
              }
            }}
          />
          <Button
            size="sm"
            className="h-7 px-2"
            disabled={!name.trim()}
            onClick={() => {
              onCapture(name.trim());
              setName("");
            }}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
