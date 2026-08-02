import { useEffect, useState, useRef } from "react";
import { Progress } from "@/components/ui/progress";
import type { ResourceStats } from "@/hooks/use-tfjs";
import type { TFJSStatus } from "@/hooks/use-tfjs";
import type { ModelEstimate } from "@/components/studio/builder/resourceEstimator";
import { useGPUAdapter } from "@/hooks/use-gpu-adapter";
import { Cpu, HardDrive, Activity, Layers, MemoryStick, MonitorSpeaker, Gauge, AlertTriangle } from "lucide-react";
import { LineChart, Line, ResponsiveContainer, YAxis } from "recharts";
import { toast } from "sonner";

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

function getColorClass(pct: number): string {
  if (pct >= 85) return "text-red-400";
  if (pct >= 60) return "text-warning";
  return "text-success";
}

function getProgressColor(pct: number): string {
  if (pct >= 85) return "[&>div]:bg-red-400";
  if (pct >= 60) return "[&>div]:bg-warning";
  return "[&>div]:bg-success";
}

function getSparklineColor(pct: number): string {
  if (pct >= 85) return "#f87171";
  if (pct >= 60) return "#facc15";
  return "#4ade80";
}

interface JSHeapInfo {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

function getJSHeapInfo(): JSHeapInfo | null {
  const perf = performance as unknown as { memory?: JSHeapInfo };
  if (perf.memory) {
    return {
      usedJSHeapSize: perf.memory.usedJSHeapSize,
      totalJSHeapSize: perf.memory.totalJSHeapSize,
      jsHeapSizeLimit: perf.memory.jsHeapSizeLimit,
    };
  }
  return null;
}

interface HistoryPoint {
  t: number;
  heap: number;
  gpu: number;
}

// ─── Sparkline sub-component ────────────────────────────────────────────────

function Sparkline({ data, dataKey, color, label }: { data: HistoryPoint[]; dataKey: "heap" | "gpu"; color: string; label: string }) {
  if (data.length < 2) return null;
  return (
    <div className="pl-5 mt-1">
      <span className="text-[9px] text-muted-foreground/60 uppercase tracking-wider">{label} (60s)</span>
      <div className="h-8 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <YAxis domain={[0, 100]} hide />
            <Line type="monotone" dataKey={dataKey} stroke={color} strokeWidth={1.5} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ─── Main Component ─────────────────────────────────────────────────────────

export function ResourceMonitor({
  resourceStats,
  tfjsStatus,
  modelEstimate,
}: {
  resourceStats: ResourceStats | null;
  tfjsStatus: TFJSStatus;
  modelEstimate?: ModelEstimate | null;
}) {
  const [heapInfo, setHeapInfo] = useState<JSHeapInfo | null>(null);
  const { info: gpuAdapterInfo, kind: gpuKind, warning: gpuWarning, checked: gpuChecked, check: queryGPUAdapter } = useGPUAdapter();
  const [renderTick, setRenderTick] = useState(0);
  const cpuCores = navigator.hardwareConcurrency || 0;
  const isRunning = tfjsStatus === "running";
  const warnedRef = useRef(false);

  // Rolling history (ref to avoid re-renders every second)
  const historyRef = useRef<HistoryPoint[]>([]);
  // Read inside the interval below via ref rather than as an effect
  // dependency — see the comment on that effect for why.
  const resourceStatsRef = useRef(resourceStats);
  resourceStatsRef.current = resourceStats;

  // Single 1Hz tick drives both the heap-info state and the rolling
  // history. These used to be two separate setInterval effects, and the
  // history one listed [heapInfo, resourceStats] as dependencies — since
  // heapInfo itself changes every ~1s (and resourceStats can change many
  // times a second during active training), that effect was tearing down
  // and recreating its setInterval on almost every tick instead of running
  // on a steady cadence. One interval with no dependencies (reading current
  // values via refs) fixes both the churn and the resulting irregular
  // history sampling.
  useEffect(() => {
    const tick = () => {
      const heap = getJSHeapInfo();
      setHeapInfo(heap);
      const heapPct = heap ? Math.round((heap.usedJSHeapSize / heap.jsHeapSizeLimit) * 100) : 0;
      const stats = resourceStatsRef.current;
      const gpuAllocated = stats?.numBytesInGPUAllocated || 0;
      const gpuUsed = stats?.numBytesInGPU || 0;
      const gpu = gpuAllocated > 0 ? Math.round((gpuUsed / gpuAllocated) * 100) : 0;
      historyRef.current = [...historyRef.current.slice(-59), { t: Date.now(), heap: heapPct, gpu }];
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // Re-render sparklines every 5s
  useEffect(() => {
    const id = setInterval(() => setRenderTick(t => t + 1), 5000);
    return () => clearInterval(id);
  }, []);

  // Runtime threshold warning: if GPU > 90% or Heap > 85% during training, warn once
  useEffect(() => {
    if (!isRunning) { warnedRef.current = false; return; }
    if (warnedRef.current) return;
    const heapPctNow = heapInfo ? Math.round((heapInfo.usedJSHeapSize / heapInfo.jsHeapSizeLimit) * 100) : 0;
    const gpuAllocNow = resourceStats?.numBytesInGPUAllocated || 0;
    const gpuUsedNow = resourceStats?.numBytesInGPU || 0;
    const gpuPctNow = gpuAllocNow > 0 ? Math.round((gpuUsedNow / gpuAllocNow) * 100) : 0;
    if (heapPctNow > 85 || gpuPctNow > 90) {
      warnedRef.current = true;
      toast.warning(
        `High resource usage during training: ${heapPctNow > 85 ? `Heap ${heapPctNow}%` : ""}${heapPctNow > 85 && gpuPctNow > 90 ? " / " : ""}${gpuPctNow > 90 ? `GPU ${gpuPctNow}%` : ""}. Consider stopping training.`,
        { duration: 8000 }
      );
    }
  }, [isRunning, heapInfo, resourceStats]);

  // Try querying GPU adapter when backend is webgpu
  useEffect(() => {
    if (resourceStats?.backend === "webgpu" && !gpuChecked) {
      queryGPUAdapter();
    }
  }, [resourceStats?.backend, gpuChecked, queryGPUAdapter]);

  const heapPct = heapInfo ? Math.round((heapInfo.usedJSHeapSize / heapInfo.jsHeapSizeLimit) * 100) : 0;
  const gpuAllocated = resourceStats?.numBytesInGPUAllocated || 0;
  const gpuUsed = resourceStats?.numBytesInGPU || 0;
  const gpuFree = resourceStats?.numBytesInGPUFree || 0;
  const gpuPct = gpuAllocated > 0 ? Math.round((gpuUsed / gpuAllocated) * 100) : 0;

  // Snapshot for sparkline rendering (use renderTick to trigger)
  const sparklineData = historyRef.current;
  void renderTick; // consumed for reactivity

  return (
    <div className="flex-1 overflow-auto p-4 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold text-foreground uppercase tracking-wider">Resources</span>
        </div>
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${isRunning ? "bg-success animate-pulse" : "bg-muted-foreground/40"}`} />
          <span className="text-[10px] text-muted-foreground">
            {isRunning ? "Live · 1s" : "Paused"}
          </span>
        </div>
      </div>

      {/* CPU / JS Heap */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-[11px] font-medium text-foreground">System</span>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs pl-5">
          <span className="text-muted-foreground">CPU Cores</span>
          <span className="text-foreground font-mono">{cpuCores}</span>
        </div>
        {heapInfo ? (
          <div className="pl-5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">JS Heap</span>
              <span className={`font-mono ${getColorClass(heapPct)}`}>
                {formatBytes(heapInfo.usedJSHeapSize)} / {formatBytes(heapInfo.jsHeapSizeLimit)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Progress value={heapPct} className={`h-2 flex-1 bg-muted ${getProgressColor(heapPct)}`} />
              <span className={`text-[10px] font-mono w-8 text-right ${getColorClass(heapPct)}`}>{heapPct}%</span>
            </div>
            <Sparkline data={sparklineData} dataKey="heap" color={getSparklineColor(heapPct)} label="Heap History" />
          </div>
        ) : (
          <div className="pl-5 text-[10px] text-muted-foreground/50 italic">
            JS Heap info not available (Chrome only)
          </div>
        )}
      </div>

      {/* GPU Memory */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <HardDrive className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-[11px] font-medium text-foreground">
            GPU Memory{resourceStats?.backend ? ` (${resourceStats.backend})` : ""}
          </span>
        </div>
        {resourceStats ? (
          <>
            <div className="grid grid-cols-3 gap-x-4 gap-y-1 text-xs pl-5">
              <div>
                <div className="text-muted-foreground text-[10px]">Allocated</div>
                <div className="font-mono text-foreground">{formatBytes(gpuAllocated)}</div>
              </div>
              <div>
                <div className="text-muted-foreground text-[10px]">In Use</div>
                <div className="font-mono text-foreground">{formatBytes(gpuUsed)}</div>
              </div>
              <div>
                <div className="text-muted-foreground text-[10px]">Free</div>
                <div className="font-mono text-foreground">{formatBytes(gpuFree)}</div>
              </div>
            </div>
            <div className="pl-5 space-y-1.5">
              <div className="flex items-center gap-2">
                <Progress value={gpuPct} className={`h-2 flex-1 bg-muted ${getProgressColor(gpuPct)}`} />
                <span className={`text-[10px] font-mono w-8 text-right ${getColorClass(gpuPct)}`}>{gpuPct}%</span>
              </div>
              <Sparkline data={sparklineData} dataKey="gpu" color={getSparklineColor(gpuPct)} label="GPU History" />
            </div>
          </>
        ) : (
          <div className="pl-5 text-[10px] text-muted-foreground/50 italic">
            No GPU data yet — run a training script to see stats
          </div>
        )}
      </div>

      {/* Tensors */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Layers className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-[11px] font-medium text-foreground">Tensors</span>
        </div>
        {resourceStats ? (
          <div className="grid grid-cols-3 gap-x-4 gap-y-1 text-xs pl-5">
            <div>
              <div className="text-muted-foreground text-[10px]">Count</div>
              <div className="font-mono text-foreground">{resourceStats.numTensors}</div>
            </div>
            <div>
              <div className="text-muted-foreground text-[10px]">Data Buffers</div>
              <div className="font-mono text-foreground">{resourceStats.numDataBuffers}</div>
            </div>
            <div>
              <div className="text-muted-foreground text-[10px]">Total Bytes</div>
              <div className="font-mono text-foreground">{formatBytes(resourceStats.numBytes)}</div>
            </div>
          </div>
        ) : (
          <div className="pl-5 text-[10px] text-muted-foreground/50 italic">
            No tensor data yet
          </div>
        )}
      </div>

      {/* Backend Info */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <MemoryStick className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-[11px] font-medium text-foreground">Runtime</span>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs pl-5">
          <span className="text-muted-foreground">Backend</span>
          <span className="font-mono text-foreground">{resourceStats?.backend || "—"}</span>
          <span className="text-muted-foreground">TF.js</span>
          <span className="font-mono text-foreground">v4.22.0</span>
          {resourceStats?.unreliable && (
            <>
              <span className="text-muted-foreground">Note</span>
              <span className="text-warning text-[10px]">Memory reporting may be unreliable</span>
            </>
          )}
        </div>
      </div>

      {/* Model Requirements */}
      {modelEstimate && modelEstimate.totalParams > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-[11px] font-medium text-foreground">Model Requirements</span>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs pl-5">
            <span className="text-muted-foreground">Parameters</span>
            <span className="font-mono text-foreground">{modelEstimate.totalParams.toLocaleString()}</span>
            <span className="text-muted-foreground">Est. VRAM</span>
            <span className="font-mono text-foreground">{formatBytes(modelEstimate.estimatedVRAMBytes)}</span>
          </div>
          {/* Comparison bar: estimated vs available */}
          {heapInfo && (
            <div className="pl-5 space-y-1.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-muted-foreground">Model vs. Available Memory</span>
              </div>
              <div className="relative h-3 w-full bg-muted rounded-full overflow-hidden">
                {/* Available memory bar */}
                <div className="absolute inset-0 bg-muted rounded-full" />
                {/* Estimated usage */}
                <div
                  className={`absolute left-0 top-0 h-full rounded-full transition-all ${
                    modelEstimate.estimatedVRAMBytes / heapInfo.jsHeapSizeLimit > 0.8
                      ? "bg-red-400"
                      : modelEstimate.estimatedVRAMBytes / heapInfo.jsHeapSizeLimit > 0.5
                      ? "bg-warning"
                      : "bg-success"
                  }`}
                  style={{
                    width: `${Math.min(100, (modelEstimate.estimatedVRAMBytes / heapInfo.jsHeapSizeLimit) * 100)}%`
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[9px] text-muted-foreground/60">
                <span>{formatBytes(modelEstimate.estimatedVRAMBytes)} needed</span>
                <span>{formatBytes(heapInfo.jsHeapSizeLimit)} available</span>
              </div>
            </div>
          )}
          {modelEstimate.warnings.length > 0 && (
            <div className="pl-5 space-y-1">
              {modelEstimate.warnings.map((w, i) => (
                <p key={i} className="text-[10px] text-warning">⚠ {w}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* WebGPU Adapter Info */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <MonitorSpeaker className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-[11px] font-medium text-foreground">GPU Adapter</span>
        </div>
        {gpuAdapterInfo ? (
          <>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs pl-5">
              <span className="text-muted-foreground">Type</span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded w-fit ${
                  gpuKind === "dedicated"
                    ? "bg-success/10 text-success"
                    : gpuKind === "integrated"
                      ? "bg-warning/10 text-warning"
                      : gpuKind === "software"
                        ? "bg-red-400/10 text-red-400"
                        : "bg-muted text-muted-foreground"
                }`}
              >
                {gpuKind === "dedicated"
                  ? "Dedicated GPU"
                  : gpuKind === "integrated"
                    ? "Integrated GPU"
                    : gpuKind === "software"
                      ? "Software / Fallback"
                      : "Unknown"}
              </span>
              <span className="text-muted-foreground">Vendor</span>
              <span className="font-mono text-foreground">{gpuAdapterInfo.vendor}</span>
              <span className="text-muted-foreground">Architecture</span>
              <span className="font-mono text-foreground">{gpuAdapterInfo.architecture}</span>
              <span className="text-muted-foreground">Description</span>
              <span className="font-mono text-foreground text-[10px]">{gpuAdapterInfo.description}</span>
            </div>
            {gpuWarning && (
              <div className="pl-5 flex items-start gap-1.5">
                <AlertTriangle className="h-3 w-3 text-warning shrink-0 mt-0.5" />
                <p className="text-[10px] text-warning leading-relaxed">{gpuWarning}</p>
              </div>
            )}
          </>
        ) : (
          <div className="pl-5 text-[10px] text-muted-foreground/50 italic">
            {gpuChecked ? "WebGPU adapter not available" : "Waiting for WebGPU backend…"}
          </div>
        )}
      </div>
    </div>
  );
}
