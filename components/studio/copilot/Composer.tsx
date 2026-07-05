"use client";

import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Send, Square, ClipboardList, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import type { SlashCommand } from "@/lib/copilot/types";
import { processImageFile, MAX_IMAGES_PER_MESSAGE } from "@/lib/copilot/vision";
import { SlashCommandPalette } from "./SlashCommandPalette";
import type { UIImageAttachment } from "./transcript-types";

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  isRunning,
  planMode,
  onTogglePlanMode,
  placeholder,
  commands = [],
  images = [],
  onImagesChange,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  isRunning: boolean;
  planMode: boolean;
  onTogglePlanMode: () => void;
  placeholder?: string;
  commands?: SlashCommand[];
  images?: UIImageAttachment[];
  onImagesChange?: (images: UIImageAttachment[]) => void;
}) {
  const [isDragging, setIsDragging] = useState(false);

  const showPalette = useMemo(() => value.startsWith("/") && !value.slice(1).includes(" "), [value]);

  const addImageFile = useCallback(
    async (file: File, source: "paste" | "drop") => {
      if (!onImagesChange) return;
      if (images.length >= MAX_IMAGES_PER_MESSAGE) {
        toast.error(`Up to ${MAX_IMAGES_PER_MESSAGE} images per message.`);
        return;
      }
      const result = await processImageFile(file, source);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      if (result.warning) toast.warning(result.warning);
      if (result.attachment) onImagesChange([...images, { data: result.attachment.data, mimeType: result.attachment.mimeType }]);
    },
    [images, onImagesChange],
  );

  return (
    <div
      className="border-t border-studio-border p-2 shrink-0 space-y-1.5 relative"
      onDragOver={(e) => {
        if (!onImagesChange) return;
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        if (!onImagesChange) return;
        e.preventDefault();
        setIsDragging(false);
        for (const file of Array.from(e.dataTransfer.files)) {
          if (file.type.startsWith("image/")) void addImageFile(file, "drop");
        }
      }}
    >
      {showPalette && (
        <SlashCommandPalette
          commands={commands}
          query={value.slice(1)}
          onSelect={(cmd) => onChange(`/${cmd.name} `)}
        />
      )}

      <div className="flex items-center gap-1.5">
        <button
          onClick={onTogglePlanMode}
          disabled={isRunning}
          className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-medium border transition-colors ${
            planMode
              ? "bg-primary/15 border-primary/40 text-primary"
              : "bg-transparent border-studio-border text-muted-foreground hover:text-foreground"
          }`}
          title="Plan mode: research only, no edits until you approve a plan"
        >
          <ClipboardList className="h-2.5 w-2.5" />
          {planMode ? "Plan" : "Normal"}
        </button>
      </div>

      {images.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {images.map((img, i) => (
            <div key={i} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`data:${img.mimeType};base64,${img.data}`}
                alt="attachment"
                className="h-10 w-10 object-cover rounded border border-studio-border"
              />
              <button
                onClick={() => onImagesChange?.(images.filter((_, j) => j !== i))}
                className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-studio-border flex items-center justify-center"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        className={`flex items-end gap-2 bg-studio-bg border rounded-md px-2.5 py-1.5 transition-colors ${
          isDragging ? "border-primary" : "border-studio-border focus-within:border-primary/50"
        }`}
      >
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={(e) => {
            if (!onImagesChange) return;
            const items = Array.from(e.clipboardData?.items ?? []);
            const imageItem = items.find((it) => it.type.startsWith("image/"));
            if (!imageItem) return;
            const file = imageItem.getAsFile();
            if (file) void addImageFile(file, "paste");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !showPalette) {
              e.preventDefault();
              if (!isRunning) onSend();
            }
          }}
          placeholder={placeholder ?? (planMode ? "Ask the agent to investigate…" : "Ask the agent to do something…")}
          rows={2}
          className="flex-1 bg-transparent border-0 p-0 text-xs resize-none outline-none focus-visible:ring-0 focus-visible:ring-offset-0 shadow-none placeholder:text-muted-foreground/50 min-h-0"
          disabled={isRunning}
        />
        {isRunning ? (
          <Button size="icon" variant="destructive" className="h-6 w-6 shrink-0" onClick={onStop} title="Stop">
            <Square className="h-3 w-3" />
          </Button>
        ) : (
          <Button
            size="icon"
            className="h-6 w-6 bg-primary hover:bg-primary/90 shrink-0"
            onClick={onSend}
            disabled={!value.trim() && images.length === 0}
          >
            <Send className="h-3 w-3" />
          </Button>
        )}
      </div>
      <p className="text-[9px] text-muted-foreground/50 text-center flex items-center justify-center gap-1">
        <Sparkles className="h-2.5 w-2.5" /> Agent mode · Enter to send, Shift+Enter for newline, / for commands
      </p>
    </div>
  );
}
