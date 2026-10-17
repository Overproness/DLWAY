// collab/CommentsPanel.tsx
// The dashboard's comments button: the comments on the page and on the visual selected, and the comments that mention the person (their inbox).
import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { badgeFor, inbox, markSeen } from "@/lib/collab/comments";
import { CommentThreadsView } from "./CommentThreadsView";
import { useComments } from "./useComments";

interface CommentsPanelProps {
  pageId: string;
  pageName: string;
  /** The visual selected, if any. */
  widget?: { id: string; label: string } | null;
}

export function CommentsPanel({ pageId, pageName, widget }: CommentsPanelProps) {
  const { store, update, me } = useComments();
  const pageBadge = badgeFor(store, { kind: "page", page: pageId });
  const visualBadge = widget ? badgeFor(store, { kind: "visual", page: pageId, widget: widget.id }) : { open: 0, comments: 0, note: false };
  const mine = inbox(store, me);
  const open = store.threads.filter((t) => t.style === "thread" && t.resolvedAt === undefined).length;
  return (
    <Popover onOpenChange={(isOpen) => !isOpen && mine.length > 0 && update((s) => markSeen(s, me, Date.now()))}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5 shadow-lg bg-studio-panel">
          <MessageSquare className="h-4 w-4" /> Comments{open > 0 ? ` (${open})` : ""}
          {mine.length > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{mine.length} for you</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[26rem] max-h-[70vh] overflow-auto p-3" align="end">
        {mine.length > 0 && (
          <section className="mb-3">
            <h4 className="mb-1 text-xs font-semibold">Mentions of you</h4>
            <ul className="space-y-1">
              {mine.map(({ thread, message }) => (
                <li key={message.id} className="rounded bg-primary/10 p-1.5 text-[11px]">
                  <b>{message.author}</b>: {message.text}
                  <span className="ml-1 text-muted-foreground">({thread.target.kind})</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {widget && (
          <section className="mb-3">
            <h4 className="mb-1 text-xs font-semibold">
              {widget.label} {visualBadge.comments > 0 ? `(${visualBadge.comments})` : ""}
            </h4>
            <CommentThreadsView target={{ kind: "visual", page: pageId, widget: widget.id }} />
          </section>
        )}
        <section>
          <h4 className="mb-1 text-xs font-semibold">
            {pageName} {pageBadge.comments > 0 ? `(${pageBadge.comments})` : ""}
          </h4>
          <CommentThreadsView target={{ kind: "page", page: pageId }} />
        </section>
      </PopoverContent>
    </Popover>
  );
}
