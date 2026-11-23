"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { activeProviderProfile, imageInputStatus } from "@/lib/ai/settings";
import { testImageInput, type TestConnection } from "@/lib/research/imageTest";
import { useProviderSettings } from "./useProviderSettings";

/** What the active connection is known to do with images, and the button that finds out. Sends a made-up test picture, nothing of anyone's. */
export function ImageInputTest({ ready, connection }: { ready: boolean; connection?: TestConnection }) {
  const settings = useProviderSettings();
  const profile = activeProviderProfile(settings);
  const status = imageInputStatus(profile);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const run = async () => {
    setBusy(true);
    setNote("");
    try {
      setNote((await testImageInput({ connection })).message);
    } catch {
      setNote("The test was cancelled.");
    } finally {
      setBusy(false);
    }
  };

  const known = status === "ok" ? "This model has been shown to read images." : status === "failed" ? (profile?.imageInput?.message ?? "This model did not read the test image.") : "Not tested yet.";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button size="sm" variant="outline" disabled={busy || !ready} onClick={() => void run()}>
        Test image input
      </Button>
      <span role="status" className={`text-xs ${status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
        {note || known}
      </span>
    </div>
  );
}
