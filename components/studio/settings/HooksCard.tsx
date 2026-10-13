import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { BUILTIN_HOOK_TEMPLATES } from "@/lib/copilot/hooks";

interface HooksCardProps {
  enabledHookIds: string[];
  onToggle: (id: string, enabled: boolean) => void;
}

export const HooksCard = memo(function HooksCard({ enabledHookIds, onToggle }: HooksCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Hooks</h3>
      </div>
      <p className="text-xs text-muted-foreground mb-3">
        Built-in templates that run automatically around tool calls. For custom hooks, add a{" "}
        <code className="bg-muted px-1 rounded">## Hooks</code> section to your project&apos;s DLWAY.md.
      </p>
      <div className="grid gap-2">
        {BUILTIN_HOOK_TEMPLATES.map((tmpl) => (
          <label key={tmpl.id} className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
            <span className="text-xs text-muted-foreground">{tmpl.label}</span>
            <Switch checked={enabledHookIds.includes(tmpl.id)} onCheckedChange={(value) => onToggle(tmpl.id, value)} />
          </label>
        ))}
      </div>
    </Card>
  );
});
