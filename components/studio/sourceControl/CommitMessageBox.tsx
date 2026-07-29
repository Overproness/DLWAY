import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { GitCommit } from "lucide-react";
import { toast } from "sonner";

interface CommitMessageBoxProps {
  stagedCount: number;
  busy: boolean;
  onCommit: (message: string) => void;
}

/** Owns the commit-message draft locally — typing here previously lived in the parent
 *  SourceControlView's state, re-rendering the file lists/commit history/diff viewer on every
 *  keystroke. Isolating it means only this box re-renders while typing. */
export const CommitMessageBox = memo(function CommitMessageBox({ stagedCount, busy, onCommit }: CommitMessageBoxProps) {
  const [message, setMessage] = useState("");

  const commit = () => {
    if (!message.trim()) { toast.error("Please enter a commit message"); return; }
    if (stagedCount === 0) { toast.error("No staged changes to commit"); return; }
    onCommit(message.trim());
    setMessage("");
  };

  return (
    <div className="space-y-1">
      <textarea
        className="w-full h-16 bg-studio-bg border border-studio-border rounded text-xs p-2 text-foreground resize-none outline-none focus:border-primary placeholder:text-muted-foreground"
        placeholder="Message (Ctrl+Enter to commit)"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") commit(); }}
      />
      <Button
        className="w-full h-7 text-xs gap-1.5"
        onClick={commit}
        disabled={stagedCount === 0 || !message.trim() || busy}
      >
        <GitCommit className="h-3.5 w-3.5" />
        Commit ({stagedCount} file{stagedCount !== 1 ? "s" : ""})
      </Button>
    </div>
  );
});
