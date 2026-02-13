import { useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ChevronRight, ChevronDown, Folder, FolderOpen, FileText,
  Table, Filter, Wand2, Database, HardDrive, Rows3
} from "lucide-react";

const datasetTree = [
  {
    name: "datasets", type: "folder" as const, children: [
      {
        name: "mnist", type: "folder" as const, children: [
          { name: "train.csv", type: "file" as const, size: "124 MB", rows: "60,000" },
          { name: "test.csv", type: "file" as const, size: "21 MB", rows: "10,000" },
          { name: "labels.json", type: "file" as const, size: "4 KB", rows: "10" },
        ]
      },
      {
        name: "cifar-10", type: "folder" as const, children: [
          { name: "images.npz", type: "file" as const, size: "163 MB", rows: "50,000" },
          { name: "metadata.csv", type: "file" as const, size: "2 MB", rows: "50,000" },
        ]
      },
    ]
  }
];

const sampleData = {
  headers: ["pixel_0", "pixel_1", "pixel_2", "pixel_3", "pixel_4", "pixel_5", "pixel_6", "pixel_7", "label"],
  rows: [
    [0, 0, 12, 45, 128, 255, 190, 23, 5],
    [0, 0, 0, 67, 234, 128, 56, 0, 0],
    [0, 3, 78, 200, 255, 128, 90, 12, 4],
    [0, 0, 0, 0, 45, 189, 234, 167, 1],
    [0, 0, 23, 156, 200, 100, 45, 0, 7],
    [0, 12, 89, 178, 250, 200, 120, 34, 3],
    [0, 0, 0, 34, 167, 245, 189, 90, 8],
    [0, 0, 45, 123, 200, 178, 67, 0, 2],
    [0, 5, 67, 189, 234, 156, 100, 45, 6],
    [0, 0, 0, 12, 89, 200, 245, 178, 9],
  ],
};

const preprocessOps = [
  { name: "Normalize", desc: "Scale values to [0, 1]" },
  { name: "Fill Missing Values", desc: "Replace NaN with mean" },
  { name: "Tokenize", desc: "Convert text to tokens" },
  { name: "One-Hot Encode", desc: "Categorical → binary" },
];

export function DataHubView() {
  const [expandedFolders, setExpandedFolders] = useState(["datasets", "mnist"]);
  const [loading, setLoading] = useState(false);
  const [selectedOps, setSelectedOps] = useState<string[]>([]);

  const toggleFolder = (name: string) => {
    setExpandedFolders(prev =>
      prev.includes(name) ? prev.filter(f => f !== name) : [...prev, name]
    );
  };

  const renderTree = (items: any[], depth = 0) =>
    items.map((item: any) => (
      <div key={item.name}>
        <button
          onClick={() => item.type === "folder" && toggleFolder(item.name)}
          className="flex items-center gap-1.5 w-full text-left py-1 px-2 text-xs text-muted-foreground hover:bg-muted/50 rounded-sm"
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
        >
          {item.type === "folder" ? (
            <>
              {expandedFolders.includes(item.name) ? (
                <><ChevronDown className="h-3 w-3" /><FolderOpen className="h-3.5 w-3.5 text-accent" /></>
              ) : (
                <><ChevronRight className="h-3 w-3" /><Folder className="h-3.5 w-3.5 text-accent" /></>
              )}
            </>
          ) : (
            <FileText className="h-3.5 w-3.5 text-primary ml-3" />
          )}
          <span className="truncate">{item.name}</span>
          {item.size && <span className="ml-auto text-[10px] text-muted-foreground/50">{item.size}</span>}
        </button>
        {item.type === "folder" && expandedFolders.includes(item.name) && item.children && (
          renderTree(item.children, depth + 1)
        )}
      </div>
    ));

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* File Explorer */}
      <aside className="w-56 bg-studio-sidebar border-r border-studio-border flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Datasets
        </div>
        <ScrollArea className="flex-1 p-1">
          {renderTree(datasetTree)}
        </ScrollArea>
      </aside>

      {/* Data Grid */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center justify-between px-3">
          <div className="flex items-center gap-2">
            <Table className="h-4 w-4 text-muted-foreground" />
            <span className="text-xs font-medium">train.csv</span>
            <Badge variant="outline" className="text-[10px] h-5">60,000 rows × 785 cols</Badge>
          </div>
          <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5">
            <Filter className="h-3 w-3" /> Filter
          </Button>
        </div>

        <ScrollArea className="flex-1">
          {loading ? (
            <div className="p-4 space-y-2">
              {[...Array(10)].map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="border-b border-studio-border bg-muted/30">
                    <th className="px-3 py-2 text-left text-muted-foreground font-medium w-10">#</th>
                    {sampleData.headers.map(h => (
                      <th key={h} className="px-3 py-2 text-left text-muted-foreground font-medium min-w-[80px]">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sampleData.rows.map((row, i) => (
                    <tr key={i} className="border-b border-studio-border hover:bg-studio-line-highlight/50">
                      <td className="px-3 py-2 text-muted-foreground/50">{i}</td>
                      {row.map((cell, j) => (
                        <td key={j} className="px-3 py-2">{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ScrollArea>
      </div>

      {/* Right Panel */}
      <aside className="w-60 bg-studio-sidebar border-l border-studio-border flex flex-col">
        {/* Dataset Info */}
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Dataset Info
        </div>
        <div className="p-3 space-y-3 border-b border-studio-border">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground flex items-center gap-1.5"><Rows3 className="h-3 w-3" /> Shape</span>
            <span className="font-mono">60000 × 785</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground flex items-center gap-1.5"><Database className="h-3 w-3" /> Dtypes</span>
            <span className="font-mono">int64, float32</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground flex items-center gap-1.5"><HardDrive className="h-3 w-3" /> Memory</span>
            <span className="font-mono">124.2 MB</span>
          </div>
        </div>

        {/* Preprocessing */}
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center gap-1.5">
          <Wand2 className="h-3.5 w-3.5" /> Preprocessing
        </div>
        <ScrollArea className="flex-1 p-3">
          <div className="space-y-3">
            {preprocessOps.map((op) => (
              <div key={op.name} className="flex items-start gap-2">
                <Checkbox
                  checked={selectedOps.includes(op.name)}
                  onCheckedChange={(checked) => {
                    setSelectedOps(prev =>
                      checked ? [...prev, op.name] : prev.filter(o => o !== op.name)
                    );
                  }}
                  className="mt-0.5"
                />
                <div>
                  <div className="text-xs font-medium">{op.name}</div>
                  <div className="text-[10px] text-muted-foreground">{op.desc}</div>
                </div>
              </div>
            ))}
          </div>
          {selectedOps.length > 0 && (
            <Button size="sm" className="w-full mt-4 h-8 text-xs bg-primary text-primary-foreground">
              Apply ({selectedOps.length})
            </Button>
          )}
        </ScrollArea>
      </aside>
    </div>
  );
}
