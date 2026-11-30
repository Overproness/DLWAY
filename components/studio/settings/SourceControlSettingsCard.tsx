import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { GitHubCredentials } from "@/lib/account-store";
import { relayAddressProblem } from "@/lib/git-relay";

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
          <label htmlFor="git-relay" className="text-[10px] text-muted-foreground uppercase tracking-wider">Git relay (CORS proxy)</label>
          <input
            id="git-relay"
            value={gitSettings.corsProxy}
            onChange={(e) => onUpdate("corsProxy", e.target.value)}
            placeholder="None set: you will be asked at the first clone, pull or push"
            className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
          />
          {relayAddressProblem(gitSettings.corsProxy) && <p className="mt-1 text-[11px] text-destructive">{relayAddressProblem(gitSettings.corsProxy)}</p>}
          <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
            Clone, pull and push go through this relay, because browsers cannot reach GitHub&apos;s git service directly. The relay sees the
            repository address, your token and the files sent and received; DLWAY&apos;s server does not. For private code, run your own: deploy
            the open-source <span className="font-mono">@isomorphic-git/cors-proxy</span> to your own free Cloudflare or Vercel account and enter
            its address here. A fine-grained token limited to one repository and &ldquo;Contents: read and write&rdquo; keeps the risk small. Commits,
            branches and history never need a relay.
          </p>
        </div>
        <Button size="sm" className="h-8 text-xs justify-self-start" onClick={onSave}>
          Save Source Control Settings
        </Button>
      </div>
    </Card>
  );
});
