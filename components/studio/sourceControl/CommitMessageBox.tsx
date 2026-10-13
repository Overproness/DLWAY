import { memo, useState } from "react";
import { GitCommitHorizontal } from "lucide-react";
import { toast } from "sonner";
import { HubButton } from "../datahub/ui/hub";
import { MOD_KEY } from "../builder/ui";

interface CommitMessageBoxProps {
  stagedCount: number;
  busy: boolean;
  onCommit: (message: string) => void;
}

/** The commit message and the Commit button. The draft is kept here, so typing renders only this box
 *  and not the file lists and history around it. */
export const CommitMessageBox = memo(function CommitMessageBox({ stagedCount, busy, onCommit }: CommitMessageBoxProps) {
  const [message, setMessage] = useState("");

  const commit = () => {
    if (!message.trim()) {
      toast.error("Please enter a commit message");
      return;
    }
    if (stagedCount === 0) {
      toast.error("No staged changes to commit");
      return;
    }
    onCommit(message.trim());
    setMessage("");
  };

  return (
    <div className="space-y-1.5">
      <textarea
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") commit();
        }}
        placeholder={`What changed, and why (${MOD_KEY}+Enter commits)`}
        aria-label="Commit message"
        rows={3}
        className="block w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-[12px] leading-snug text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
      />
      <HubButton variant={stagedCount > 0 && message.trim() ? "gradient" : "outline"} className="w-full" disabled={stagedCount === 0 || !message.trim() || busy} onClick={commit}>
        <GitCommitHorizontal aria-hidden className="h-3.5 w-3.5" />
        {stagedCount === 0 ? "Stage changes to commit" : `Commit ${stagedCount} file${stagedCount === 1 ? "" : "s"}`}
      </HubButton>
    </div>
  );
});
