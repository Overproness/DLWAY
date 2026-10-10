"use client";

// Choosing how the Explorer looks: a colour theme and a file icon pack, as VS Code's "Color Theme"
// and "File Icon Theme" pickers do. A choice takes effect as it is made — also while moving through
// a list with the arrow keys — so the Explorer itself is the preview.
//
// The two lists are used twice: in the Explorer's header (AppearanceMenu) and in Settings, which adds
// a small mock-up (AppearancePreview) since the Explorer is not on screen there.

import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Palette } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { OPEN_APPEARANCE_EVENT, setExplorerAppearance, useExplorerAppearance, type AppearanceTab } from "@/lib/studio/explorerAppearance";
import { AUTO_THEME, DLWAY_DARK, DLWAY_LIGHT, EXPLORER_THEMES, findExplorerTheme, type ExplorerTheme } from "@/lib/studio/explorerThemes";
import { ICON_PACKS, type IconPackId } from "@/lib/studio/fileIcons";
import { Segmented } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";
import { ExplorerLook, themeScopeProps, useExplorerLook } from "./ExplorerLook";
import { FileIcon, FolderIcon } from "./FileIcon";

interface Choice<T extends string> {
  value: T;
  label: string;
  detail?: ReactNode;
  /** What shows the choice before its name: a swatch, a few icons. */
  lead?: ReactNode;
  /** A heading above the first choice of each group. */
  group?: string;
}

/** A list where one thing is chosen. The arrow keys move the choice, not just the focus. */
function ChoiceList<T extends string>({ label, value, onChange, choices }: { label: string; value: T; onChange: (value: T) => void; choices: Choice<T>[] }) {
  const list = useRef<HTMLDivElement>(null);
  const chosen = choices.findIndex((choice) => choice.value === value);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0 && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? choices.length - 1 : (Math.max(chosen, 0) + step + choices.length) % choices.length;
    onChange(choices[next].value);
    list.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div ref={list} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {choices.map((choice, index) => {
        const checked = index === chosen;
        return (
          <Fragment key={choice.value}>
            {choice.group && choice.group !== choices[index - 1]?.group && <MicroLabel className="block px-2 pb-1 pt-3">{choice.group}</MicroLabel>}
            <button
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked || (chosen === -1 && index === 0) ? 0 : -1}
              onClick={() => onChange(choice.value)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
                checked ? "bg-primary/[0.1]" : "hover:bg-foreground/[0.05]",
              )}
            >
              {choice.lead}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-foreground">{choice.label}</span>
                {choice.detail && <span className="block truncate text-[11px] text-muted-foreground">{choice.detail}</span>}
              </span>
              <Check aria-hidden className={cn("h-3.5 w-3.5 shrink-0 text-primary", !checked && "invisible")} />
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

// ─── Colour themes ───────────────────────────────────────────────────────────────────────────────

function CodeBars({ theme }: { theme: ExplorerTheme }) {
  const { syntax } = theme;
  const bar = (color: string, width: number) => <span style={{ background: color, width }} className="h-[3px] rounded-full" />;
  return (
    <span className="flex flex-col gap-[3px]">
      <span className="flex gap-[2px]">
        {bar(syntax.keyword, 7)}
        {bar(syntax.function, 11)}
      </span>
      <span className="flex gap-[2px] pl-[4px]">
        {bar(syntax.string, 13)}
      </span>
      <span className="flex gap-[2px] pl-[4px]">
        {bar(syntax.number, 5)}
        {bar(syntax.type, 8)}
      </span>
    </span>
  );
}

/** A theme at a glance: its editor background, with a few lines of "code" in its syntax colours. */
function ThemeSwatch({ theme }: { theme: ExplorerTheme }) {
  return (
    <span aria-hidden style={{ background: theme.ui.background, borderColor: theme.ui.border }} className="grid h-8 w-11 shrink-0 place-items-center rounded-[8px] border">
      <CodeBars theme={theme} />
    </span>
  );
}

/** "Match Studio": half the light theme, half the dark one. */
function MatchSwatch() {
  const [light, dark] = [findExplorerTheme(DLWAY_LIGHT)!, findExplorerTheme(DLWAY_DARK)!];
  return (
    <span aria-hidden style={{ borderColor: dark.ui.border }} className="flex h-8 w-11 shrink-0 overflow-hidden rounded-[8px] border">
      <span style={{ background: light.ui.background }} className="grid flex-1 place-items-center">
        <span style={{ background: light.syntax.keyword }} className="h-[3px] w-2.5 rounded-full" />
      </span>
      <span style={{ background: dark.ui.background }} className="grid flex-1 place-items-center">
        <span style={{ background: dark.syntax.keyword }} className="h-[3px] w-2.5 rounded-full" />
      </span>
    </span>
  );
}

const THEME_CHOICES: Choice<string>[] = [
  { value: AUTO_THEME, label: "Match Studio", detail: "DLWAY Light or Dark, as the Studio is set", lead: <MatchSwatch /> },
  ...(["dark", "light"] as const).flatMap((scheme) =>
    EXPLORER_THEMES.filter((theme) => theme.scheme === scheme).map((theme) => ({
      value: theme.id,
      label: theme.name,
      detail: theme.native ? theme.credit : `Palette by ${theme.credit}`,
      lead: <ThemeSwatch theme={theme} />,
      group: scheme === "dark" ? "Dark" : "Light",
    })),
  ),
];

export function ThemeList() {
  const { theme } = useExplorerAppearance();
  return <ChoiceList label="Colour theme" value={theme} onChange={(next) => setExplorerAppearance({ theme: next })} choices={THEME_CHOICES} />;
}

// ─── File icon packs ─────────────────────────────────────────────────────────────────────────────

/** A pack at a glance: a folder and two files, drawn by that pack on the theme in force. */
function PackSample({ pack }: { pack: IconPackId }) {
  return (
    <ExplorerLook icons={pack}>
      <span aria-hidden className="flex w-[62px] shrink-0 items-center justify-between rounded-[8px] border border-border bg-background px-1.5 py-[7px]">
        <FolderIcon path="src" open={false} />
        <FileIcon path="train.py" />
        <FileIcon path="data.json" />
      </span>
    </ExplorerLook>
  );
}

const ICON_CHOICES: Choice<IconPackId>[] = ICON_PACKS.map((pack) => ({
  value: pack.id,
  label: pack.name,
  detail: pack.credit ?? pack.description,
  lead: <PackSample pack={pack.id} />,
}));

export function IconPackList() {
  const { icons } = useExplorerAppearance();
  return <ChoiceList label="File icons" value={icons} onChange={(next) => setExplorerAppearance({ icons: next })} choices={ICON_CHOICES} />;
}

/** The line under the icon list: what the chosen pack is, and whose. */
export function IconPackNote() {
  const { icons } = useExplorerAppearance();
  const pack = ICON_PACKS.find((candidate) => candidate.id === icons) ?? ICON_PACKS[0];
  return (
    <p className="text-[11px] leading-snug text-muted-foreground">
      {pack.description}
      {pack.homepage && (
        <>
          {" "}
          <a href={pack.homepage} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
            {pack.credit}
          </a>
        </>
      )}
    </p>
  );
}

// ─── In the Explorer's header ────────────────────────────────────────────────────────────────────

export function AppearanceMenu({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AppearanceTab>("theme");

  // The command palette's "Colour Theme" and "File Icon Theme" open this, on the list they name.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const wanted = (event as CustomEvent<{ tab?: AppearanceTab }>).detail?.tab;
      if (wanted) setTab(wanted);
      setOpen(true);
    };
    window.addEventListener(OPEN_APPEARANCE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_APPEARANCE_EVENT, onOpen);
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Appearance" title="Colour theme and file icons" className={className}>
          <Palette aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[330px] p-0">
        <div className="flex items-center justify-between gap-3 px-3 pb-2 pt-3">
          <span className="font-display text-[14px] font-semibold tracking-tight text-foreground">Appearance</span>
          <Segmented
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: "theme", label: "Colour theme" },
              { value: "icons", label: "File icons" },
            ]}
          />
        </div>
        <div className="max-h-[min(430px,58vh)] overflow-y-auto px-1.5 pb-1.5">{tab === "theme" ? <ThemeList /> : <IconPackList />}</div>
        <div className="border-t border-border/70 px-3 py-2">
          {tab === "theme" ? <p className="text-[11px] leading-snug text-muted-foreground">A theme colours the editor and the Explorer around it. The rest of the Studio keeps its own light or dark mode.</p> : <IconPackNote />}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── A mock-up, for where the Explorer is not on screen ──────────────────────────────────────────

const PREVIEW_TREE: { path: string; depth: number; folder?: boolean; open?: boolean }[] = [
  { path: "src", depth: 0, folder: true, open: true },
  { path: "src/train.py", depth: 1 },
  { path: "src/model.ts", depth: 1 },
  { path: "data", depth: 0, folder: true },
  { path: "notebook.ipynb", depth: 0 },
  { path: "package.json", depth: 0 },
  { path: "README.md", depth: 0 },
];

function PreviewBody() {
  const look = useExplorerLook();
  if (!look) return null;
  const { syntax } = look.theme;
  const scope = themeScopeProps(look.theme);
  const ink = (color: string, text: string) => <span style={{ color }}>{text}</span>;
  return (
    <div {...scope} className={cn(scope.className, "flex overflow-hidden rounded-[12px] border border-border text-foreground")}>
      <div className="w-[150px] shrink-0 border-r border-border/70 bg-card/40 py-2">
        {PREVIEW_TREE.map((row) => (
          <div key={row.path} style={{ paddingLeft: 10 + row.depth * 14 }} className={cn("flex h-[24px] items-center gap-1.5 pr-2 text-[12px]", row.path === "src/train.py" ? "bg-primary/[0.1] text-foreground" : "text-foreground/80")}>
            {row.folder ? <FolderIcon path={row.path} open={!!row.open} /> : <FileIcon path={row.path} />}
            <span className="truncate">{row.path.slice(row.path.lastIndexOf("/") + 1)}</span>
          </div>
        ))}
      </div>
      <pre className="min-w-0 flex-1 overflow-hidden bg-background px-3 py-2.5 font-mono text-[11.5px] leading-[1.7]" style={{ color: look.theme.editor?.foreground ?? look.theme.ui.foreground }}>
        {ink(syntax.comment, "# Train for a few epochs")}
        {"\n"}
        {ink(syntax.keyword, "import")} torch
        {"\n\n"}
        {ink(syntax.keyword, "def")} {ink(syntax.function, "train")}
        {ink(syntax.punctuation, "(")}model{ink(syntax.punctuation, ",")} epochs{ink(syntax.operator, "=")}
        {ink(syntax.number, "10")}
        {ink(syntax.punctuation, "):")}
        {"\n    "}
        {ink(syntax.keyword, "for")} epoch {ink(syntax.keyword, "in")} {ink(syntax.function, "range")}
        {ink(syntax.punctuation, "(")}epochs{ink(syntax.punctuation, "):")}
        {"\n        "}
        {ink(syntax.function, "print")}
        {ink(syntax.punctuation, "(")}
        {ink(syntax.string, '"epoch"')}
        {ink(syntax.punctuation, ",")} epoch{ink(syntax.punctuation, ")")}
        {"\n    "}
        {ink(syntax.keyword, "return")} {ink(syntax.type, "Result")}
        {ink(syntax.punctuation, "(")}model{ink(syntax.punctuation, ")")}
      </pre>
    </div>
  );
}

/** The chosen theme and icon pack on a small Explorer: a file tree and a few lines of code. */
export function AppearancePreview() {
  return (
    <ExplorerLook>
      <PreviewBody />
    </ExplorerLook>
  );
}
