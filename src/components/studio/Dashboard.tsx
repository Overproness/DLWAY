import { useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip,
  ResponsiveContainer, ScatterChart, Scatter, Cell
} from "recharts";
import {
  GripVertical, Filter, SortAsc, Sparkles, ChevronDown, Upload
} from "lucide-react";

const barData = [
  { category: "Furniture", sales: 741999, profit: 18451 },
  { category: "Office Supplies", sales: 719047, profit: 122491 },
  { category: "Technology", sales: 836154, profit: 145455 },
];

const scatterData = [
  { x: 10, y: 50, size: 20 }, { x: 20, y: 80, size: 35 },
  { x: 30, y: 45, size: 15 }, { x: 40, y: 120, size: 50 },
  { x: 50, y: 90, size: 28 }, { x: 60, y: 150, size: 42 },
  { x: 70, y: 110, size: 33 }, { x: 80, y: 180, size: 55 },
  { x: 90, y: 140, size: 38 }, { x: 100, y: 200, size: 60 },
];

const dimensions = ["Order Date", "Region", "Category", "Sub-Category", "Ship Mode", "Segment", "State", "City"];
const measures = ["Sales", "Profit", "Discount", "Quantity", "Shipping Cost"];

export function DashboardView() {
  const [chartType, setChartType] = useState("bar");

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* Left - Dimensions & Measures */}
      <aside className="w-52 bg-studio-sidebar border-r border-studio-border flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Data
        </div>
        <ScrollArea className="flex-1 p-2">
          <div className="mb-4">
            <div className="text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider px-2 mb-2">
              Dimensions
            </div>
            {dimensions.map(d => (
              <div key={d} className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground hover:bg-muted/50 rounded cursor-grab">
                <GripVertical className="h-3 w-3 opacity-30" />
                <div className="h-2 w-2 rounded-sm bg-accent" />
                {d}
              </div>
            ))}
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider px-2 mb-2">
              Measures
            </div>
            {measures.map(m => (
              <div key={m} className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground hover:bg-muted/50 rounded cursor-grab">
                <GripVertical className="h-3 w-3 opacity-30" />
                <div className="h-2 w-2 rounded-sm bg-primary" />
                {m}
              </div>
            ))}
          </div>
        </ScrollArea>
      </aside>

      {/* Main Chart Area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Shelf */}
        <div className="border-b border-studio-border bg-studio-panel">
          <div className="flex items-center gap-2 px-3 py-1.5 border-b border-studio-border">
            <span className="text-[10px] font-semibold uppercase text-muted-foreground w-16">Columns</span>
            <Badge variant="outline" className="text-[10px] h-5 bg-accent/10 border-accent/30 text-accent">
              Category
            </Badge>
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5">
            <span className="text-[10px] font-semibold uppercase text-muted-foreground w-16">Rows</span>
            <Badge variant="outline" className="text-[10px] h-5 bg-primary/10 border-primary/30 text-primary">
              SUM(Sales)
            </Badge>
            <Badge variant="outline" className="text-[10px] h-5 bg-primary/10 border-primary/30 text-primary">
              SUM(Profit)
            </Badge>
          </div>
        </div>

        {/* Chart Title */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-studio-border bg-studio-panel">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">Sales & Profit by Category</h3>
            <Filter className="h-3.5 w-3.5 text-muted-foreground cursor-pointer" />
            <SortAsc className="h-3.5 w-3.5 text-muted-foreground cursor-pointer" />
          </div>
          <Button size="sm" className="h-7 text-xs bg-primary text-primary-foreground gap-1.5">
            <Upload className="h-3 w-3" /> Publish
          </Button>
        </div>

        {/* Chart */}
        <div className="flex-1 p-6 bg-studio-bg">
          <div className="h-full bg-studio-panel rounded-lg border border-studio-border p-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(217 33% 17% / 0.5)" />
                <XAxis dataKey="category" tick={{ fontSize: 12 }} stroke="hsl(215 20% 65%)" />
                <YAxis tick={{ fontSize: 12 }} stroke="hsl(215 20% 65%)" />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: "hsl(222 47% 10%)",
                    border: "1px solid hsl(217 33% 17%)",
                    borderRadius: "8px",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="sales" fill="hsl(163 100% 42%)" radius={[4, 4, 0, 0]} />
                <Bar dataKey="profit" fill="hsl(199 89% 48%)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* AI Insight */}
        <div className="border-t border-studio-border bg-studio-panel px-4 py-3">
          <Card className="p-3 border-primary/20 bg-primary/5">
            <div className="flex items-start gap-2">
              <Sparkles className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-medium">AI Insight</div>
                <div className="text-[11px] text-muted-foreground">
                  Adding <strong className="text-foreground">Segment</strong> to Color might reveal profit patterns across customer types.
                  Technology shows the highest profit margin at 17.4%.
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Right - Marks Card */}
      <aside className="w-56 bg-studio-sidebar border-l border-studio-border flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Marks
        </div>
        <ScrollArea className="flex-1 p-3">
          <div className="space-y-4">
            <div>
              <label className="text-[10px] text-muted-foreground mb-1.5 block uppercase tracking-wider">Type</label>
              <Badge variant="outline" className="text-xs">Automatic (Bar)</Badge>
            </div>

            <div>
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">Size</label>
              <Slider defaultValue={[65]} max={100} className="w-full" />
            </div>

            <div>
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">Opacity</label>
              <Slider defaultValue={[90]} max={100} className="w-full" />
            </div>

            <div className="border-t border-studio-border pt-4">
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">Color</label>
              <div className="flex gap-2">
                <div className="h-6 w-6 rounded bg-primary cursor-pointer ring-2 ring-primary/30" />
                <div className="h-6 w-6 rounded bg-accent cursor-pointer" />
                <div className="h-6 w-6 rounded bg-destructive cursor-pointer" />
              </div>
            </div>

            <div className="border-t border-studio-border pt-4">
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">Label</label>
              <Checkbox />
              <span className="text-xs ml-2">Show values</span>
            </div>

            <div className="border-t border-studio-border pt-4">
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">Tooltip</label>
              <Checkbox defaultChecked />
              <span className="text-xs ml-2">Enabled</span>
            </div>

            <div className="border-t border-studio-border pt-4">
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">Filters</label>
              <div className="space-y-2">
                <div>
                  <span className="text-[10px] text-muted-foreground">Date Range</span>
                  <Slider defaultValue={[20, 80]} max={100} className="mt-1.5" />
                </div>
                <div className="space-y-1">
                  {["Consumer", "Corporate", "Home Office"].map(s => (
                    <div key={s} className="flex items-center gap-2">
                      <Checkbox defaultChecked />
                      <span className="text-xs">{s}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </ScrollArea>
      </aside>
    </div>
  );
}
