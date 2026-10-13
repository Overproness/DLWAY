import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Sun, Moon, Monitor } from "lucide-react";

const THEME_OPTIONS: { value: "light" | "dark" | "system"; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

interface ThemeCardProps {
  theme: string | undefined;
  onSetTheme: (theme: "light" | "dark" | "system") => void;
}

export const ThemeCard = memo(function ThemeCard({ theme, onSetTheme }: ThemeCardProps) {
  return (
    <Card className="p-6">
      <h3 className="text-sm font-semibold mb-5">Theme</h3>
      <div className="flex gap-2">
        {THEME_OPTIONS.map((opt) => (
          <Button
            key={opt.value}
            variant={theme === opt.value ? "default" : "outline"}
            className="flex-1 gap-2 text-xs"
            onClick={() => onSetTheme(opt.value)}
          >
            <opt.icon className="h-4 w-4" /> {opt.label}
          </Button>
        ))}
      </div>
    </Card>
  );
});
