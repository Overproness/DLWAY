import { useState, useMemo } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Search, Star, Download, Check, X, ChevronLeft,
  Loader2, ToggleLeft, Trash2
} from "lucide-react";
import { toast } from "sonner";

type ExtCategory = "All" | "Languages" | "Linters" | "Formatters" | "Themes" | "AI" | "Debuggers" | "Other";

interface Extension {
  id: string;
  name: string;
  publisher: string;
  description: string;
  version: string;
  installs: string;
  rating: number;
  category: ExtCategory;
  tags: string[];
  enabled?: boolean;
  installing?: boolean;
  readme?: string;
}

const INSTALLED_EXTENSIONS: Extension[] = [
  {
    id: "ms-python.python", name: "Python", publisher: "Microsoft",
    description: "IntelliSense, linting, debugging, code navigation, code formatting, refactoring, variable explorer, test explorer, and more.",
    version: "2024.22.2", installs: "75.5M", rating: 4.7, category: "Languages", tags: ["python", "intellisense"], enabled: true,
    readme: "# Python Extension\n\nProvides rich support for the Python language, including features like IntelliSense (Pylance), linting, debugging, code navigation, code formatting, refactoring, variable explorer, test explorer, and more.\n\n## Features\n- IntelliSense via Pylance\n- Linting via pylint, flake8\n- Debugging\n- Jupyter Notebook support"
  },
  {
    id: "ms-python.pylance", name: "Pylance", publisher: "Microsoft",
    description: "A performant, feature-rich language server for Python in VS Code.",
    version: "2024.12.1", installs: "30.1M", rating: 4.5, category: "Languages", tags: ["python", "language-server"], enabled: true,
    readme: "# Pylance\n\nPylance is an extension that works alongside Python in VS Code to provide performant language support.\n\n## Features\n- Type checking\n- Auto-imports\n- Code completion\n- Signature help"
  },
  {
    id: "eamodio.gitlens", name: "GitLens — Git supercharged", publisher: "GitKraken",
    description: "Supercharge Git within VS Code — Visualize code authorship at a glance via Git blame annotations and CodeLens.",
    version: "15.5.1", installs: "25.8M", rating: 4.6, category: "Other", tags: ["git", "blame"], enabled: true,
    readme: "# GitLens\n\nGitLens supercharges the Git capabilities built into VS Code. It helps you to visualize code authorship at a glance via Git blame annotations and CodeLens."
  },
  {
    id: "ms-toolsai.jupyter", name: "Jupyter", publisher: "Microsoft",
    description: "Jupyter notebook support, interactive programming and computing that supports Intellisense, debugging and more.",
    version: "2024.11.0", installs: "55.2M", rating: 4.3, category: "Other", tags: ["jupyter", "notebook"], enabled: true,
    readme: "# Jupyter\n\nJupyter notebook support, interactive programming and computing that supports Intellisense, debugging, and more."
  },
];

const MARKETPLACE_EXTENSIONS: Extension[] = [
  {
    id: "github.copilot", name: "GitHub Copilot", publisher: "GitHub",
    description: "Your AI pair programmer. Get AI-based suggestions in real time.",
    version: "1.245.1", installs: "20.3M", rating: 4.2, category: "AI", tags: ["ai", "copilot", "autocomplete"],
    readme: "# GitHub Copilot\n\nGitHub Copilot is an AI pair programmer that offers autocomplete-style suggestions as you code."
  },
  {
    id: "ms-python.black-formatter", name: "Black Formatter", publisher: "Microsoft",
    description: "Formatting support for Python files using the Black formatter.",
    version: "2024.4.0", installs: "5.8M", rating: 4.4, category: "Formatters", tags: ["python", "formatter", "black"],
    readme: "# Black Formatter\n\nA VS Code extension with support for the Black formatter."
  },
  {
    id: "ms-python.isort", name: "isort", publisher: "Microsoft",
    description: "Import Organization support for Python files using isort.",
    version: "2023.10.1", installs: "3.2M", rating: 4.3, category: "Formatters", tags: ["python", "imports"],
    readme: "# isort\n\nA VS Code extension with support for the isort import sorter."
  },
  {
    id: "njpwerner.autodocstring", name: "autoDocstring", publisher: "Nils Werner",
    description: "Generates python docstrings automatically.",
    version: "0.6.1", installs: "4.1M", rating: 4.5, category: "Other", tags: ["python", "docstring"],
    readme: "# autoDocstring\n\nVisual Studio Code extension to quickly generate docstrings for python functions."
  },
  {
    id: "mechatroner.rainbow-csv", name: "Rainbow CSV", publisher: "mechatroner",
    description: "Highlight CSV and TSV files, Run SQL-like queries.",
    version: "3.12.0", installs: "6.7M", rating: 4.7, category: "Languages", tags: ["csv", "rainbow"],
    readme: "# Rainbow CSV\n\nHighlight columns in comma-separated (CSV) and tab-separated (TSV) files in different colors."
  },
  {
    id: "ms-python.mypy-type-checker", name: "Mypy Type Checker", publisher: "Microsoft",
    description: "Type checking support for Python files using Mypy.",
    version: "2023.6.0", installs: "1.8M", rating: 4.2, category: "Linters", tags: ["python", "types", "mypy"],
    readme: "# Mypy Type Checker\n\nA VS Code extension with support for the mypy type checker."
  },
  {
    id: "charliermarsh.ruff", name: "Ruff", publisher: "Astral Software",
    description: "A VS Code extension with support for the Ruff linter.",
    version: "2024.50.0", installs: "2.4M", rating: 4.8, category: "Linters", tags: ["python", "linter", "ruff"],
    readme: "# Ruff\n\nAn extremely fast Python linter and code formatter, written in Rust."
  },
  {
    id: "pkief.material-icon-theme", name: "Material Icon Theme", publisher: "Philipp Kief",
    description: "Material Design Icons for Visual Studio Code.",
    version: "5.11.0", installs: "19.1M", rating: 4.8, category: "Themes", tags: ["icons", "theme"],
    readme: "# Material Icon Theme\n\nGet the Material Design icons into your VS Code."
  },
  {
    id: "github.github-vscode-theme", name: "GitHub Theme", publisher: "GitHub",
    description: "GitHub's VS Code themes.",
    version: "6.3.4", installs: "10.5M", rating: 4.6, category: "Themes", tags: ["theme", "github"],
    readme: "# GitHub VS Code Theme\n\nGitHub's VS Code themes."
  },
  {
    id: "ms-python.debugpy", name: "Python Debugger", publisher: "Microsoft",
    description: "Python Debugger extension for VS Code.",
    version: "2024.14.0", installs: "8.9M", rating: 4.4, category: "Debuggers", tags: ["python", "debugger"],
    readme: "# Python Debugger\n\nA VS Code extension that supports Python debugging with debugpy."
  },
];

const CATEGORIES: ExtCategory[] = ["All", "Languages", "Linters", "Formatters", "Themes", "AI", "Debuggers", "Other"];

export function ExtensionsView() {
  const [installedExts, setInstalledExts] = useState<Extension[]>(INSTALLED_EXTENSIONS);
  const [marketplaceExts, setMarketplaceExts] = useState<Extension[]>(MARKETPLACE_EXTENSIONS);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<ExtCategory>("All");
  const [selectedExt, setSelectedExt] = useState<Extension | null>(null);
  const [installingIds, setInstallingIds] = useState<Set<string>>(new Set());

  const filteredInstalled = useMemo(() => {
    return installedExts.filter(e => {
      const matchesSearch = !searchQuery || e.name.toLowerCase().includes(searchQuery.toLowerCase()) || e.description.toLowerCase().includes(searchQuery.toLowerCase()) || e.tags.some(t => t.includes(searchQuery.toLowerCase()));
      const matchesCat = selectedCategory === "All" || e.category === selectedCategory;
      return matchesSearch && matchesCat;
    });
  }, [installedExts, searchQuery, selectedCategory]);

  const filteredMarketplace = useMemo(() => {
    return marketplaceExts.filter(e => {
      const matchesSearch = !searchQuery || e.name.toLowerCase().includes(searchQuery.toLowerCase()) || e.description.toLowerCase().includes(searchQuery.toLowerCase()) || e.tags.some(t => t.includes(searchQuery.toLowerCase()));
      const matchesCat = selectedCategory === "All" || e.category === selectedCategory;
      return matchesSearch && matchesCat;
    });
  }, [marketplaceExts, searchQuery, selectedCategory]);

  const installExt = (ext: Extension) => {
    setInstallingIds(prev => new Set(prev).add(ext.id));
    setTimeout(() => {
      setMarketplaceExts(prev => prev.filter(e => e.id !== ext.id));
      setInstalledExts(prev => [...prev, { ...ext, enabled: true }]);
      setInstallingIds(prev => { const s = new Set(prev); s.delete(ext.id); return s; });
      toast.success(`Extension '${ext.name}' installed successfully`);
    }, 1500);
  };

  const toggleExt = (ext: Extension) => {
    setInstalledExts(prev => prev.map(e => e.id === ext.id ? { ...e, enabled: !e.enabled } : e));
    toast.success(`${ext.name} ${ext.enabled ? "disabled" : "enabled"}`);
  };

  const uninstallExt = (ext: Extension) => {
    setInstalledExts(prev => prev.filter(e => e.id !== ext.id));
    setMarketplaceExts(prev => [...prev, { ...ext, enabled: undefined }]);
    toast.success(`Uninstalled '${ext.name}'`);
    if (selectedExt?.id === ext.id) setSelectedExt(null);
  };

  const renderStars = (rating: number) => {
    return "★".repeat(Math.round(rating)) + "☆".repeat(5 - Math.round(rating));
  };

  const renderExtCard = (ext: Extension, isInstalled: boolean) => (
    <div
      key={ext.id}
      className="p-2 hover:bg-muted/40 rounded cursor-pointer border-b border-studio-border/50 last:border-0"
      onClick={() => setSelectedExt(ext)}
    >
      <div className="flex items-start gap-2">
        <div className="h-10 w-10 rounded bg-primary/10 flex items-center justify-center shrink-0 text-primary font-bold text-xs">
          {ext.publisher.substring(0, 2).toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1">
            <span className="text-xs font-medium text-foreground truncate">{ext.name}</span>
            {isInstalled && ext.enabled && (
              <Check className="h-3 w-3 text-green-400 shrink-0" />
            )}
          </div>
          <div className="text-[10px] text-muted-foreground">{ext.publisher}</div>
          <div className="text-[10px] text-muted-foreground truncate">{ext.description}</div>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[9px] text-yellow-400">{renderStars(ext.rating)}</span>
            <span className="text-[9px] text-muted-foreground">{ext.installs}</span>
            <Badge variant="outline" className="text-[9px] h-3.5 px-1 py-0">{ext.category}</Badge>
          </div>
        </div>
        <div className="shrink-0 flex flex-col gap-1" onClick={e => e.stopPropagation()}>
          {isInstalled ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[10px]"
                onClick={() => toggleExt(ext)}
                title={ext.enabled ? "Disable" : "Enable"}
              >
                <ToggleLeft className="h-3 w-3" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[10px] text-destructive hover:text-destructive"
                onClick={() => uninstallExt(ext)}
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
              onClick={() => installExt(ext)}
              disabled={installingIds.has(ext.id)}
            >
              {installingIds.has(ext.id) ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <><Download className="h-3 w-3 mr-1" />Install</>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  // Extension detail view
  if (selectedExt) {
    const isInstalled = installedExts.some(e => e.id === selectedExt.id);
    return (
      <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-studio-border shrink-0">
          <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setSelectedExt(null)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-xs font-medium text-foreground">{selectedExt.name}</span>
        </div>
        <ScrollArea className="flex-1">
          <div className="p-3 space-y-3">
            <div className="flex items-start gap-3">
              <div className="h-14 w-14 rounded-lg bg-primary/10 flex items-center justify-center text-primary font-bold text-lg shrink-0">
                {selectedExt.publisher.substring(0, 2).toUpperCase()}
              </div>
              <div className="flex-1">
                <div className="text-sm font-semibold text-foreground">{selectedExt.name}</div>
                <div className="text-xs text-muted-foreground">{selectedExt.publisher}</div>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] text-yellow-400">{renderStars(selectedExt.rating)}</span>
                  <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                    <Star className="h-2.5 w-2.5" />{selectedExt.rating}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{selectedExt.installs} installs</span>
                </div>
                <div className="text-[10px] text-muted-foreground mt-0.5">v{selectedExt.version}</div>
              </div>
            </div>

            <div className="flex gap-2">
              {isInstalled ? (
                <>
                  <Button size="sm" variant="outline" className="flex-1 h-7 text-xs" onClick={() => toggleExt(installedExts.find(e => e.id === selectedExt.id)!)}>
                    <ToggleLeft className="h-3 w-3 mr-1" />
                    {installedExts.find(e => e.id === selectedExt.id)?.enabled ? "Disable" : "Enable"}
                  </Button>
                  <Button size="sm" variant="destructive" className="flex-1 h-7 text-xs" onClick={() => uninstallExt(installedExts.find(e => e.id === selectedExt.id)!)}>
                    <Trash2 className="h-3 w-3 mr-1" /> Uninstall
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => { installExt(selectedExt); setSelectedExt(null); }}
                  disabled={installingIds.has(selectedExt.id)}
                >
                  {installingIds.has(selectedExt.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : <Download className="h-3.5 w-3.5 mr-1" />}
                  Install
                </Button>
              )}
            </div>

            <div className="flex flex-wrap gap-1">
              {selectedExt.tags.map(tag => (
                <Badge key={tag} variant="secondary" className="text-[10px] h-4 px-1.5">{tag}</Badge>
              ))}
            </div>

            <div>
              <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider mb-2">Description</div>
              <div className="text-xs text-muted-foreground leading-relaxed">{selectedExt.description}</div>
            </div>

            {selectedExt.readme && (
              <div>
                <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider mb-2">README</div>
                <div className="bg-studio-bg rounded p-2 text-xs text-muted-foreground font-mono whitespace-pre-wrap border border-studio-border">
                  {selectedExt.readme}
                </div>
              </div>
            )}

            <div>
              <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider mb-2">Extension Info</div>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Version</span>
                  <span className="text-foreground font-mono">{selectedExt.version}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Publisher</span>
                  <span className="text-foreground">{selectedExt.publisher}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Category</span>
                  <span className="text-foreground">{selectedExt.category}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Installs</span>
                  <span className="text-foreground">{selectedExt.installs}</span>
                </div>
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border">
      {/* Header */}
      <div className="px-3 py-2 border-b border-studio-border shrink-0">
        <span className="text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">Extensions</span>
        <div className="mt-2 relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search Extensions in Marketplace"
            className="h-7 text-xs pl-7 bg-studio-bg border-studio-border"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button className="absolute right-2 top-1/2 -translate-y-1/2" onClick={() => setSearchQuery("")}>
              <X className="h-3 w-3 text-muted-foreground" />
            </button>
          )}
        </div>
        {/* Category chips */}
        <div className="flex gap-1 mt-2 flex-wrap">
          {CATEGORIES.map(cat => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                selectedCategory === cat
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-studio-border text-muted-foreground hover:border-primary/50"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <ScrollArea className="flex-1">
        {/* Installed */}
        {filteredInstalled.length > 0 && (
          <div>
            <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border bg-studio-bg/50">
              INSTALLED — {filteredInstalled.length}
            </div>
            {filteredInstalled.map(ext => renderExtCard(ext, true))}
          </div>
        )}

        {/* Marketplace */}
        {filteredMarketplace.length > 0 && (
          <div>
            <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border bg-studio-bg/50">
              {searchQuery ? `RESULTS — ${filteredMarketplace.length}` : "POPULAR FOR ML/AI"}
            </div>
            {filteredMarketplace.map(ext => renderExtCard(ext, false))}
          </div>
        )}

        {filteredInstalled.length === 0 && filteredMarketplace.length === 0 && (
          <div className="p-8 text-center text-xs text-muted-foreground">
            No extensions found for "{searchQuery}"
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
