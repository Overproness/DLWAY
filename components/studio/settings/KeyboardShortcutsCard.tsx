import { memo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Pencil, X, RotateCcw } from "lucide-react";
import type { EditorShortcut } from "@/components/studio/StudioShell";

interface KeyboardShortcutsCardProps {
  shortcuts: EditorShortcut[];
  onShortcutsChange: (s: EditorShortcut[]) => void;
  defaultShortcuts: EditorShortcut[];
}

// Platform-aware modifier symbols (same logic as in page.tsx)
function getModifierSymbols() {
  if (typeof window !== "undefined") {
    const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    return {
      cmd: isMac ? "⌘" : "Ctrl",
      alt: isMac ? "⌥" : "Alt",
      shift: "⇧",
    };
  }
  return { cmd: "⌘", alt: "⌥", shift: "⇧" }; // fallback
}

function buildShortcutDisplay(e: React.KeyboardEvent<HTMLDivElement>): { keys: string; keysRaw: string } {
  const { cmd, alt, shift } = getModifierSymbols();
  const parts: string[] = [];
  const rawParts: string[] = [];
  if (e.metaKey || e.ctrlKey) {
    parts.push(cmd);
    rawParts.push("meta");
  }
  if (e.shiftKey) {
    parts.push(shift);
    rawParts.push("shift");
  }
  if (e.altKey) {
    parts.push(alt);
    rawParts.push("alt");
  }
  const key = e.key;
  if (key !== "Meta" && key !== "Shift" && key !== "Alt" && key !== "Control") {
    const displayKey = key === " " ? "Space" : key === "," ? "," : key.length === 1 ? key.toUpperCase() : key;
    const rawKey = key === "," ? "comma" : key === "\\" ? "backslash" : key === "/" ? "slash" : key.toLowerCase();
    parts.push(displayKey);
    rawParts.push(rawKey);
  }
  return { keys: parts.join(" + "), keysRaw: rawParts.join("+") };
}

/** Fully self-contained: the capture-mode state (editingId/pendingKeys/captureRef) lives here
 *  rather than in the parent Settings page, so recording a new shortcut only re-renders this
 *  card, not the whole settings surface. */
export const KeyboardShortcutsCard = memo(function KeyboardShortcutsCard({ shortcuts, onShortcutsChange, defaultShortcuts }: KeyboardShortcutsCardProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingKeys, setPendingKeys] = useState<string>("");
  const [pendingRaw, setPendingRaw] = useState<string>("");
  const captureRef = useRef<HTMLDivElement>(null);

  const startEditing = (id: string) => {
    setEditingId(id);
    setPendingKeys("Press key combo...");
    setPendingRaw("");
    setTimeout(() => captureRef.current?.focus(), 50);
  };

  const confirmEdit = (id: string) => {
    if (pendingRaw && pendingKeys !== "Press key combo...") {
      onShortcutsChange(shortcuts.map((sc) => (sc.id === id ? { ...sc, keys: pendingKeys, keysRaw: pendingRaw } : sc)));
    }
    setEditingId(null);
    setPendingKeys("");
    setPendingRaw("");
  };

  const resetShortcut = (id: string) => {
    const def = defaultShortcuts.find((d) => d.id === id);
    if (def) {
      onShortcutsChange(shortcuts.map((sc) => (sc.id === id ? { ...sc, keys: def.defaultKeys, keysRaw: def.defaultKeysRaw } : sc)));
    }
  };

  const resetAllShortcuts = () => {
    onShortcutsChange(
      shortcuts.map((sc) => {
        const def = defaultShortcuts.find((d) => d.id === sc.id);
        return def ? { ...sc, keys: def.defaultKeys, keysRaw: def.defaultKeysRaw } : sc;
      }),
    );
  };

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold">Keyboard Shortcuts</h3>
        <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5" onClick={resetAllShortcuts}>
          <RotateCcw className="h-3 w-3" /> Reset All
        </Button>
      </div>

      {/* Hidden capture div for key recording */}
      <div
        ref={captureRef}
        tabIndex={-1}
        className="outline-none"
        onKeyDown={(e) => {
          if (!editingId) return;
          e.preventDefault();
          if (e.key === "Escape") {
            setEditingId(null);
            return;
          }
          if (e.key === "Enter") {
            confirmEdit(editingId);
            return;
          }
          const { keys, keysRaw } = buildShortcutDisplay(e);
          if (keysRaw) {
            setPendingKeys(keys);
            setPendingRaw(keysRaw);
          }
        }}
        onBlur={() => {
          if (editingId) confirmEdit(editingId);
        }}
      />

      <div className="space-y-1">
        {shortcuts.map((sc) => {
          const isEditing = editingId === sc.id;
          const isChanged = sc.keys !== sc.defaultKeys;
          return (
            <div key={sc.id} className="flex items-center justify-between text-xs py-1.5 border-b border-studio-border last:border-0 gap-2">
              <span className="text-muted-foreground flex-1 truncate">{sc.action}</span>
              <div className="flex items-center gap-1 shrink-0">
                {isEditing ? (
                  <div className="flex items-center gap-1">
                    <span className="px-2 py-0.5 rounded bg-primary/20 border border-primary text-[10px] font-mono text-primary min-w-[120px] text-center">
                      {pendingKeys}
                    </span>
                    <button
                      className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
                      onClick={() => setEditingId(null)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <>
                    <kbd className={`px-2 py-0.5 rounded text-[10px] font-mono ${isChanged ? "bg-primary/20 text-primary border border-primary/30" : "bg-muted"}`}>
                      {sc.keys}
                    </kbd>
                    <button
                      className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground opacity-0 group-hover:opacity-100"
                      onClick={() => startEditing(sc.id)}
                      title="Edit shortcut"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {isChanged && (
                      <button
                        className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
                        onClick={() => resetShortcut(sc.id)}
                        title="Reset to default"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    )}
                  </>
                )}
                {!isEditing && (
                  <button
                    className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
                    onClick={() => startEditing(sc.id)}
                    title="Edit shortcut"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
});
