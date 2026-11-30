"use client";

// The recorder's place in the Studio: mounted once, so a recording goes on while the student opens PrepFlow or the Model Builder.
// It shows the setup form, the live view, the "saved" summary and, when the live view is closed, a red button at the bottom left
// that brings it back. It also offers to recover a recording a closed tab left behind.

import { useEffect } from "react";
import { toast } from "sonner";
import { Square } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { requestOpenView } from "@/lib/studioNavigation";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { useRecorder } from "@/lib/dataHub/streaming/recorderService";
import { useLabs } from "@/lib/studio/labs";
import { Callout, HubButton } from "@/components/studio/datahub/ui/hub";
import { RecorderScreen } from "./RecorderScreen";
import { SetupForm } from "./SetupForm";

function Saved() {
  const { saved, message } = useRecorder();
  if (!saved) return null;
  const openIn = (view: "data" | "prepflow") => {
    useDatasetStore.getState().setActive(saved.datasetId);
    requestOpenView(view === "data" ? { view: "data", target: { datasetId: saved.datasetId } } : { view: "prepflow" });
    useRecorder.getState().dismiss();
  };
  return (
    <div className="flex flex-col gap-3">
      <Callout tone="success" icon="✓">
        Saved <b>{saved.rows.toLocaleString()}</b> samples as {saved.sessionCount ? `${saved.sessionCount} sessions` : "session"} <b>{saved.session}</b> {saved.appended ? <>in <b>{saved.datasetName}</b> (now {saved.totalRows.toLocaleString()} samples in all)</> : <>in the new dataset <b>{saved.datasetName}</b></>}.
        {saved.otherDatasets && saved.otherDatasets.length > 0 && <> The other board{saved.otherDatasets.length === 1 ? " is" : "s are"} in <b>{saved.otherDatasets.join(", ")}</b>.</>}
      </Callout>
      {message && <Callout tone="warn">{message}</Callout>}
      <p className="text-[12px] leading-relaxed text-muted-foreground">
        The table has one row per sample: the <b>session</b>, the sample number <b>seq</b>, the time <b>t</b> in seconds, and a column for each thing the board printed. Signal steps work on one session at a time, so a filter never runs across two recordings.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <HubButton variant="gradient" onClick={() => { useLabs.getState().openSignal(saved.datasetId); useRecorder.getState().dismiss(); }}>Look at it in the Signal Lab</HubButton>
        <HubButton onClick={() => openIn("prepflow")}>Process it in PrepFlow</HubButton>
        <HubButton onClick={() => openIn("data")}>Open in Data Hub</HubButton>
        <HubButton onClick={() => { useRecorder.getState().dismiss(); useRecorder.getState().openSetup(); }}>Record another session</HubButton>
      </div>
    </div>
  );
}

export function RecorderHost({ projectId }: { projectId: string }) {
  const { phase, screenOpen, setupOpen, stats, message, boards } = useRecorder();

  // Offer to rescue a recording a closed tab left behind, once per project.
  useEffect(() => {
    let alive = true;
    void useRecorder.getState().refreshRecoverable(projectId).then(() => {
      if (!alive) return;
      const left = useRecorder.getState().recoverable;
      if (left.length > 0 && useRecorder.getState().phase === "idle") {
        toast.info(`${left.length} sensor recording${left.length === 1 ? "" : "s"} left behind by a closed tab can be saved.`, {
          id: "recorder-recover",
          duration: 15000,
          action: { label: "Recover", onClick: () => useRecorder.getState().openSetup() },
        });
      }
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  const view: "live" | "saving" | "saved" | "error" | "setup" | null =
    phase === "recording" ? (screenOpen ? "live" : null)
    : phase === "saving" ? "saving"
    : phase === "saved" ? "saved"
    : phase === "error" ? "error"
    : setupOpen ? "setup"
    : null;

  const close = () => {
    const recorder = useRecorder.getState();
    if (view === "live") recorder.closeScreen();
    else if (view === "setup") recorder.closeSetup();
    else if (view === "saved" || view === "error") recorder.dismiss();
  };

  return (
    <>
      {phase === "recording" && !screenOpen && (
        <div className="fixed bottom-4 left-4 z-[60] flex items-center gap-1 rounded-full border border-hub-danger/50 bg-background/95 py-1 pl-3 pr-1 shadow-lg backdrop-blur">
          <button type="button" className="flex items-center gap-2 text-[12px] font-semibold" onClick={() => useRecorder.getState().openScreen()} aria-label="Show the recording">
            <span className="h-2 w-2 animate-pulse rounded-full bg-hub-danger" />
            Recording · {stats ? `${boards.length > 0 ? `${boards.length} boards · ${boards.reduce((sum, b) => sum + b.rows, 0).toLocaleString()}` : stats.rows.toLocaleString()} samples · ${Math.floor(stats.elapsedSeconds / 60)}:${String(Math.floor(stats.elapsedSeconds % 60)).padStart(2, "0")}` : "starting"}
          </button>
          <button type="button" className="ml-1 grid h-6 w-6 place-items-center rounded-full bg-hub-danger text-white" onClick={() => void useRecorder.getState().stop()} aria-label="Stop and save the recording" title="Stop and save">
            <Square className="h-3 w-3" />
          </button>
        </div>
      )}

      <Dialog open={view !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className={view === "live" ? "flex h-[min(88dvh,820px)] max-w-5xl flex-col gap-3" : "max-w-3xl"} onInteractOutside={(e) => view === "live" && e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{view === "live" ? "Recording from a sensor" : view === "saved" ? "Recording saved" : view === "saving" ? "Saving the recording" : "Record from a sensor"}</DialogTitle>
            <DialogDescription>
              {view === "live" ? "Label what is happening as it happens. Close this window any time; the recording keeps going." : view === "saving" ? "Writing the samples into your project…" : view === "saved" ? "The samples are a dataset in this project now." : "Connect a board (or several), or use the simulated one, and watch the readings arrive. Each recording becomes a session in a dataset you can filter, analyse and train from."}
            </DialogDescription>
          </DialogHeader>
          {view === "live" && <RecorderScreen />}
          {view === "saving" && <Callout tone="neutral">Saving {stats?.rows.toLocaleString() ?? ""} samples…</Callout>}
          {view === "saved" && <Saved />}
          {(view === "error" || view === "setup") && (
            <>
              {view === "error" && message && <Callout tone="danger">{message}</Callout>}
              <SetupForm />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
