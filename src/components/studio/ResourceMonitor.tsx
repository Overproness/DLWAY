import { useEffect, useState } from "react";
import { Progress } from "@/components/ui/progress";
import type { ResourceStats } from "@/hooks/use-tfjs";
import type { TFJSStatus } from "@/hooks/use-tfjs";
import { Cpu, HardDrive, Activity, Layers, MemoryStick } from "lucide-react";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

function getColorClass(pct: number): string {
  if (pct >= 85) return "text-red-400";
  if (pct >= 60) return "text-yellow-400";
  return "text-green-400";
}

function getProgressColor(pct: number): string {
  if (pct >= 85) return "[&>div]:bg-red-400";
  if (pct >= 60) return "[&>div]:bg-yellow-400";
  return "[&>div]:bg-green-400";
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

export function ResourceMonitor({
  resourceStats,
  tfjsStatus,
}: {
  resourceStats: ResourceStats | null;
  tfjsStatus: TFJSStatus;
}) {
  const [heapInfo, setHeapInfo] = useState<JSHeapInfo | null>(null);
  const cpuCores = navigator.hardwareConcurrency || 0;
  const isRunning = tfjsStatus === "running";

  useEffect(() => {
    const update = () => setHeapInfo(getJSHeapInfo());
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  const heapPct = heapInfo ? Math.round((heapInfo.usedJSHeapSize / heapInfo.jsHeapSizeLimit) * 100) : 0;
  const gpuAllocated = resourceStats?.numBytesInGPUAllocated || 0;
  const gpuUsed = resourceStats?.numBytesInGPU || 0;
  const gpuFree = resourceStats?.numBytesInGPUFree || 0;
  const gpuPct = gpuAllocated > 0 ? Math.round((gpuUsed / gpuAllocated) * 100) : 0;

  return (
    <div className="flex-1 overflow-auto p-4 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold text-foreground uppercase tracking-wider">Resources</span>
        </div>
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${isRunning ? "bg-green-400 animate-pulse" : "bg-muted-foreground/40"}`} />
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
          <span className="font-mono text-foreground">v4.17.0</span>
          {resourceStats?.unreliable && (
            <>
              <span className="text-muted-foreground">Note</span>
              <span className="text-yellow-400 text-[10px]">Memory reporting may be unreliable</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
