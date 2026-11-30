"use client";

// Recordings a closed tab or a crash left behind: they were being kept safe in this browser, and can be saved as a dataset now.

import { useState } from "react";
import { useRecorder } from "@/lib/dataHub/streaming/recorderService";
import type { StagedRecordingInfo } from "@/lib/dataHub/streaming/staging";
import { Callout, HubButton, Panel } from "@/components/studio/datahub/ui/hub";
import { formatRelativeTime } from "@/components/studio/datahub/ui/format";

export function RecoverList() {
  const recoverable = useRecorder((s) => s.recoverable);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (recoverable.length === 0) return null;

  const save = async (info: StagedRecordingInfo) => {
    setBusy(info.id);
    setProblem(null);
    try {
      await useRecorder.getState().recover(info);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel tone="warn" className="flex flex-col gap-2 p-3">
      <div className="text-[12.5px] font-semibold">Recordings left behind</div>
      <p className="text-[11.5px] leading-snug text-muted-foreground">These were being recorded when the tab closed or the computer stopped. Everything up to the last couple of seconds was kept.</p>
      {recoverable.map((info) => (
        <div key={info.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5">
          <div className="min-w-0 flex-1 text-[12px]">
            <span className="font-semibold">{info.meta.session}</span>
            <span className="text-muted-foreground"> · {info.rows.toLocaleString()} samples · {info.meta.channels.filter((c) => c !== info.meta.time.deviceColumn).join(", ")} · {formatRelativeTime(info.updatedAt)}</span>
          </div>
          <HubButton size="sm" variant="gradient" busy={busy === info.id} disabled={busy !== null} onClick={() => void save(info)}>Save as “{info.datasetName}”</HubButton>
          <HubButton size="sm" disabled={busy !== null} onClick={() => void useRecorder.getState().forget(info)}>Discard</HubButton>
        </div>
      ))}
      {problem && <Callout tone="danger">{problem}</Callout>}
    </Panel>
  );
}
