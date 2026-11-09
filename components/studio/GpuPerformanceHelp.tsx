"use client";

import { useState } from "react";
import { Check, Copy, Cpu, ExternalLink, Gauge } from "lucide-react";
import type { GPUKind } from "@/hooks/use-gpu-adapter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

function CopyCommand({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  return <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2.5">
    <code className="min-w-0 flex-1 select-all break-all font-mono text-xs text-foreground">{value}</code>
    <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={copied ? "Copied" : `Copy ${value}`} onClick={() => { void navigator.clipboard.writeText(value).then(() => { setCopied(true); setFailed(false); }, () => setFailed(true)); }}>{copied ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5" />}</Button>
    {failed && <span role="status" className="text-xs text-muted-foreground">Select and copy the text.</span>}
  </div>;
}

export function GpuPerformanceHelp({ kind, backend, deviceName, notice = false }: { kind?: GPUKind; backend?: string | null; deviceName?: string; notice?: boolean }) {
  const [platform, setPlatform] = useState("windows");
  const reduced = kind === "integrated" || kind === "software" || backend === "cpu" || backend === "wasm";
  const summary = kind === "integrated" ? "Your browser appears to be using integrated graphics." : kind === "software" || backend === "cpu" || backend === "wasm" ? "This run is using software or CPU compute." : "Choose the GPU your browser uses.";
  return <Dialog>
    {notice && reduced ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-primary/5 p-3">
      <div className="flex min-w-0 items-start gap-2"><Cpu className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><p className="text-xs leading-relaxed">{summary}<span className="block text-muted-foreground">A dedicated GPU, when available, can improve training performance.</span></p></div>
      <DialogTrigger asChild><Button variant="outline" size="sm" className="h-8 text-xs">Improve GPU performance</Button></DialogTrigger>
    </div> : <DialogTrigger asChild><Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs sm:px-3" title="GPU performance help" aria-label="GPU performance help"><Gauge className="h-4 w-4" /><span className="hidden sm:inline">GPU help</span></Button></DialogTrigger>}
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <div className="mb-2 grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><Gauge className="h-5 w-5" /></div>
        <DialogTitle className="font-display text-xl tracking-tight">Give Studio more GPU power</DialogTitle>
        <DialogDescription className="leading-relaxed">DLWAY requests high performance where supported. Your browser, operating system and drivers decide which GPU is available.</DialogDescription>
      </DialogHeader>
      {(kind || backend) && <div className="rounded-lg bg-muted p-3 text-xs leading-relaxed"><span className="font-medium">Current reading</span><p className="mt-1 break-words text-muted-foreground">{deviceName || (kind === "unknown" ? "Adapter not identified" : kind ? `${kind} adapter (best effort)` : "Adapter not checked")}{backend ? ` · backend: ${backend}` : ""}. Adapter detection does not confirm the device used by every workload.</p></div>}
      <label className="flex items-center justify-between gap-3 text-sm">Your operating system<select value={platform} onChange={event => setPlatform(event.target.value)} className="rounded-md border border-input bg-background px-3 py-1.5 text-xs"><option value="windows">Windows</option><option value="macos">macOS</option><option value="linux">Linux / other</option></select></label>
      <ol className="list-decimal space-y-4 pl-5 text-sm marker:text-muted-foreground">
        <li className="pl-1"><p className="font-medium">Enable browser graphics acceleration</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">In Chrome or Edge, open Settings → System and enable graphics acceleration, then relaunch the browser.</p></li>
        <li className="pl-1"><p className="font-medium">{platform === "windows" ? "Set your browser to High performance" : platform === "macos" ? "Check power and display settings" : "Check your graphics driver and GPU selection"}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{platform === "windows" ? "Open Windows Settings → System → Display → Graphics. Add Chrome or Edge, choose Options → High performance, and save. This needs a dedicated GPU installed." : platform === "macos" ? "On Macs with switchable graphics, check your model’s Energy or Battery settings. Apple silicon uses a unified GPU; a separate dedicated GPU may not be available." : "Use your distribution’s graphics settings or GPU vendor tools to select the browser’s GPU, and install a driver that supports your browser’s graphics backend."}</p></li>
        {platform === "windows" && <li className="pl-1 space-y-2"><p className="font-medium">Try a dedicated Chrome launch</p><p className="text-xs leading-relaxed text-muted-foreground">Save your work, fully quit Chrome including background processes, press Win + R, and run:</p><CopyCommand value="chrome.exe --force_high_performance_gpu" /><p className="text-xs leading-relaxed text-muted-foreground">Reopen DLWAY. An already running Chrome process may ignore the flag. For repeat launches, append the flag after the quoted chrome.exe path in your shortcut’s Target field.</p></li>}
        <li className="pl-1 space-y-2"><p className="font-medium">Verify after restarting</p><p className="text-xs leading-relaxed text-muted-foreground">Open the browser’s GPU diagnostics, check hardware acceleration, then reopen Studio and run again. If acceleration remains unavailable, update your graphics driver.</p><CopyCommand value="chrome://gpu" /></li>
      </ol>
      <p className="text-xs leading-relaxed text-muted-foreground">GPU selection is a preference, not a guarantee. You can also use Studio’s remote compute options when local hardware is limited.</p>
      <a href="https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-primary underline-offset-4 hover:underline">Chrome’s GPU troubleshooting guide<ExternalLink className="h-3 w-3" /></a>
    </DialogContent>
  </Dialog>;
}
