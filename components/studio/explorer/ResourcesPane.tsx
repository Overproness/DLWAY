"use client";

// The Resources tab: what a run in this browser has to work with, and what it is using. Memory the
// page holds (Chromium reports it), GPU memory and tensors as TF.js counts them, the GPU the browser
// was given, and what the model in the open file needs, estimated from its code.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { useGPUAdapter } from "@/hooks/use-gpu-adapter";
import type { ResourceStats, TFJSStatus } from "@/hooks/use-tfjs";
import type { ModelEstimate } from "@/components/studio/builder/resourceEstimator";
import { cn } from "@/lib/utils";
import { formatBytes, formatCompact } from "../datahub/ui/format";
import { Callout, Dot, Panel, ProgressBar, Tag } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";
import { GpuPerformanceHelp } from "../GpuPerformanceHelp";

interface HeapInfo {
  used: number;
  limit: number;
}

function readHeap(): HeapInfo | null {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  return memory ? { used: memory.usedJSHeapSize, limit: memory.jsHeapSizeLimit } : null;
}

interface Sample {
  heap: number;
  gpu: number;
}

const HISTORY = 60;
/** The TF.js the worker loads (public/tfjs-worker.js). */
const TFJS_VERSION = "4.22.0";

function percent(used: number, total: number): number {
  return total > 0 ? Math.round((used / total) * 100) : 0;
}

function toneFor(pct: number): "success" | "warn" | "danger" {
  return pct >= 85 ? "danger" : pct >= 60 ? "warn" : "success";
}

/** The last minute of one reading, as a line. */
function Sparkline({ values, tone }: { values: number[]; tone: "success" | "warn" | "danger" }) {
  if (values.length < 2) return <div className="h-8" />;
  const width = 200;
  const height = 30;
  const step = width / (HISTORY - 1);
  const offset = (HISTORY - values.length) * step;
  const d = values.map((value, index) => `${index ? "L" : "M"}${(offset + index * step).toFixed(1)},${(height - (Math.min(100, value) / 100) * (height - 2) - 1).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <path d={d} fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke" className={cn(tone === "danger" ? "stroke-hub-danger" : tone === "warn" ? "stroke-hub-warn" : "stroke-hub-success")} />
    </svg>
  );
}

function Reading({ label, value, mono = true }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 text-[12px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={cn("min-w-0 truncate text-right text-foreground/90", mono && "font-mono text-[11.5px]")}>{value}</span>
    </div>
  );
}

export function ResourcesPane({
  resourceStats,
  tfjsStatus,
  modelEstimate,
  gpu,
}: {
  resourceStats: ResourceStats | null;
  tfjsStatus: TFJSStatus;
  modelEstimate: ModelEstimate | null;
  /** The Explorer's adapter reading, shared with its header. */
  gpu: ReturnType<typeof useGPUAdapter>;
}) {
  const { check: checkAdapter, checked: adapterChecked } = gpu;
  const [heap, setHeap] = useState<HeapInfo | null>(() => readHeap());
  const [history, setHistory] = useState<Sample[]>([]);
  const statsRef = useRef(resourceStats);
  const running = tfjsStatus === "running";
  const warned = useRef(false);

  useEffect(() => {
    statsRef.current = resourceStats;
  }, [resourceStats]);

  // One reading a second, kept for a minute.
  useEffect(() => {
    const tick = () => {
      const next = readHeap();
      setHeap(next);
      const stats = statsRef.current;
      setHistory((current) => [...current.slice(-(HISTORY - 1)), { heap: next ? percent(next.used, next.limit) : 0, gpu: stats ? percent(stats.numBytesInGPU, stats.numBytesInGPUAllocated) : 0 }]);
    };
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  // The adapter is asked about once TF.js runs on WebGPU.
  useEffect(() => {
    if (resourceStats?.backend === "webgpu" && !adapterChecked) void checkAdapter();
  }, [resourceStats?.backend, adapterChecked, checkAdapter]);

  const heapPct = heap ? percent(heap.used, heap.limit) : 0;
  const gpuAllocated = resourceStats?.numBytesInGPUAllocated ?? 0;
  const gpuUsed = resourceStats?.numBytesInGPU ?? 0;
  const gpuPct = percent(gpuUsed, gpuAllocated);

  // A run that fills memory is worth one warning, not one a second.
  useEffect(() => {
    if (!running) {
      warned.current = false;
      return;
    }
    if (warned.current || (heapPct <= 85 && gpuPct <= 90)) return;
    warned.current = true;
    toast.warning(`High memory use while training: ${[heapPct > 85 ? `page memory ${heapPct}%` : "", gpuPct > 90 ? `GPU memory ${gpuPct}%` : ""].filter(Boolean).join(" and ")}. Stopping the run frees it.`, { duration: 8000 });
  }, [running, heapPct, gpuPct]);

  const adapterTone = gpu.kind === "dedicated" ? "success" : gpu.kind === "integrated" ? "warn" : gpu.kind === "software" ? "danger" : "neutral";
  const adapterLabel = gpu.kind === "dedicated" ? "Dedicated GPU" : gpu.kind === "integrated" ? "Integrated GPU" : gpu.kind === "software" ? "Software (no GPU)" : "Unknown";
  const needs = modelEstimate && modelEstimate.totalParams > 0 ? modelEstimate : null;
  const needsPct = needs && heap ? (needs.estimatedVRAMBytes / heap.limit) * 100 : null;

  return (
    <div className="h-full overflow-y-auto px-4 py-3">
      <div className="mb-2.5 flex items-center gap-2">
        <MicroLabel>Resources</MicroLabel>
        <Dot tone={running ? "success" : "neutral"} glow={running} />
        <span className="font-mono text-[10.5px] text-muted-foreground">{running ? "training · read every second" : "read every second"}</span>
      </div>
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
        <Panel className="p-3">
          <div className="mb-2 flex items-baseline justify-between">
            <MicroLabel>Page memory</MicroLabel>
            <span className="font-mono text-[10.5px] text-muted-foreground">{navigator.hardwareConcurrency || "-"} CPU threads</span>
          </div>
          {heap ? (
            <>
              <Reading label="JavaScript heap" value={`${formatBytes(heap.used)} / ${formatBytes(heap.limit)}`} />
              <div className="mt-2 flex items-center gap-2">
                <ProgressBar pct={heapPct} tone={heapPct >= 60 ? "warn" : "success"} className="flex-1" />
                <span className="w-9 text-right font-mono text-[10.5px] tabular-nums text-muted-foreground">{heapPct}%</span>
              </div>
              <Sparkline values={history.map((sample) => sample.heap)} tone={toneFor(heapPct)} />
            </>
          ) : (
            <p className="text-[11.5px] text-muted-foreground">This browser does not report its memory. Chromium-based browsers do.</p>
          )}
        </Panel>

        <Panel className="p-3">
          <div className="mb-2 flex items-baseline justify-between">
            <MicroLabel>GPU memory</MicroLabel>
            <span className="font-mono text-[10.5px] text-muted-foreground">{resourceStats?.backend ?? "no run yet"}</span>
          </div>
          {resourceStats ? (
            <>
              <Reading label="In use" value={formatBytes(gpuUsed)} />
              <Reading label="Allocated" value={formatBytes(gpuAllocated)} />
              <Reading label="Free in the pool" value={formatBytes(resourceStats.numBytesInGPUFree)} />
              <div className="mt-2 flex items-center gap-2">
                <ProgressBar pct={gpuPct} tone={gpuPct >= 60 ? "warn" : "success"} className="flex-1" />
                <span className="w-9 text-right font-mono text-[10.5px] tabular-nums text-muted-foreground">{gpuPct}%</span>
              </div>
              <Sparkline values={history.map((sample) => sample.gpu)} tone={toneFor(gpuPct)} />
            </>
          ) : (
            <p className="text-[11.5px] text-muted-foreground">TF.js reports its GPU memory once a script has run on it.</p>
          )}
        </Panel>

        <Panel className="p-3">
          <MicroLabel className="mb-2 block">Tensors · TF.js</MicroLabel>
          {resourceStats ? (
            <div className="space-y-0.5">
              <Reading label="Tensors" value={resourceStats.numTensors.toLocaleString()} />
              <Reading label="Data buffers" value={resourceStats.numDataBuffers.toLocaleString()} />
              <Reading label="Bytes" value={formatBytes(resourceStats.numBytes)} />
              <Reading label="Backend" value={resourceStats.backend || "-"} />
              <Reading label="TF.js" value={`${TFJS_VERSION} · ${tfjsStatus}`} />
              {resourceStats.unreliable && <p className="pt-1 text-[11px] text-hub-warn">This backend reports memory unreliably.</p>}
            </div>
          ) : (
            <div className="space-y-0.5">
              <Reading label="TF.js" value={`${TFJS_VERSION} · ${tfjsStatus}`} />
              <p className="pt-1 text-[11.5px] text-muted-foreground">Counts appear with the first TF.js run.</p>
            </div>
          )}
        </Panel>

        <Panel className="p-3">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <MicroLabel>GPU adapter</MicroLabel>
            {gpu.info && <Tag tone={adapterTone}>{adapterLabel}</Tag>}
          </div>
          {gpu.info ? (
            <div className="space-y-0.5">
              <Reading label="Vendor" value={gpu.info.vendor} />
              <Reading label="Architecture" value={gpu.info.architecture} />
              <Reading label="Device" value={gpu.info.description} />
            </div>
          ) : (
            <p className="text-[11.5px] text-muted-foreground">{gpu.checked ? "This browser offers no WebGPU adapter; TF.js uses WebGL or the CPU." : "Asked for once TF.js runs on WebGPU."}</p>
          )}
          {gpu.warning && (
            <Callout tone="warn" className="mt-2 py-1.5">
              <span className="text-[11.5px]">{gpu.warning}</span>
            </Callout>
          )}
          <GpuPerformanceHelp kind={gpu.kind} backend={resourceStats?.backend} deviceName={gpu.info?.description} notice />
        </Panel>

        <Panel className={cn("p-3", needs?.warnings.length ? "border-hub-warn/40" : undefined)}>
          <MicroLabel className="mb-2 block">The open file&apos;s model</MicroLabel>
          {needs ? (
            <>
              <Reading label="Parameters" value={`${formatCompact(needs.totalParams)} (${needs.totalParams.toLocaleString()})`} />
              <Reading label="Training memory, estimated" value={`~${formatBytes(needs.estimatedVRAMBytes)}`} />
              {needsPct !== null && heap && (
                <div className="mt-2">
                  <ProgressBar pct={Math.max(1.5, Math.min(100, needsPct))} tone={needsPct > 50 ? "warn" : "success"} />
                  <p className="mt-1 font-mono text-[10.5px] text-muted-foreground">
                    {formatBytes(needs.estimatedVRAMBytes)} of the page&apos;s {formatBytes(heap.limit)}
                  </p>
                </div>
              )}
              {needs.warnings.map((warning, index) => (
                <p key={index} className="mt-1.5 text-[11.5px] leading-snug text-hub-warn">
                  {warning}
                </p>
              ))}
            </>
          ) : (
            <p className="text-[11.5px] text-muted-foreground">A TensorFlow.js model in the open file is sized from its layers here, before it runs.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
