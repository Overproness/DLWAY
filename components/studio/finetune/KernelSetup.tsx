"use client";

// "Run it on a kernel": the card beside the LoRA script. A kernel is a Jupyter or Kaggle server the person attached from the Python runtime
// button; this says whether one is attached, what it is like (GPU, packages, whether it can reach the Hub), where the data goes, and starts the
// run. The run itself then shows on the run screen.

import { RefreshCw, Server } from "lucide-react";
import { HubButton } from "../datahub/ui/hub";
import { Card, Facts, SectionHeader } from "../research/kit";
import type { FineTuneController } from "./useFineTune";

export function KernelRunCard({ ft, onStart, rowCount }: { ft: FineTuneController; onStart: (() => void) | null; rowCount: number | null }) {
  const { kernel } = ft;
  const { preflight } = kernel;
  const blocked = !kernel.ready || ft.running || !onStart;
  const why = ft.running ? "A run is in progress." : !kernel.attached ? null : !kernel.ready ? "The kernel is not ready." : !onStart ? "Finish choosing the model, the data and the columns above." : null;

  return (
    <Card className="space-y-3 p-4">
      <SectionHeader
        title="Run it on a kernel"
        description="DLWAY sends the script and your rows to the Jupyter or Kaggle server you attached, starts the run there as a process of its own, and shows it as it goes. It keeps going if you close this tab, and the adapter comes back into this project when it ends."
        right={
          kernel.attached ? (
            <HubButton size="sm" variant="outline" onClick={() => void kernel.check()} disabled={preflight.state === "checking" || ft.running} title="Look at the kernel again">
              <RefreshCw aria-hidden className="h-3.5 w-3.5" /> Check
            </HubButton>
          ) : undefined
        }
      />
      {!kernel.attached ? (
        <p className="flex items-start gap-2.5 rounded-[10px] border border-dashed border-border px-4 py-4 text-[12.5px] leading-relaxed text-muted-foreground">
          <Server aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            No kernel is attached. Open the <strong className="font-medium text-foreground">Where Python runs</strong> menu at the top of the Studio (it says Browser Python) and choose <strong className="font-medium text-foreground">Add compute…</strong> to attach a Jupyter or Kaggle server. On Kaggle: start a notebook with a GPU and Internet on, then copy its Jupyter Server URL. This card can then start the run there.
          </span>
        </p>
      ) : (
        <>
          {preflight.state === "checking" && <p className="text-[12.5px] text-muted-foreground">Looking at {kernel.label}…</p>}
          {preflight.state === "failed" && <p className="text-[12.5px] text-hub-danger">Could not look at the kernel: {preflight.message}</p>}
          {preflight.state === "ready" && (
            <Facts
              items={[
                { label: "Kernel", value: `${kernel.label} · Python ${preflight.info.python} on ${preflight.info.platform}`, mono: false },
                { label: "GPU", value: preflight.info.gpu ? `${preflight.info.gpu}${preflight.info.gpuMemoryGB ? ` · ${preflight.info.gpuMemoryGB} GB` : ""}` : "none", mono: false },
                {
                  label: "Packages",
                  value:
                    Object.entries(preflight.info.packages)
                      .map(([name, version]) => `${name} ${version ?? "not installed"}`)
                      .join(" · ") + ". What is missing is installed first.",
                  mono: false,
                },
                { label: "Hugging Face", value: preflight.info.internet === null ? "not checked" : preflight.info.internet ? "reachable" : "not reachable", mono: false },
                ...(preflight.info.freeDiskGB !== null ? [{ label: "Disk", value: `${preflight.info.freeDiskGB} GB free`, mono: false }] : []),
              ]}
            />
          )}
          {preflight.state === "ready" &&
            preflight.warnings.map((warning) => (
              <p key={warning} className="flex items-start gap-2 rounded-[9px] border border-hub-warn/40 bg-hub-warn/[0.06] px-3 py-2 text-[12px] leading-snug">
                <span aria-hidden className="mt-[1px] text-hub-warn">!</span>
                <span>{warning}</span>
              </p>
            ))}
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {rowCount !== null ? `${rowCount.toLocaleString()} rows` : "Your rows"} leave this browser for the kernel{kernel.relay ? ", through DLWAY's server (a public Jupyter server is reached through its relay)" : ""}, and stay in a folder there until you remove them. A gated Hugging Face model needs its token set on the kernel itself.
          </p>
          <div className="flex flex-wrap items-center gap-3 border-t border-border/70 pt-3">
            <HubButton variant="gradient" size="md" disabled={blocked} onClick={() => onStart?.()}>
              Send the data and start
            </HubButton>
            {why && <span className="text-[12px] text-muted-foreground">{why}</span>}
          </div>
        </>
      )}
    </Card>
  );
}
