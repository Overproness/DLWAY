import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Loader2 } from "lucide-react";
import {
  Mail,
  Crown,
  Activity,
  HardDrive,
  Boxes,
  Github,
  Chrome,
  LogOut,
  Clock,
} from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { PLANS } from "@/lib/plans";
import type { AuthUser } from "@/lib/auth";

import { useRouter } from "next/navigation";



export function AccountPanel() {
  const router = useRouter();
  const authUser = useAccountStore((s) => s.user);
  const profile  = useAccountStore((s) => s.profile);
  const signOut  = useAccountStore((s) => s.signOut);

  const planKey = (profile?.plan ?? "free") as keyof typeof PLANS;
  const limits  = PLANS[planKey] ?? PLANS.free;
  const user = authUser && profile
    ? {
        name:              authUser.name  ?? "",
        email:             authUser.email ?? "",
        plan:              profile.plan,
        usage:             profile.usage,
        limits,
        connectedServices: profile.connectedServices,
      }
    : null;

  if (!user) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
          <span className="text-xs font-semibold">Account</span>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" />
          <span>Loading account...</span>
        </div>
      </div>
    );
  }


  const initials = (user.name || "User")
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const usageStats = [
    {
      label: "API Calls",
      used: user.usage.apiCalls,
      total: user.limits.apiCallsLimit,
      icon: Activity,
    },
    {
      label: "Storage Used",
      used: user.usage.storageGb,
      total: user.limits.storageGb,
      unit: "GB",
      icon: HardDrive,
    },
    {
      label: "Models Trained",
      used: user.usage.modelsTrained,
      total: user.limits.modelsLimit,
      icon: Boxes,
    },
  ];

  const connectedServices = [
    {
      name: "GitHub",
      icon: Github,
      connected: !!user.connectedServices?.github?.username,
      username: user.connectedServices?.github?.username
        ? `@${user.connectedServices.github.username}`
        : "Not connected",
    },
    {
      name: "Google",
      icon: Chrome,
      connected: !!user.connectedServices?.google?.email,
      username: user.connectedServices?.google?.email || "Not connected",
    },
  ];

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Account</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-2xl mx-auto p-8 space-y-6">
          {/* Profile Card */}
          <Card className="p-6">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                <span className="text-primary text-xl font-bold">
                  {initials}
                </span>
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold">{user.name}</h2>
                  <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px] gap-1">
                    <Crown className="h-3 w-3" />{" "}
                    {user.plan.charAt(0).toUpperCase() + user.plan.slice(1)}{" "}
                    Plan
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5 text-sm text-muted-foreground mt-1">
                  <Mail className="h-3.5 w-3.5" /> {user.email}
                </div>
              </div>
            </div>
          </Card>

          {/* Usage Stats */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Usage</h3>
            <div className="space-y-5">
              {usageStats.map((stat) => {
                const pct = Math.min((stat.used / stat.total) * 100, 100);
                return (
                  <div key={stat.label}>
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <stat.icon className="h-3.5 w-3.5" /> {stat.label}
                      </span>
                      <span className="font-mono">
                        {stat.unit
                          ? `${stat.used} ${stat.unit}`
                          : stat.used.toLocaleString()}{" "}
                        /{" "}
                        {stat.unit
                          ? `${stat.total} ${stat.unit}`
                          : stat.total.toLocaleString()}
                      </span>
                    </div>
                    <Progress value={pct} className="h-2" />
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Connected Services */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Connected Services</h3>
            <div className="space-y-3">
              {connectedServices.map((svc) => (
                <div
                  key={svc.name}
                  className="flex items-center justify-between"
                >
                  <div className="flex items-center gap-3">
                    <svc.icon className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-xs font-medium">{svc.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {svc.username}
                      </div>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      svc.connected
                        ? "text-[10px] text-green-400 border-green-400/30"
                        : "text-[10px] text-muted-foreground border-muted-foreground/30"
                    }
                  >
                    {svc.connected ? "Connected" : "Not Connected"}
                  </Badge>
                </div>
              ))}
            </div>
          </Card>

          {/* Sign Out */}
          <Button
            variant="outline"
            className="w-full gap-2 text-destructive border-destructive/30 hover:bg-destructive/10"
            onClick={() => signOut()}
          >
            <LogOut className="h-4 w-4" /> Sign Out
          </Button>
        </div>
      </ScrollArea>
    </div>
  );
}
