import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Mail, Crown, Activity, HardDrive, Boxes,
  Github, Chrome, LogOut, Clock
} from "lucide-react";

const usageStats = [
  { label: "API Calls", used: 8420, total: 10000, icon: Activity },
  { label: "Storage Used", used: 2.4, total: 10, unit: "GB", icon: HardDrive },
  { label: "Models Trained", used: 14, total: 50, icon: Boxes },
];

const recentActivity = [
  { action: "Trained MNIST classifier", time: "2 hours ago" },
  { action: "Exported model as TF.js", time: "5 hours ago" },
  { action: "Updated config.json", time: "1 day ago" },
  { action: "Added Conv2D layer", time: "1 day ago" },
  { action: "Preprocessed training data", time: "2 days ago" },
];

const connectedServices = [
  { name: "GitHub", icon: Github, connected: true, username: "@janedoe" },
  { name: "Google", icon: Chrome, connected: true, username: "jane@example.com" },
];

export function AccountPanel() {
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
                <span className="text-primary text-xl font-bold">JD</span>
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold">Jane Doe</h2>
                  <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px] gap-1">
                    <Crown className="h-3 w-3" /> Pro Plan
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5 text-sm text-muted-foreground mt-1">
                  <Mail className="h-3.5 w-3.5" /> jane.doe@example.com
                </div>
              </div>
            </div>
          </Card>

          {/* Usage Stats */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Usage</h3>
            <div className="space-y-5">
              {usageStats.map(stat => {
                const pct = (stat.used / stat.total) * 100;
                return (
                  <div key={stat.label}>
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <stat.icon className="h-3.5 w-3.5" /> {stat.label}
                      </span>
                      <span className="font-mono">
                        {stat.unit ? `${stat.used} ${stat.unit}` : stat.used.toLocaleString()} / {stat.unit ? `${stat.total} ${stat.unit}` : stat.total.toLocaleString()}
                      </span>
                    </div>
                    <Progress value={pct} className="h-2" />
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Recent Activity */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Recent Activity</h3>
            <div className="space-y-3">
              {recentActivity.map((item, i) => (
                <div key={i} className="flex items-center justify-between text-xs">
                  <span>{item.action}</span>
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Clock className="h-3 w-3" /> {item.time}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          {/* Connected Services */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Connected Services</h3>
            <div className="space-y-3">
              {connectedServices.map(svc => (
                <div key={svc.name} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <svc.icon className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-xs font-medium">{svc.name}</div>
                      <div className="text-[10px] text-muted-foreground">{svc.username}</div>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[10px] text-green-400 border-green-400/30">Connected</Badge>
                </div>
              ))}
            </div>
          </Card>

          {/* Sign Out */}
          <Button variant="outline" className="w-full gap-2 text-destructive border-destructive/30 hover:bg-destructive/10">
            <LogOut className="h-4 w-4" /> Sign Out
          </Button>
        </div>
      </ScrollArea>
    </div>
  );
}
