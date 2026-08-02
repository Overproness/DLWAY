// Categorized layer palette sidebar with search + drag-to-add + templates

import { memo, useState } from "react";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronRight, Search, Sparkles } from "lucide-react";
import { getLayersByCategory, CATEGORIES, type LayerDef } from "./layerRegistry";
import { getLayerIcon } from "./layerIcons";

interface LayerPaletteProps {
  onAddNode: (type: string) => void;
  templates: { name: string; description: string; category: string }[];
  onLoadTemplate: (idx: number) => void;
}

// Memoized: this lists every layer category/type, so it shouldn't re-render
// just because BuilderCanvas re-rendered for an unrelated reason (typing the
// model name, toggling grid-snap, etc.) — only when its own props change.
export const LayerPalette = memo(function LayerPalette({ onAddNode, templates, onLoadTemplate }: LayerPaletteProps) {
  const [search, setSearch] = useState("");
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set(["Input/Output", "Core", "Convolutional"]));
  const [showTemplates, setShowTemplates] = useState(false);

  const layersByCategory = getLayersByCategory();

  const toggleCat = (cat: string) => {
    setExpandedCats(prev => {
      const next = new Set(prev);
      next.has(cat) ? next.delete(cat) : next.add(cat);
      return next;
    });
  };

  const handleDragStart = (e: React.DragEvent, type: string) => {
    e.dataTransfer.setData("layer-type", type);
    e.dataTransfer.effectAllowed = "copy";
  };

  const filterLayers = (layers: LayerDef[]) => {
    if (!search.trim()) return layers;
    const q = search.toLowerCase();
    return layers.filter(l => l.label.toLowerCase().includes(q) || l.type.toLowerCase().includes(q));
  };

  return (
    <aside className="w-full h-full bg-studio-sidebar flex flex-col">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center justify-between">
        <span>Layers</span>
        <Button
          variant="ghost"
          size="sm"
          className={`h-5 text-[10px] px-1.5 gap-1 ${showTemplates ? "text-primary" : ""}`}
          onClick={() => setShowTemplates(!showTemplates)}
        >
          <Sparkles className="h-3 w-3" /> Templates
        </Button>
      </div>

      {/* Search */}
      <div className="p-2 border-b border-studio-border">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <Input
            placeholder="Search layers..."
            className="h-7 text-xs bg-studio-bg border-studio-border pl-7"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
      </div>

      <ScrollArea className="flex-1">
        {showTemplates ? (
          <div className="p-2 space-y-1.5">
            <p className="text-[10px] text-muted-foreground/60 px-1 mb-2">Click to load a preset model</p>
            {templates.map((t, i) => (
              <button
                key={i}
                onClick={() => onLoadTemplate(i)}
                className="w-full text-left px-3 py-2 rounded-md border border-studio-border bg-studio-bg hover:border-primary/40 transition-colors"
              >
                <div className="text-xs font-semibold text-foreground">{t.name}</div>
                <div className="text-[10px] text-muted-foreground mt-0.5">{t.description}</div>
                <div className="text-[9px] text-primary/60 mt-0.5">{t.category}</div>
              </button>
            ))}
          </div>
        ) : (
          <div className="py-1">
            {CATEGORIES.map(cat => {
              const layers = filterLayers(layersByCategory[cat] || []);
              if (search.trim() && layers.length === 0) return null;
              const isOpen = expandedCats.has(cat) || search.trim().length > 0;

              return (
                <div key={cat}>
                  <button
                    className="flex items-center gap-1.5 w-full px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground/70 tracking-wider hover:text-foreground transition-colors"
                    onClick={() => toggleCat(cat)}
                  >
                    {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    {cat}
                    <span className="text-muted-foreground/40 ml-auto">{layers.length}</span>
                  </button>
                  {isOpen && (
                    <div className="px-2 pb-1 space-y-0.5">
                      {layers.map(layer => {
                        const Icon = getLayerIcon(layer.type);
                        return (
                          <button
                            key={layer.type}
                            draggable
                            onDragStart={(e) => handleDragStart(e, layer.type)}
                            onDoubleClick={() => onAddNode(layer.type)}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-[11px] font-medium
                              transition-all hover:opacity-90 cursor-grab active:cursor-grabbing ${layer.color}`}
                            title={layer.description}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{layer.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </aside>
  );
});
