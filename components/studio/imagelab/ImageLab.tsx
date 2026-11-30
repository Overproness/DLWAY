"use client";
/* eslint-disable @next/next/no-img-element -- the photo previews are local blob URLs, there is nothing to optimise */

// The Image Lab: stack grey, blur, edge detection, thresholds and the rest on a picture and watch the result change as you move the
// sliders; with the camera running, the same stack is applied to every frame, so Canny edges follow your hand live. What is on screen
// is written out as the OpenCV code and as the PrepFlow steps that repeat it on every picture of a table. Photos taken with the
// camera can be saved as an image dataset, ready for the same steps.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, ChevronDown, ChevronUp, Copy, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getActiveProjectId } from "@/lib/project-store";
import { requestOpenView } from "@/lib/studioNavigation";
import { ingestFolderAsDataset } from "@/lib/dataHub/ingestFolderDataset";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { addStepsToFlow } from "@/lib/ml/preprocessing/addStepsToFlow";
import { applyStack, defaultStep, imageFeatures, OPERATIONS, OPERATION_BY_ID, stepProblem, toGray, toOpenCvPython, toRgba, traceShapes, type TracedShapes, type ParamSpec, type Raster, type VisionOp, type VisionStep } from "@/lib/vision";
import { pictureColumnOf, prepFlowStepFor } from "@/lib/vision/prepflowMap";
import { useLabs } from "@/lib/studio/labs";
import { Callout, HubButton, Segmented, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";

type Tab = "preview" | "code" | "prepflow";
type View = "side" | "result" | "overlay";

const MAX_PREVIEW = 640;
const GROUP_ORDER = ["Colour", "Blur", "Edges", "Threshold", "Shapes", "Contrast"] as const;

interface Entry {
  id: number;
  step: VisionStep;
  on: boolean;
}

function toRaster(source: CanvasImageSource, width: number, height: number): Raster {
  const scale = Math.min(1, MAX_PREVIEW / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, channels: 4, data: data.data };
}

function drawRaster(canvas: HTMLCanvasElement | null, raster: Raster | null, over?: Raster | null): void {
  if (!canvas || !raster) return;
  const rgba = toRgba(raster);
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let data = rgba.data;
  if (over && over.width === raster.width && over.height === raster.height) {
    // The result's white pixels painted in red over the original, to see what was found where.
    data = new Uint8ClampedArray(rgba.data);
    const mask = over.channels === 1 ? over.data : null;
    for (let i = 0; i < raster.width * raster.height; i++) {
      const on = mask ? mask[i] > 127 : over.data[i * 4] > 127;
      if (on) {
        data[i * 4] = 255;
        data[i * 4 + 1] = 40;
        data[i * 4 + 2] = 40;
      }
    }
  }
  ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, raster.width, raster.height), 0, 0);
}

/** A made-up scene with coins, a card and some texture, so the lab can be tried with no picture at hand. */
function sampleScene(): Raster {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 320;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const sky = ctx.createLinearGradient(0, 0, 480, 320);
  sky.addColorStop(0, "#9fb4c7");
  sky.addColorStop(1, "#4b5b6b");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 480, 320);
  ctx.fillStyle = "#d9c9a3";
  ctx.fillRect(40, 190, 400, 90);
  const coins: [number, number, number, string][] = [[110, 110, 46, "#e0b43c"], [230, 150, 34, "#c9c9cf"], [340, 95, 40, "#d4a02a"], [400, 190, 28, "#b87333"]];
  for (const [x, y, r, color] of coins) {
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath();
    ctx.ellipse(x + 6, y + r * 0.8, r, r * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.fillStyle = "#2f6f4f";
  ctx.fillRect(60, 235, 120, 56);
  ctx.fillStyle = "#f3f3f3";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("DLWAY", 72, 270);
  const image = ctx.getImageData(0, 0, 480, 320);
  let seed = 12345;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const noise = ((seed >> 8) % 17) - 8;
    image.data[i] = Math.max(0, Math.min(255, image.data[i] + noise));
    image.data[i + 1] = Math.max(0, Math.min(255, image.data[i + 1] + noise));
    image.data[i + 2] = Math.max(0, Math.min(255, image.data[i + 2] + noise));
  }
  return { width: 480, height: 320, channels: 4, data: image.data };
}

function ParamControl({ spec, value, onChange }: { spec: ParamSpec; value: unknown; onChange: (v: unknown) => void }) {
  if (spec.type === "boolean") {
    return (
      <label className="flex items-center gap-2 text-[11.5px]" title={spec.help}>
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /> {spec.label}
      </label>
    );
  }
  if (spec.type === "select") {
    return (
      <label className="flex items-center justify-between gap-2 text-[11.5px]">
        <span className="text-muted-foreground">{spec.label}</span>
        <select className={`${hubSelectClass} max-w-[60%]`} value={String(value)} onChange={(e) => { const option = spec.options!.find((o) => String(o.value) === e.target.value)!; onChange(option.value); }}>
          {spec.options!.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
      </label>
    );
  }
  const n = typeof value === "number" ? value : 0;
  const set = (raw: number) => {
    let v = Number.isFinite(raw) ? raw : 0;
    if (spec.min !== undefined) v = Math.max(spec.min, v);
    if (spec.max !== undefined) v = Math.min(spec.max, v);
    if (spec.odd && Math.round(v) % 2 === 0) v = Math.min(spec.max ?? Infinity, Math.round(v) + 1);
    onChange(spec.odd ? Math.round(v) : v);
  };
  return (
    <label className="flex items-center gap-2 text-[11.5px]">
      <span className="w-32 shrink-0 text-muted-foreground">{spec.label}</span>
      {spec.min !== undefined && spec.max !== undefined && <input className="min-w-0 flex-1" type="range" min={spec.min} max={spec.max} step={spec.step ?? 1} value={n} onChange={(e) => set(Number(e.target.value))} />}
      <input className={`${hubInputClass} !w-16 !py-[2px]`} type="number" value={n} step={spec.step ?? 1} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );
}

function ColorMaskControls({ step, onChange }: { step: Extract<VisionStep, { op: "color_mask" }>; onChange: (s: VisionStep) => void }) {
  const row = (label: string, key: "hue" | "saturation" | "value", max: number) => (
    <div className="flex items-center gap-2 text-[11.5px]">
      <span className="w-20 text-muted-foreground">{label}</span>
      {[0, 1].map((i) => (
        <input key={i} className={`${hubInputClass} !w-16 !py-[2px]`} type="number" min={0} max={max} value={step[key][i]} onChange={(e) => { const next = [...step[key]] as [number, number]; next[i] = Math.min(max, Math.max(0, Number(e.target.value))); onChange({ ...step, [key]: next }); }} aria-label={`${label} ${i === 0 ? "from" : "to"}`} />
      ))}
    </div>
  );
  return <div className="flex flex-col gap-1.5">{row("Hue", "hue", 179)}{row("Saturation", "saturation", 255)}{row("Brightness", "value", 255)}</div>;
}

export function ImageLab() {
  const request = useLabs((s) => s.image);
  const close = useLabs((s) => s.closeImage);
  const [tab, setTab] = useState<Tab>("preview");
  const [view, setView] = useState<View>("side");
  const [source, setSource] = useState<Raster | null>(null);
  const [entries, setEntries] = useState<Entry[]>([
    { id: 1, step: defaultStep("grayscale"), on: true },
    { id: 2, step: defaultStep("gaussian_blur"), on: true },
    { id: 3, step: defaultStep("canny"), on: true },
  ]);
  const nextId = useRef(4);
  const [addOp, setAddOp] = useState<VisionOp>("threshold");
  const [error, setError] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const [photos, setPhotos] = useState<{ blob: Blob; label: string; url: string }[]>([]);
  const [photoLabel, setPhotoLabel] = useState("");
  const [datasetName, setDatasetName] = useState("Camera photos");
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const original = useRef<HTMLCanvasElement | null>(null);
  const resultCanvas = useRef<HTMLCanvasElement | null>(null);
  const resultRef = useRef<Raster | null>(null);
  const [measures, setMeasures] = useState<Record<string, number> | null>(null);
  /** The shapes the last Outlines step traced, measured. Null when the stack has no such step. */
  const [shapes, setShapes] = useState<TracedShapes | null>(null);
  const steps = useMemo(() => entries.filter((e) => e.on).map((e) => e.step), [entries]);
  const stepsRef = useRef(steps);
  const viewRef = useRef(view);
  useEffect(() => {
    stepsRef.current = steps;
    viewRef.current = view;
  });

  const run = useCallback((input: Raster) => {
    const t0 = performance.now();
    try {
      const out = applyStack(input, stepsRef.current);
      resultRef.current = out;
      drawRaster(original.current, input);
      drawRaster(resultCanvas.current, viewRef.current === "overlay" ? input : out, viewRef.current === "overlay" ? out : null);
      setError(null);
      setMeasures(imageFeatures(out, ["mean_intensity", "white_fraction", "object_count", "sharpness"], { minObjectArea: 20 }));
      // The shapes are read from the picture going into the Outlines step, not from the outlines it draws.
      const at = stepsRef.current.findLastIndex((s) => s.op === "contours");
      const traced = stepsRef.current[at];
      setShapes(traced?.op === "contours" ? traceShapes(toGray(applyStack(input, stepsRef.current.slice(0, at))), traced.minArea) : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setMs(Math.round(performance.now() - t0));
  }, []);

  // The picture to work on: the one chosen, or the sample until one is.
  const sample = useMemo(() => (request ? sampleScene() : null), [request]);
  const picture = source ?? sample;

  // A still picture: redraw whenever the stack or the view changes. Drawing is the external system here; the numbers measured on the result are its summary.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- run() draws to canvases and records how long it took and what it measured
    if (picture && !cameraOn && request) run(picture);
  }, [picture, steps, view, cameraOn, request, run]);

  const stopCamera = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setCameraOn(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraProblem(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraProblem("This browser has no camera access here. Use a picture instead.");
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      stream.current = media;
      if (video.current) {
        video.current.srcObject = media;
        await video.current.play();
      }
      setCameraOn(true);
      setTab("preview");
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      setCameraProblem(name === "NotAllowedError" || name === "SecurityError" ? "Access to the camera was refused. Allow it in the address bar and try again." : name === "NotFoundError" ? "No camera was found." : e instanceof Error ? e.message : String(e));
    }
  }, []);

  // The camera: every frame goes through the stack. If the stack is slow the rate drops rather than the page freezing.
  useEffect(() => {
    if (!cameraOn) return;
    let raf = 0;
    let busyUntil = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const v = video.current;
      if (!v || v.readyState < 2 || now < busyUntil) return;
      const started = performance.now();
      run(toRaster(v, v.videoWidth, v.videoHeight));
      busyUntil = now + Math.max(0, (performance.now() - started) * 0.5);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cameraOn, run]);

  // Leaving the screen for good turns the camera off.
  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);

  // Opening the lab on the camera starts it. The camera is the external system, and it needs the lab to be open.
  const wantsCamera = request?.camera === true;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- startCamera reports a refused or missing camera
    if (wantsCamera) void startCamera();
  }, [wantsCamera, startCamera]);

  // Closing the lab turns the camera off and lets go of the photos not yet saved.
  const closeLab = () => {
    stopCamera();
    setPhotos((list) => {
      list.forEach((p) => URL.revokeObjectURL(p.url));
      return [];
    });
    close();
  };

  const choosePicture = async (file: File | undefined) => {
    if (!file) return;
    try {
      stopCamera();
      const bitmap = await createImageBitmap(file);
      setSource(toRaster(bitmap, bitmap.width, bitmap.height));
      bitmap.close();
    } catch {
      setError("That file could not be read as a picture.");
    }
  };

  const takePhoto = () => {
    const v = video.current;
    if (!v || v.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) setPhotos((list) => [...list, { blob, label: photoLabel.trim(), url: URL.createObjectURL(blob) }]);
    }, "image/png");
  };

  const savePhotos = async () => {
    const projectId = getActiveProjectId();
    if (!projectId || photos.length === 0) return;
    setSaving(true);
    setSavedNote(null);
    try {
      const counts = new Map<string, number>();
      const files = photos.map((p) => {
        const folder = (p.label || "photos").replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "photos";
        const n = (counts.get(folder) ?? 0) + 1;
        counts.set(folder, n);
        return { file: new File([p.blob], `photo-${String(n).padStart(4, "0")}.png`, { type: "image/png" }), relativePath: `${folder}/photo-${String(n).padStart(4, "0")}.png` };
      });
      const result = await ingestFolderAsDataset(projectId, datasetName.trim() || "Camera photos", files);
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      setPhotos([]);
      setSavedNote(`Saved ${result.fileCount} photo${result.fileCount === 1 ? "" : "s"} as the image dataset “${datasetName}”. Each label became a folder, which Data Hub reads as the picture's class.`);
      requestOpenView({ view: "data", target: { datasetId: result.datasetId } });
    } catch (e) {
      setSavedNote(`Could not save the photos: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const update = (id: number, step: VisionStep) => setEntries((list) => list.map((e) => (e.id === id ? { ...e, step } : e)));
  const move = (index: number, by: number) => setEntries((list) => {
    const next = [...list];
    const j = index + by;
    if (j < 0 || j >= next.length) return list;
    [next[index], next[j]] = [next[j], next[index]];
    return next;
  });
  const code = toOpenCvPython(steps).join("\n");
  const prepSteps = steps.map((s) => prepFlowStepFor(s));

  // The steps go onto the PrepFlow canvas. When the dataset open in Data Hub has a column of pictures, they start at it and use that column;
  // otherwise they are added loose, for the person to connect and point at their column.
  const sendToPrepFlow = () => {
    const store = useDatasetStore.getState();
    const dataset = store.activeDatasetId ? store.datasets[store.activeDatasetId] : undefined;
    const version = dataset ? store.versions[dataset.currentVersionId] : undefined;
    const column = pictureColumnOf(version?.schema?.columns.map((c) => c.name) ?? []);
    const specs = steps.map((s) => prepFlowStepFor(s, column ?? "image"));
    const added = addStepsToFlow({ datasetId: dataset && column ? dataset.id : null, datasetName: dataset?.name, steps: specs });
    requestOpenView({ view: "prepflow" });
    closeLab();
    const where = dataset && column ? `They start at “${dataset.name}” and use its “${column}” column.` : "They are not connected to a dataset yet: connect them to a table with a column of pictures and choose that column.";
    if (added.refused.length > 0) toast.warning(`${added.nodeIds.length} of ${added.nodeIds.length + added.refused.length} steps were added to PrepFlow`, { description: added.refused.join(" ") });
    else toast.success(`${added.nodeIds.length} step${added.nodeIds.length === 1 ? "" : "s"} added to PrepFlow`, { description: where });
  };

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && closeLab()}>
      <DialogContent className="flex h-[min(92dvh,880px)] max-w-6xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Image Lab</DialogTitle>
          <DialogDescription>Stack steps on a picture or the live camera and watch what each one does. The same steps run on every picture of a table in PrepFlow.</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-1">
            <div className="flex flex-wrap gap-1.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-[5px] text-xs font-semibold hover:bg-foreground/[0.05]">
                <Upload className="h-3 w-3" /> Picture…
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => void choosePicture(e.target.files?.[0])} />
              </label>
              <HubButton onClick={() => { stopCamera(); setSource(null); }}>Sample</HubButton>
              {cameraOn ? <HubButton onClick={stopCamera}><Camera className="h-3 w-3" />Stop camera</HubButton> : <HubButton variant="gradient" onClick={() => void startCamera()}><Camera className="h-3 w-3" />Camera</HubButton>}
            </div>
            {cameraProblem && <Callout tone="warn">{cameraProblem}</Callout>}

            {entries.map((entry, index) => {
              const info = OPERATION_BY_ID[entry.step.op];
              const issue = stepProblem(entry.step);
              return (
                <div key={entry.id} className={`flex flex-col gap-1.5 rounded-[10px] border p-2.5 ${entry.on ? "border-border bg-card/40" : "border-border/60 opacity-60"}`}>
                  <div className="flex items-center gap-1">
                    <label className="flex flex-1 items-center gap-2 text-[12px] font-semibold"><input type="checkbox" checked={entry.on} onChange={(e) => setEntries((list) => list.map((x) => (x.id === entry.id ? { ...x, on: e.target.checked } : x)))} aria-label={`Use ${info.label}`} />{index + 1}. {info.label}</label>
                    <button type="button" className="p-1 text-muted-foreground hover:text-foreground" onClick={() => move(index, -1)} aria-label="Move up"><ChevronUp className="h-3.5 w-3.5" /></button>
                    <button type="button" className="p-1 text-muted-foreground hover:text-foreground" onClick={() => move(index, 1)} aria-label="Move down"><ChevronDown className="h-3.5 w-3.5" /></button>
                    <button type="button" className="p-1 text-muted-foreground hover:text-hub-danger" onClick={() => setEntries((list) => list.filter((x) => x.id !== entry.id))} aria-label="Remove"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                  <p className="text-[11px] leading-snug text-muted-foreground">{info.description}</p>
                  {entry.step.op === "color_mask" ? (
                    <ColorMaskControls step={entry.step} onChange={(s) => update(entry.id, s)} />
                  ) : (
                    info.params.filter((spec) => {
                      const s = entry.step as Record<string, unknown>;
                      if (entry.step.op === "threshold" && spec.key === "value") return s.mode === "binary" || s.mode === "binary_inv";
                      if (entry.step.op === "canny" && (spec.key === "low" || spec.key === "high")) return s.auto !== true;
                      return true;
                    }).map((spec) => <ParamControl key={spec.key} spec={spec} value={(entry.step as Record<string, unknown>)[spec.key]} onChange={(v) => update(entry.id, { ...entry.step, [spec.key]: v } as VisionStep)} />)
                  )}
                  {issue && <p className="text-[11px] text-hub-danger">{issue}</p>}
                </div>
              );
            })}
            <div className="flex items-center gap-1.5">
              <select className={`${hubSelectClass} flex-1`} value={addOp} onChange={(e) => setAddOp(e.target.value as VisionOp)} aria-label="Step to add">
                {GROUP_ORDER.map((group) => <optgroup key={group} label={group}>{OPERATIONS.filter((o) => o.group === group).map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}</optgroup>)}
              </select>
              <HubButton onClick={() => setEntries((list) => [...list, { id: nextId.current++, step: defaultStep(addOp), on: true }])}>Add step</HubButton>
            </div>
          </div>

          <div className="flex min-h-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Segmented<Tab> value={tab} onChange={setTab} options={[{ value: "preview", label: "Picture" }, { value: "code", label: "OpenCV code" }, { value: "prepflow", label: "Same in PrepFlow" }]} />
              {tab === "preview" && <Segmented<View> value={view} onChange={setView} size="sm" options={[{ value: "side", label: "Side by side" }, { value: "result", label: "Result" }, { value: "overlay", label: "Found, in red" }]} />}
              <span className="flex-1" />
              {ms !== null && <span className="font-mono text-[11px] text-muted-foreground">{ms} ms{cameraOn && ms > 0 ? ` · about ${Math.min(60, Math.round(1000 / Math.max(ms, 16)))} frames/s` : ""}{picture && picture.width >= MAX_PREVIEW - 1 ? " · shown at 640 px" : ""}</span>}
            </div>
            {error && <Callout tone="warn">{error}</Callout>}

            {/* The video element stays mounted so the camera can start on a click. */}
            <video ref={video} className="hidden" playsInline muted />
            {tab === "preview" && (
              <div className="flex min-h-[260px] flex-1 flex-col gap-2 overflow-auto">
                <div className={`grid min-h-0 flex-1 gap-2 ${view === "side" ? "sm:grid-cols-2" : "grid-cols-1"}`}>
                  {view === "side" && <div className="flex min-h-0 flex-col gap-1"><span className="text-[11px] text-muted-foreground">Original</span><canvas ref={original} className="max-h-[420px] w-full rounded-lg border border-border bg-black/80 object-contain" /></div>}
                  <div className="flex min-h-0 flex-col gap-1"><span className="text-[11px] text-muted-foreground">{view === "overlay" ? "What the steps found, painted in red on the original" : "Result"}</span><canvas ref={resultCanvas} className="max-h-[420px] w-full rounded-lg border border-border bg-black/80 object-contain" /></div>
                </div>
                {measures && (
                  <div className="flex flex-wrap gap-x-5 gap-y-1 rounded-[10px] border border-border bg-card/40 px-3 py-2 font-mono text-[11px]">
                    <span>brightness <b>{measures.mean_intensity.toFixed(1)}</b></span>
                    <span title="The share of pixels brighter than 127: on an edge map, the edge density">white <b>{(measures.white_fraction * 100).toFixed(1)}%</b></span>
                    <span title="White regions of at least 20 pixels">objects <b>{measures.object_count}</b></span>
                    <span title="Variance of the Laplacian: higher is sharper">sharpness <b>{measures.sharpness.toFixed(0)}</b></span>
                  </div>
                )}
                {shapes && (
                  <div className="rounded-[10px] border border-border bg-card/40 px-3 py-2 text-[11px]">
                    <p className="font-semibold">{shapes.shapes.length} shape{shapes.shapes.length === 1 ? "" : "s"}, {shapes.holes} hole{shapes.holes === 1 ? "" : "s"}{shapes.shapes.length > 6 ? " (the 6 largest below)" : ""}</p>
                    {shapes.shapes.length > 0 && (
                      <table className="mt-1 w-full font-mono tabular-nums">
                        <thead>
                          <tr className="text-left text-muted-foreground"><th className="font-normal">#</th><th className="font-normal">area</th><th className="font-normal">length</th><th className="font-normal">corners</th><th className="font-normal">roundness</th><th className="font-normal">solidity</th><th className="font-normal">holes</th></tr>
                        </thead>
                        <tbody>
                          {shapes.shapes.slice(0, 6).map((shape, i) => (
                            <tr key={i}><td>{i + 1}</td><td>{shape.measures.area.toFixed(0)}</td><td>{shape.measures.perimeter.toFixed(0)}</td><td>{shape.measures.corners}</td><td>{shape.measures.circularity.toFixed(2)}</td><td>{shape.measures.solidity.toFixed(2)}</td><td>{shape.holes}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
                {cameraOn && (
                  <div className="flex flex-col gap-2 rounded-[10px] border border-border bg-card/40 p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input className={`${hubInputClass} !w-40 !py-[3px]`} value={photoLabel} onChange={(e) => setPhotoLabel(e.target.value)} placeholder="Label for the next photos" aria-label="Label" />
                      <HubButton variant="gradient" onClick={takePhoto}><Camera className="h-3 w-3" />Take a photo</HubButton>
                      <span className="text-[11.5px] text-muted-foreground">{photos.length} taken</span>
                    </div>
                    {photos.length > 0 && (
                      <>
                        <div className="flex gap-1.5 overflow-x-auto">{photos.slice(-8).map((p, i) => <img key={p.url + i} src={p.url} alt={p.label || "photo"} className="h-14 rounded border border-border" />)}</div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input className={`${hubInputClass} !w-48 !py-[3px]`} value={datasetName} onChange={(e) => setDatasetName(e.target.value)} aria-label="Dataset name" />
                          <HubButton busy={saving} disabled={saving} onClick={() => void savePhotos()}>Save as an image dataset</HubButton>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {savedNote && <Callout tone={savedNote.startsWith("Could not") ? "danger" : "success"}>{savedNote}</Callout>}
              </div>
            )}
            {tab === "code" && (
              <div className="flex min-h-[260px] flex-1 flex-col gap-2">
                <pre className="flex-1 overflow-auto rounded-[10px] border border-border bg-card/40 p-3 font-mono text-[11.5px] leading-relaxed">{code}</pre>
                <div><HubButton onClick={() => void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}><Copy className="h-3 w-3" />{copied ? "Copied" : "Copy the code"}</HubButton></div>
              </div>
            )}
            {tab === "prepflow" && (
              <div className="flex min-h-[260px] flex-1 flex-col gap-2 overflow-auto">
                <p className="text-[12px] leading-relaxed text-muted-foreground">These PrepFlow steps do what the lab shows, to every picture in a table. They need a table with a column of pictures (a folder of pictures dropped into Data Hub makes one, with the pictures in <b>media_ref</b>). <b>Add to PrepFlow</b> puts them on the canvas one after the other, starting at the dataset open in Data Hub when it has such a column. Each step writes its result over the picture column, so they chain.</p>
                <ol className="flex flex-col gap-2">
                  {prepSteps.map((step, i) => (
                    <li key={i} className="rounded-lg border border-border bg-background/60 p-2.5">
                      <div className="text-[12.5px] font-semibold">{i + 1}. {step.summary}</div>
                      <div className="font-mono text-[10.5px] text-muted-foreground">{step.transformId}</div>
                      <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px]">{JSON.stringify(step.params, null, 1).replace(/[{}"]/g, "").replace(/,\n/g, "\n").trim()}</pre>
                    </li>
                  ))}
                </ol>
                <div><HubButton variant="gradient" onClick={sendToPrepFlow}>Add to PrepFlow</HubButton></div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
