"use client";

import { useCallback, useMemo, useState } from "react";
import { ArrowUp, ClipboardList, ImagePlus, Square, X } from "lucide-react";
import { toast } from "sonner";
import type { SlashCommand } from "@/lib/copilot/types";
import { processImageFile, MAX_IMAGES_PER_MESSAGE } from "@/lib/copilot/vision";
import { cn } from "@/lib/utils";
import { Pill } from "../datahub/ui/hub";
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
      className="@container relative shrink-0 border-t border-border/60 p-2"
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
      {showPalette && <SlashCommandPalette commands={commands} query={value.slice(1)} onSelect={(cmd) => onChange(`/${cmd.name} `)} />}

      <div className={cn("rounded-[12px] border bg-background transition-colors", isDragging ? "border-primary ring-2 ring-primary/15" : "border-border focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10")}>
        {images.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
            {images.map((img, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- an attached image, as data */}
                <img src={`data:${img.mimeType};base64,${img.data}`} alt={`Attached image ${i + 1}`} className="h-11 w-11 rounded-[7px] border border-border object-cover" />
                <button
                  type="button"
                  onClick={() => onImagesChange?.(images.filter((_, j) => j !== i))}
                  aria-label={`Remove image ${i + 1}`}
                  className="absolute -right-1.5 -top-1.5 grid h-4 w-4 place-items-center rounded-full border border-border bg-background text-muted-foreground hover:text-foreground"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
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
          placeholder={placeholder ?? (planMode ? "What should the agent look into? It plans before it edits." : "What should the agent do? / for commands")}
          aria-label="Message to the agent"
          rows={2}
          disabled={isRunning}
          className="block max-h-40 min-h-0 w-full resize-none bg-transparent px-2.5 pt-2 text-[12.5px] leading-snug text-foreground outline-none placeholder:text-muted-foreground/60 disabled:opacity-60"
        />
        <div className="flex items-center gap-1.5 px-2 pb-2 pt-1">
          <Pill size="sm" active={planMode} disabled={isRunning} onClick={onTogglePlanMode} title="Plan mode: the agent researches and proposes a plan; nothing is edited until you approve it">
            <ClipboardList aria-hidden className="h-3 w-3" />
            Plan first
          </Pill>
          {onImagesChange && (
            <span className="flex items-center gap-1 text-[10.5px] text-muted-foreground/70" title={`Paste or drop up to ${MAX_IMAGES_PER_MESSAGE} images`}>
              <ImagePlus aria-hidden className="h-3 w-3 shrink-0" />
              <span className="hidden whitespace-nowrap @[18rem]:inline">paste or drop images</span>
            </span>
          )}
          <span className="flex-1" />
          {isRunning ? (
            <button type="button" onClick={onStop} title="Stop the agent" aria-label="Stop" className="grid h-7 w-7 place-items-center rounded-[8px] border border-hub-danger/50 text-hub-danger transition-colors hover:bg-hub-danger/10">
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!value.trim() && images.length === 0}
              title="Send (Enter)"
              aria-label="Send"
              className="hub-gradient grid h-7 w-7 place-items-center rounded-[8px] text-primary-foreground transition-opacity disabled:opacity-35"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
