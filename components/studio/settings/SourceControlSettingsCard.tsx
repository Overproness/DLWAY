import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { GitHubCredentials } from "@/lib/account-store";

interface SourceControlSettingsCardProps {
  gitSettings: GitHubCredentials;
  onUpdate: <K extends keyof GitHubCredentials>(key: K, value: GitHubCredentials[K]) => void;
  onSave: () => void;
  saved: boolean;
}

export const SourceControlSettingsCard = memo(function SourceControlSettingsCard({ gitSettings, onUpdate, onSave, saved }: SourceControlSettingsCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Source Control</h3>
        {saved && <span className="text-[10px] text-primary">Saved</span>}
      </div>
      <div className="grid gap-3">
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Remote URL</label>
          <input
            value={gitSettings.remoteUrl}
            onChange={(e) => onUpdate("remoteUrl", e.target.value)}
            placeholder="https://github.com/user/repo.git"
            className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
          />
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">GitHub Username</label>
            <input
              value={gitSettings.username}
              onChange={(e) => onUpdate("username", e.target.value)}
              placeholder="octocat"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Personal Access Token</label>
            <input
              type="password"
              value={gitSettings.token}
              onChange={(e) => onUpdate("token", e.target.value)}
              placeholder="ghp_..."
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Commit Author</label>
            <input
              value={gitSettings.authorName}
              onChange={(e) => onUpdate("authorName", e.target.value)}
              placeholder="Your Name"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Author Email</label>
            <input
              type="email"
              value={gitSettings.authorEmail}
              onChange={(e) => onUpdate("authorEmail", e.target.value)}
              placeholder="you@example.com"
              className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
            />
          </div>
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Git CORS Proxy</label>
          <input
            value={gitSettings.corsProxy}
            onChange={(e) => onUpdate("corsProxy", e.target.value)}
            placeholder="https://cors.isomorphic-git.org"
            className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
          />
        </div>
        <Button size="sm" className="h-8 text-xs justify-self-start" onClick={onSave}>
          Save Source Control Settings
        </Button>
      </div>
    </Card>
  );
});
