"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export interface FineTuneMetricPoint {
  epoch: number;
  totalEpochs: number;
  loss: number;
  accuracy?: number;
  valLoss?: number;
  valAccuracy?: number;
}

interface InBrowserTrainDashboardProps {
  points: FineTuneMetricPoint[];
  status: "idle" | "running" | "done" | "error";
  errorMessage?: string | null;
}

export function InBrowserTrainDashboard({ points, status, errorMessage }: InBrowserTrainDashboardProps) {
  const latest = points[points.length - 1];
  const totalEpochs = latest?.totalEpochs;

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-studio-border p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold">Training progress</span>
        <span className="text-[11px] text-muted-foreground">
          {status === "idle" && "Not started"}
          {status === "running" && latest && `Epoch ${latest.epoch}/${totalEpochs}`}
          {status === "done" && "Complete"}
          {status === "error" && "Failed"}
        </span>
      </div>
      {status === "error" && errorMessage && (
        <p className="text-[11px] text-destructive">{errorMessage}</p>
      )}
      <div className="h-52 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
            <XAxis dataKey="epoch" fontSize={10} tickLine={false} />
            <YAxis fontSize={10} tickLine={false} />
            <Tooltip contentStyle={{ fontSize: 11 }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line type="monotone" dataKey="loss" name="Loss" stroke="#f87171" dot={false} isAnimationActive={false} />
            {points.some((p) => p.valLoss != null) && (
              <Line type="monotone" dataKey="valLoss" name="Val Loss" stroke="#fb923c" dot={false} isAnimationActive={false} />
            )}
            {points.some((p) => p.accuracy != null) && (
              <Line type="monotone" dataKey="accuracy" name="Accuracy" stroke="#4ade80" dot={false} isAnimationActive={false} />
            )}
            {points.some((p) => p.valAccuracy != null) && (
              <Line type="monotone" dataKey="valAccuracy" name="Val Accuracy" stroke="#22d3ee" dot={false} isAnimationActive={false} />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
