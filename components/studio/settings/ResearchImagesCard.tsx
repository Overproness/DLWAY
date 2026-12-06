"use client";

import { memo } from "react";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { getAISettings } from "@/lib/account-store";
import { PROVIDERS } from "@/lib/ai/providers/registry";
import { activeProviderProfile, connectionLabel, imageInputStatus, setShareImages } from "@/lib/ai/settings";
import { ImageInputTest } from "./ImageInputTest";
import { useProviderSettings } from "./useProviderSettings";

/** Whether pictures of pages may be sent to the connection's model so it can read the pages OCR cannot. Off until turned on here. */
export const ResearchImagesCard = memo(function ResearchImagesCard() {
  const settings = useProviderSettings();
  const profile = activeProviderProfile(settings);
  const on = settings?.research.shareImages ?? false;
  const status = imageInputStatus(profile);
  const ai = getAISettings();
  const ready = !!(ai.apiKey && ai.model);
  const where = profile ? `${connectionLabel(profile, PROVIDERS[profile.provider]?.label ?? profile.provider)}${profile.model ? ` · ${profile.model}` : ""}` : "the provider configured in Settings";

  return (
    <Card className="p-6">
      <h3 className="mb-1 text-sm font-semibold">Page images and your AI provider</h3>
      <p className="mb-4 text-xs text-muted-foreground">
        OCR on this device reads plain text well and tables and equations poorly. For a page it reads badly, you can have your AI provider read the page from a picture of it instead. That sends the picture
        of that page, not the PDF, through DLWAY&apos;s server to {where}, and it counts against the session&apos;s request and token budget.
      </p>
      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border p-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Allow sending page images to your AI provider</span>
          <span className="block text-xs text-muted-foreground">
            {on
              ? "On. Nothing is sent until you choose pages and confirm each run; page images are sent only for those pages."
              : "Off. Only the text of included sources is ever sent, and only when you choose Analyze."}
          </span>
        </span>
        <Switch checked={on} disabled={!settings} onCheckedChange={(next) => setShareImages(next)} aria-label="Allow sending page images to your AI provider" />
      </label>
      {on && status === "failed" && <p className="mt-2 text-xs text-destructive">This connection&apos;s model did not read the test image, so reading pages with it is switched off until a test passes.</p>}
      <div className="mt-4 border-t border-border pt-4">
        <ImageInputTest ready={ready} />
        <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">Sends a small picture of a few words made by DLWAY, to check that the model takes images before any page of yours is sent.</p>
      </div>
    </Card>
  );
});
