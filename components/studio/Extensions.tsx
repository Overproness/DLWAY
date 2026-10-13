import { useEffect, useMemo, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Search,
  Download,
  Check,
  X,
  ChevronLeft,
  Loader2,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Palette,
  Globe2,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import {
  getActiveEditorTheme,
  getExtensionCatalog,
  getInstalledMap,
  installExternalExtension,
  installExtension,
  setActiveEditorTheme,
  setExtensionEnabled,
  uninstallExtension,
  type StudioExtension,
} from "@/lib/extension-engine";

type ExtCategory = "All" | StudioExtension["category"];

const CATEGORIES: ExtCategory[] = ["All", "Themes", "Formatters", "Other"];

export function ExtensionsView() {
  const [installed, setInstalled] = useState(() => getInstalledMap());
  const [catalog, setCatalog] = useState(() => getExtensionCatalog());
  const [activeTheme, setActiveTheme] = useState<string | null>(() =>
    getActiveEditorTheme(),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [marketplaceQuery, setMarketplaceQuery] = useState("python");
  const [marketplaceResults, setMarketplaceResults] = useState<StudioExtension[]>([]);
  const [marketplaceLoading, setMarketplaceLoading] = useState(false);
  const [marketplaceError, setMarketplaceError] = useState<string | null>(null);
  const [sourceTab, setSourceTab] = useState<"native" | "marketplace">("native");
  const [selectedCategory, setSelectedCategory] =
    useState<ExtCategory>("All");
  const [selectedExt, setSelectedExt] = useState<StudioExtension | null>(null);
  const [installingIds, setInstallingIds] = useState<Set<string>>(new Set());
  const [brokenIconIds, setBrokenIconIds] = useState<Set<string>>(new Set());

  const markIconBroken = (id: string) =>
    setBrokenIconIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));

  const refresh = () => {
    setInstalled(getInstalledMap());
    setCatalog(getExtensionCatalog());
    setActiveTheme(getActiveEditorTheme());
  };

  useEffect(() => {
    window.addEventListener("studio:extensionsChanged", refresh);
    return () => window.removeEventListener("studio:extensionsChanged", refresh);
  }, []);

  useEffect(() => {
    if (sourceTab === "marketplace" && marketplaceResults.length === 0) {
      void searchMarketplace();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceTab]);

  const visibleExtensions = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return catalog.filter((ext) => {
      const matchesSearch =
        !needle ||
        ext.name.toLowerCase().includes(needle) ||
        ext.publisher.toLowerCase().includes(needle) ||
        ext.description.toLowerCase().includes(needle) ||
        ext.tags.some((tag) => tag.toLowerCase().includes(needle));
      const matchesCategory =
        selectedCategory === "All" || ext.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [catalog, searchQuery, selectedCategory]);

  const installedExtensions = visibleExtensions.filter((ext) => installed[ext.id]);
  const marketplaceExtensions = visibleExtensions.filter((ext) => !installed[ext.id]);

  const searchMarketplace = async () => {
    const q = marketplaceQuery.trim();
    if (!q) return;
    setMarketplaceLoading(true);
    setMarketplaceError(null);
    try {
      const response = await fetch(
        `/api/studio/extensions/marketplace?q=${encodeURIComponent(q)}`,
      );
      if (!response.ok) throw new Error(`Marketplace returned ${response.status}`);
      const data = (await response.json()) as { extensions?: StudioExtension[] };
      setMarketplaceResults(data.extensions || []);
    } catch (error) {
      setMarketplaceError(error instanceof Error ? error.message : String(error));
      setMarketplaceResults([]);
    } finally {
      setMarketplaceLoading(false);
    }
  };

  const handleInstall = async (ext: StudioExtension) => {
    setInstallingIds((prev) => new Set(prev).add(ext.id));
    try {
      if (ext.source === "vscode-marketplace") {
        await installExternalExtension(ext);
      } else {
        await installExtension(ext.id);
      }
      toast.success(`${ext.name} installed`);
      refresh();
    } catch (error) {
      toast.error(
        `Install failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setInstallingIds((prev) => {
        const next = new Set(prev);
        next.delete(ext.id);
        return next;
      });
    }
  };

  const handleToggle = (ext: StudioExtension) => {
    const nextEnabled = !installed[ext.id]?.enabled;
    setExtensionEnabled(ext.id, nextEnabled);
    toast.success(`${ext.name} ${nextEnabled ? "enabled" : "disabled"}`);
    refresh();
  };

  const handleUninstall = (ext: StudioExtension) => {
    uninstallExtension(ext.id);
    toast.success(`${ext.name} uninstalled`);
    if (selectedExt?.id === ext.id) setSelectedExt(null);
    refresh();
  };

  const handleSetTheme = (ext: StudioExtension) => {
    if (!ext.themeId) return;
    setActiveEditorTheme(ext.themeId);
    toast.success(`${ext.name} applied`);
    refresh();
  };

  const renderExtCard = (ext: StudioExtension, isInstalled: boolean) => {
    const state = installed[ext.id];
    const enabled = !!state?.enabled;
    const isThemeActive = !!ext.themeId && activeTheme === ext.themeId;

    return (
      <div
        key={ext.id}
        className="p-2 hover:bg-muted/40 rounded cursor-pointer border-b border-studio-border/50 last:border-0"
        onClick={() => setSelectedExt(ext)}
      >
        <div className="flex items-start gap-2">
          {ext.iconUrl && !brokenIconIds.has(ext.id) ? (
            <img
              src={ext.iconUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => markIconBroken(ext.id)}
              className="h-10 w-10 rounded bg-primary/10 object-cover shrink-0"
            />
          ) : (
            <div className="h-10 w-10 rounded bg-primary/10 flex items-center justify-center shrink-0 text-primary font-bold text-xs">
              {ext.publisher.substring(0, 2).toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1">
              <span className="text-xs font-medium text-foreground truncate">
                {ext.name}
              </span>
              {isInstalled && enabled && (
                <Check className="h-3 w-3 text-success shrink-0" />
              )}
              {isThemeActive && (
                <Palette className="h-3 w-3 text-primary shrink-0" />
              )}
            </div>
            <div className="text-[10px] text-muted-foreground">
              {ext.publisher} · v{ext.version}
            </div>
            <div className="text-[10px] text-muted-foreground truncate">
              {ext.description}
            </div>
            <div className="flex items-center gap-1 mt-1 flex-wrap">
              <Badge variant="outline" className="text-[9px] h-3.5 px-1 py-0">
                {ext.category}
              </Badge>
              <Badge variant="secondary" className="text-[9px] h-3.5 px-1 py-0">
                {ext.kind}
              </Badge>
              {ext.source === "vscode-marketplace" && (
                <Badge variant="outline" className="text-[9px] h-3.5 px-1 py-0 gap-1">
                  <Globe2 className="h-2.5 w-2.5" />
                  VS Code
                </Badge>
              )}
              {!!ext.installCount && (
                <span className="text-[9px] text-muted-foreground">
                  {Intl.NumberFormat().format(ext.installCount)} installs
                </span>
              )}
            </div>
          </div>
          <div
            className="shrink-0 flex flex-col gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {isInstalled ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[10px]"
                  onClick={() => handleToggle(ext)}
                  title={enabled ? "Disable" : "Enable"}
                >
                  {enabled ? (
                    <ToggleRight className="h-3 w-3 text-primary" />
                  ) : (
                    <ToggleLeft className="h-3 w-3" />
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[10px] text-destructive hover:text-destructive"
                  onClick={() => handleUninstall(ext)}
                  title="Uninstall"
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[10px]"
                onClick={() => handleInstall(ext)}
                disabled={installingIds.has(ext.id)}
              >
                {installingIds.has(ext.id) ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <>
                    <Download className="h-3 w-3 mr-1" />
                    Install
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  };

  if (selectedExt) {
    const isInstalled = !!installed[selectedExt.id];
    const enabled = !!installed[selectedExt.id]?.enabled;
    const isThemeActive =
      !!selectedExt.themeId && selectedExt.themeId === activeTheme;

    return (
      <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-studio-border shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6"
            onClick={() => setSelectedExt(null)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-xs font-medium text-foreground truncate">
            {selectedExt.name}
          </span>
        </div>
        <ScrollArea className="flex-1">
          <div className="p-3 space-y-3">
            <div className="flex items-start gap-3">
              {selectedExt.iconUrl && !brokenIconIds.has(selectedExt.id) ? (
                <img
                  src={selectedExt.iconUrl}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => markIconBroken(selectedExt.id)}
                  className="h-14 w-14 rounded-lg bg-primary/10 object-cover shrink-0"
                />
              ) : (
                <div className="h-14 w-14 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold text-lg shrink-0">
                  {selectedExt.publisher.substring(0, 2).toUpperCase()}
                </div>
              )}
              <div className="flex-1">
                <div className="text-sm font-semibold text-foreground">
                  {selectedExt.name}
                </div>
                <div className="text-xs text-muted-foreground">
                  {selectedExt.publisher}
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5">
                  v{selectedExt.version} · {selectedExt.category}
                </div>
                {selectedExt.source === "vscode-marketplace" && (
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    VS Code Marketplace
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              {isInstalled ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1 h-7 text-xs"
                    onClick={() => handleToggle(selectedExt)}
                  >
                    {enabled ? "Disable" : "Enable"}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    className="flex-1 h-7 text-xs"
                    onClick={() => handleUninstall(selectedExt)}
                  >
                    <Trash2 className="h-3 w-3 mr-1" />
                    Uninstall
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => handleInstall(selectedExt)}
                  disabled={installingIds.has(selectedExt.id)}
                >
                  {installingIds.has(selectedExt.id) ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                  ) : (
                    <Download className="h-3.5 w-3.5 mr-1" />
                  )}
                  Install
                </Button>
              )}
            </div>

            {isInstalled && enabled && selectedExt.themeId && (
              <Button
                size="sm"
                variant={isThemeActive ? "default" : "outline"}
                className="w-full h-7 text-xs gap-1.5"
                onClick={() => handleSetTheme(selectedExt)}
                disabled={isThemeActive}
              >
                <Palette className="h-3 w-3" />
                {isThemeActive ? "Current Editor Theme" : "Set Color Theme"}
              </Button>
            )}

            {selectedExt.marketplaceUrl && (
              <Button
                size="sm"
                variant="outline"
                className="w-full h-7 text-xs gap-1.5"
                onClick={() => window.open(selectedExt.marketplaceUrl, "_blank", "noopener,noreferrer")}
              >
                <ExternalLink className="h-3 w-3" />
                Open Marketplace Page
              </Button>
            )}

            <div className="flex flex-wrap gap-1">
              {selectedExt.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="text-[10px] h-4 px-1.5"
                >
                  {tag}
                </Badge>
              ))}
            </div>

            <div>
              <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider mb-2">
                Description
              </div>
              <div className="text-xs text-muted-foreground leading-relaxed">
                {selectedExt.description}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider mb-2">
                README
              </div>
              <div className="bg-studio-bg rounded p-2 text-xs text-muted-foreground font-mono whitespace-pre-wrap border border-studio-border">
                {selectedExt.readme}
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border">
      <div className="px-3 py-2 border-b border-studio-border shrink-0">
        <span className="text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">
          Extensions
        </span>
        <div className="mt-2 grid grid-cols-2 rounded-md border border-studio-border overflow-hidden">
          <button
            onClick={() => setSourceTab("native")}
            className={`h-7 text-xs transition-colors ${
              sourceTab === "native"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
          >
            Native
          </button>
          <button
            onClick={() => setSourceTab("marketplace")}
            className={`h-7 text-xs transition-colors ${
              sourceTab === "marketplace"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
          >
            VS Code
          </button>
        </div>
        <div className="mt-2 relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder={
              sourceTab === "native"
                ? "Search native extensions"
                : "Search VS Code Marketplace"
            }
            className="h-7 text-xs pl-7 bg-studio-bg border-studio-border"
            value={sourceTab === "native" ? searchQuery : marketplaceQuery}
            onChange={(event) =>
              sourceTab === "native"
                ? setSearchQuery(event.target.value)
                : setMarketplaceQuery(event.target.value)
            }
            onKeyDown={(event) => {
              if (event.key === "Enter" && sourceTab === "marketplace") {
                void searchMarketplace();
              }
            }}
          />
          {sourceTab === "native" && searchQuery && (
            <button
              className="absolute right-2 top-1/2 -translate-y-1/2"
              onClick={() => setSearchQuery("")}
            >
              <X className="h-3 w-3 text-muted-foreground" />
            </button>
          )}
          {sourceTab === "marketplace" && (
            <button
              className="absolute right-1 top-1/2 -translate-y-1/2 h-5 px-1.5 rounded text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted"
              onClick={() => void searchMarketplace()}
              disabled={marketplaceLoading}
            >
              {marketplaceLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                "Go"
              )}
            </button>
          )}
        </div>
        {sourceTab === "native" && (
          <div className="flex gap-1 mt-2 flex-wrap">
            {CATEGORIES.map((category) => (
              <button
                key={category}
                onClick={() => setSelectedCategory(category)}
                className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                  selectedCategory === category
                    ? "bg-primary text-primary-foreground border-primary"
                    : "border-studio-border text-muted-foreground hover:border-primary/50"
                }`}
              >
                {category}
              </button>
            ))}
          </div>
        )}
      </div>

      <ScrollArea className="flex-1">
        {sourceTab === "native" ? (
          <>
        {installedExtensions.length > 0 && (
          <div>
            <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border bg-studio-bg/50">
              Installed - {installedExtensions.length}
            </div>
            {installedExtensions.map((ext) => renderExtCard(ext, true))}
          </div>
        )}

        <div>
          <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border bg-studio-bg/50">
            Marketplace - {marketplaceExtensions.length}
          </div>
          {marketplaceExtensions.map((ext) => renderExtCard(ext, false))}
        </div>

        {visibleExtensions.length === 0 && (
          <div className="p-8 text-center text-xs text-muted-foreground">
            No extensions found for &quot;{searchQuery}&quot;
          </div>
        )}
          </>
        ) : (
          <div>
            <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border bg-studio-bg/50">
              VS Code Marketplace - {marketplaceResults.length}
            </div>
            {marketplaceError && (
              <div className="p-3 text-xs text-destructive border-b border-studio-border">
                {marketplaceError}
              </div>
            )}
            {marketplaceLoading && marketplaceResults.length === 0 && (
              <div className="p-8 flex items-center justify-center text-xs text-muted-foreground gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Searching Marketplace
              </div>
            )}
            {!marketplaceLoading &&
              !marketplaceError &&
              marketplaceResults.length === 0 && (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  Search the VS Code Marketplace to browse installable listings.
                </div>
              )}
            {marketplaceResults.map((ext) =>
              renderExtCard(ext, !!installed[ext.id]),
            )}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
