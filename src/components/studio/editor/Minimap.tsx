// Minimap - scaled-down code preview for the editor

import { memo, useCallback } from "react";

interface MinimapProps {
  code: string;
  scrollTop: number;
  viewportHeight: number;
  totalHeight: number;
  onJump: (fraction: number) => void;
}

export const Minimap = memo(function Minimap({ code, scrollTop, viewportHeight, totalHeight, onJump }: MinimapProps) {
  const lines = code.split("\n");
  const mapHeight = Math.min(lines.length * 2, 400);
  const scale = mapHeight / Math.max(totalHeight, 1);
  const viewTop = scrollTop * scale;
  const viewH = Math.max(viewportHeight * scale, 10);

  const handleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const fraction = y / mapHeight;
    onJump(fraction);
  }, [mapHeight, onJump]);

  return (
    <div
      className="w-[60px] bg-studio-panel border-l border-studio-border relative cursor-pointer shrink-0 overflow-hidden select-none"
      onClick={handleClick}
    >
      {/* Tiny lines */}
      <div className="relative" style={{ height: mapHeight }}>
        {lines.map((line, i) => {
          const indent = line.search(/\S/);
          const len = line.trim().length;
          if (len === 0) return null;
          const isComment = line.trim().startsWith("#") || line.trim().startsWith("//");
          return (
            <div
              key={i}
              className={`absolute h-[1.5px] rounded-full ${isComment ? "bg-stone-600" : "bg-muted-foreground/30"}`}
              style={{
                top: i * 2,
                left: Math.min(indent, 10) + 4,
                width: Math.min(len * 0.4, 48),
              }}
            />
          );
        })}

        {/* Viewport indicator */}
        <div
          className="absolute left-0 right-0 bg-primary/10 border-y border-primary/30 transition-transform"
          style={{ top: viewTop, height: viewH }}
        />
      </div>
    </div>
  );
});
