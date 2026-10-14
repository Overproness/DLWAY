import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/* Product snippets shown beside each chapter of the landing page
   (design/3d-scroll-prototype). Purely presentational. */

const CARD = "landing-card mb-5 max-w-[27rem] overflow-hidden rounded-2xl border border-border";
const ROW = "landing-snippet-row flex items-baseline gap-2.5 px-4 py-[7px] font-mono text-[12.5px]";

function CardHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="landing-card-head flex items-center justify-between gap-3 border-b border-border px-4 py-[11px] font-mono text-xs text-muted-foreground">
      <span>{title}</span>
      {children}
    </div>
  );
}

function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("landing-card-tag shrink-0 whitespace-nowrap rounded-full bg-primary/12 px-[9px] py-[3px] text-[11px] text-primary", className)}>{children}</span>;
}

export function Chips({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item} className="landing-chip rounded-full border border-border px-3.5 py-2 text-[13px] font-medium backdrop-blur-[8px]">
          {item}
        </li>
      ))}
    </ul>
  );
}

const PIPELINE = [
  ["DropDuplicates", "subset: all"],
  ["ImputeNumeric", "strategy: median"],
  ["StandardScaler", "with_mean: true"],
  ["OneHotEncoder", "min_freq: 0.01"],
  ["TrainTestSplit", "0.8 / 0.2"],
];

export function PipelineCard() {
  return (
    <div className={CARD}>
      <CardHead title="pipeline.yaml">
        <Tag>7 steps</Tag>
      </CardHead>
      <ol className="py-1.5">
        {PIPELINE.map(([name, arg], i) => (
          <li key={name} className={ROW}>
            <span className="shrink-0 text-[11px] text-muted-foreground/60">{String(i + 1).padStart(2, "0")}</span>
            <b className="shrink-0 font-medium text-foreground">{name}</b>
            <span className="text-[11.5px] text-muted-foreground">{arg}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const SPEC = [
  ["Conv2D", "64 × 3×3", "32×32×64"],
  ["BatchNorm", "-", "32×32×64"],
  ["MaxPool2D", "2×2", "16×16×64"],
  ["Dense", "256, relu", "256"],
  ["Dense", "10, softmax", "10"],
];

export function SpecCard() {
  return (
    <div className={CARD}>
      <CardHead title="model.summary()">
        <Tag>4.2M params</Tag>
      </CardHead>
      <ul className="py-1.5">
        {SPEC.map(([layer, config, shape], i) => (
          <li key={i} className={ROW}>
            <b className="shrink-0 font-medium text-foreground">{layer}</b>
            <span className="text-[11.5px] text-muted-foreground">{config}</span>
            <em className="ml-auto text-[11.5px] not-italic text-primary">{shape}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Readout for a training run `progress` (0–1) of the way through: reaches 40/40 at 1. */
export function trainingReadout(progress: number) {
  const p = Math.min(1, Math.max(0, progress));
  return {
    epoch: `${String(Math.round(p * 40)).padStart(2, "0")} / 40`,
    loss: (0.148 + 2.253 * Math.exp(-3.3 * p)).toFixed(3),
    acc: `${(94.1 * Math.pow(p, 0.55)).toFixed(1)}%`,
    dashOffset: String(320 - p * 320),
  };
}

const METRICS = [
  { key: "epoch", label: "epoch" },
  { key: "loss", label: "loss" },
  { key: "acc", label: "val acc" },
] as const;

/** Values are written imperatively by the landing loop through the `data-metric` hooks. */
export function MetricsCard() {
  const initial = trainingReadout(0);
  return (
    <div className={CARD}>
      <CardHead title="run / resnet-cifar-42">
        <Tag className="inline-flex items-center gap-1.5">
          <i className="h-1.5 w-1.5 rounded-full bg-accent animate-[landing-blink_1.4s_ease-in-out_infinite] motion-reduce:animate-none" />
          training
        </Tag>
      </CardHead>
      <div className="grid grid-cols-3 gap-px border-b border-border bg-border">
        {METRICS.map((m) => (
          <div key={m.key} className="landing-metric landing-solid px-4 py-[13px]">
            <span className="mb-[5px] block text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">{m.label}</span>
            <output data-metric={m.key} className="font-mono text-base font-medium tabular-nums">
              {initial[m.key]}
            </output>
          </div>
        ))}
      </div>
      <svg className="block h-16 w-full py-2" viewBox="0 0 240 64" preserveAspectRatio="none" aria-hidden="true">
        <path className="stroke-border" fill="none" strokeWidth={1} d="M0,16 H240 M0,32 H240 M0,48 H240" />
        <path
          data-metric="spark"
          className="stroke-primary"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray={320}
          strokeDashoffset={initial.dashOffset}
          vectorEffect="non-scaling-stroke"
          d="M0,6 C24,9 34,26 54,33 C74,40 90,42 110,45 C132,48 150,51 172,53 C196,55 216,57 240,58"
        />
      </svg>
    </div>
  );
}

export function EndpointCard() {
  return (
    <div className="landing-card mb-5 max-w-[30rem] rounded-2xl border border-border px-4 py-[15px]">
      <code className="break-all font-mono text-[12.5px] text-muted-foreground">
        <b className="font-medium text-accent">POST</b> http://localhost:8080/v1/resnet-cifar-42/predict
      </code>
    </div>
  );
}
