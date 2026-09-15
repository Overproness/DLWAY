import { memo } from "react";
import { Card } from "@/components/ui/card";
import { NotificationSettings } from "@/components/studio/jobs/NotificationSettings";

export const NotificationsCard = memo(function NotificationsCard() {
  return (
    <Card className="p-6">
      <h3 className="text-sm font-semibold mb-1">Notifications</h3>
      <p className="text-xs text-muted-foreground mb-5">
        Get told when imports, profiling and transforms finish. Jobs run in this tab, so alerts only fire while DLWAY is open. These
        settings apply to this browser only.
      </p>
      <NotificationSettings idPrefix="settings-notify" />
    </Card>
  );
});
