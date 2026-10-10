"use client";

// How the Explorer looks, for whatever draws a part of it: the colour theme in force, and the file
// icon pack. <ExplorerLook> works both out once — from what the person chose
// (lib/studio/explorerAppearance.ts) and the Studio's own light or dark mode — and hands them down.
//
// <ExplorerThemeRoot> is the Explorer's outermost element. Under a chosen theme it carries the
// theme's design tokens, so every panel inside is repainted without knowing; and it names a second
// element, on <body>, that carries the same tokens for the menus and dialogs the Explorer opens,
// which are mounted outside it. Under "Match Studio" neither carries anything, and the Explorer is
// the Studio's as it always was.

import { createContext, useContext, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import { PortalContainerProvider } from "@/components/ui/portal-container";
import { useExplorerAppearance } from "@/lib/studio/explorerAppearance";
import { resolveExplorerTheme, themeClassName, themeTokens, type ExplorerTheme, type ThemeScheme } from "@/lib/studio/explorerThemes";
import { useIconPack, type IconPackData, type IconPackId } from "@/lib/studio/fileIcons";

export interface ExplorerLookValue {
  theme: ExplorerTheme;
  /** The theme repaints the Explorer; false while it simply matches the Studio. */
  scoped: boolean;
  scheme: ThemeScheme;
  icons: IconPackId;
  /** The chosen pack's drawings, for a pack that has them and once they have loaded. */
  iconPack: { file: string; pack: IconPackData } | null;
}

const ExplorerLookContext = createContext<ExplorerLookValue | null>(null);

/** The look in force, or null outside an <ExplorerLook> — where a file shows the Studio's own badge. */
export function useExplorerLook(): ExplorerLookValue | null {
  return useContext(ExplorerLookContext);
}

/** `theme` and `icons` stand in for the person's choice — a preview of something not chosen yet. */
export function ExplorerLook({ theme: themeOverride, icons: iconsOverride, children }: { theme?: string; icons?: IconPackId; children: ReactNode }) {
  const appearance = useExplorerAppearance();
  const { resolvedTheme } = useTheme();
  const { theme, scoped } = resolveExplorerTheme(themeOverride ?? appearance.theme, resolvedTheme);
  const icons = iconsOverride ?? appearance.icons;
  const iconPack = useIconPack(icons, theme.scheme);
  const value = useMemo<ExplorerLookValue>(() => ({ theme, scoped, scheme: theme.scheme, icons, iconPack }), [theme, scoped, icons, iconPack]);
  return <ExplorerLookContext.Provider value={value}>{children}</ExplorerLookContext.Provider>;
}

/** What an element needs to carry a theme: its classes, its scheme and its tokens. */
export function themeScopeProps(theme: ExplorerTheme): { className: string; "data-scheme": ThemeScheme; "data-explorer-theme": string; style: CSSProperties } {
  return { className: themeClassName(theme), "data-scheme": theme.scheme, "data-explorer-theme": theme.id, style: themeTokens(theme) as CSSProperties };
}

function ThemedRoot({ className, children }: { className?: string; children: ReactNode }) {
  const look = useExplorerLook();
  const [popups, setPopups] = useState<HTMLDivElement | null>(null);
  const scope = look?.scoped ? themeScopeProps(look.theme) : null;
  return (
    <PortalContainerProvider value={popups}>
      {/* Without a theme of its own the Explorer sits on the Studio's surface, as the other modules do. */}
      <div {...scope} className={cn(className, scope ? scope.className : "hub-surface")}>
        {children}
      </div>
      {createPortal(<div ref={setPopups} {...scope} data-explorer-popups="" />, document.body)}
    </PortalContainerProvider>
  );
}

export function ExplorerThemeRoot({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <ExplorerLook>
      <ThemedRoot className={className}>{children}</ThemedRoot>
    </ExplorerLook>
  );
}
