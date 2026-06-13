import {
  BarChart, Bar, LineChart, Line, AreaChart, Area, ScatterChart, Scatter,
  XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Legend, LabelList
} from "recharts";
import { BarChart3 } from "lucide-react";
import type { ChartType } from "./types";
import { formatValue } from "./mockData";

const COLORS = [
  "hsl(var(--primary))",
  "hsl(var(--accent))",
  "hsl(var(--destructive))",
  "hsl(163 80% 60%)",
  "hsl(280 70% 60%)",
];

interface ChartAreaProps {
  data: Record<string, unknown>[];
  measureKeys: string[];
  chartType: ChartType;
  barSize: number;
  opacity: number;
  showLabels: boolean;
  showTooltip: boolean;
  hasConfig: boolean;
}

const tooltipStyle = {
  backgroundColor: "hsl(var(--card))",
  border: "1px solid hsl(var(--border))",
  borderRadius: "8px",
  fontSize: "12px",
  color: "hsl(var(--foreground))",
};

export function ChartArea({ data, measureKeys, chartType, barSize, opacity, showLabels, showTooltip, hasConfig }: ChartAreaProps) {
  if (!hasConfig || data.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-4">
        <BarChart3 className="h-16 w-16 opacity-20" />
        <div className="text-center">
          <p className="text-sm font-medium">Drop fields to build a visualization</p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            Drag dimensions to Columns and measures to Rows
          </p>
        </div>
      </div>
    );
  }

  const renderChart = () => {
    const commonProps = { data, margin: { top: 20, right: 30, left: 20, bottom: 5 } };
    const xAxisProps = {
      dataKey: "name",
      tick: { fontSize: 11, fill: "hsl(var(--muted-foreground))" },
      stroke: "hsl(var(--muted-foreground))",
    };
    const yAxisProps = {
      tick: { fontSize: 11, fill: "hsl(var(--muted-foreground))" },
      stroke: "hsl(var(--muted-foreground))",
      tickFormatter: formatValue,
    };
    const grid = <CartesianGrid strokeDasharray="3 3" className="opacity-20" stroke="currentColor" />;
    const tooltip = showTooltip ? (
      <RechartsTooltip
        formatter={(value) =>
          typeof value === "number" ? formatValue(value) : String(value)
        }
        contentStyle={tooltipStyle}
        labelStyle={{ color: "hsl(var(--foreground))" }}
      />
    ) : null;

    switch (chartType) {
      case "line":
        return (
          <LineChart {...commonProps}>
            {grid}
            <XAxis {...xAxisProps} />
            <YAxis {...yAxisProps} />
            {tooltip}
            <Legend wrapperStyle={{ fontSize: "12px" }} />
            {measureKeys.map((key, i) => (
              <Line
                key={key} dataKey={key} name={key} stroke={COLORS[i % COLORS.length]}
                strokeWidth={2} dot={{ r: 4 }} opacity={opacity / 100}
              >
                {showLabels && <LabelList formatter={formatValue} position="top" style={{ fontSize: 10 }} />}
              </Line>
            ))}
          </LineChart>
        );
      case "area":
        return (
          <AreaChart {...commonProps}>
            {grid}
            <XAxis {...xAxisProps} />
            <YAxis {...yAxisProps} />
            {tooltip}
            <Legend wrapperStyle={{ fontSize: "12px" }} />
            {measureKeys.map((key, i) => (
              <Area
                key={key} dataKey={key} name={key} stroke={COLORS[i % COLORS.length]}
                fill={COLORS[i % COLORS.length]} fillOpacity={opacity / 100 * 0.3}
                strokeWidth={2}
              >
                {showLabels && <LabelList formatter={formatValue} position="top" style={{ fontSize: 10 }} />}
              </Area>
            ))}
          </AreaChart>
        );
      case "scatter":
        return (
          <ScatterChart {...commonProps}>
            {grid}
            <XAxis {...xAxisProps} type="category" />
            <YAxis {...yAxisProps} />
            {tooltip}
            <Legend wrapperStyle={{ fontSize: "12px" }} />
            {measureKeys.map((key, i) => (
              <Scatter key={key} dataKey={key} name={key} fill={COLORS[i % COLORS.length]} opacity={opacity / 100} />
            ))}
          </ScatterChart>
        );
      default:
        return (
          <BarChart {...commonProps}>
            {grid}
            <XAxis {...xAxisProps} />
            <YAxis {...yAxisProps} />
            {tooltip}
            <Legend wrapperStyle={{ fontSize: "12px" }} />
            {measureKeys.map((key, i) => (
              <Bar
                key={key} dataKey={key} name={key} fill={COLORS[i % COLORS.length]}
                radius={[4, 4, 0, 0]} barSize={barSize} opacity={opacity / 100}
              >
                {showLabels && <LabelList formatter={formatValue} position="top" style={{ fontSize: 10 }} />}
              </Bar>
            ))}
          </BarChart>
        );
    }
  };

  return (
    <ResponsiveContainer width="100%" height="100%">
      {renderChart()}
    </ResponsiveContainer>
  );
}
