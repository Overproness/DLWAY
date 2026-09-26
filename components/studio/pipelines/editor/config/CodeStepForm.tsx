"use client";
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import type { RunCodeAdapterConfig } from "@/lib/pipelines/adapters/runCodeAdapter";
import { codeContentHash, collectLocalDependencies, isCodeTrusted, JS_TEMPLATE, PYTHON_TEMPLATE } from "@/lib/pipelines/code/codeSnapshot";
import { listProjectScripts, readProjectFilesNow } from "@/lib/pipelines/code/projectFiles";
import type { CodeRuntime } from "@/lib/pipelines/ml/codeRun";
import { MAX_EXTRA_CODE_PORTS, runCodeAdapterConfigSchema } from "@/lib/pipelines/schemas";
import { OutputDatasetSection } from "./OutputDatasetSection";

function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <Label htmlFor={htmlFor} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </Label>
  );
}

type ParamValue = string | number | boolean;

/** "true"/"false" and numeric text keep their type, so a script's `params.threshold` is a number. */
function parseParam(raw: string): ParamValue {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed !== "" && Number.isFinite(Number(trimmed))) return Number(trimmed);
  return raw;
}

/** The fields whose change makes any earlier trust stale — editing them clears it at once, so the
 *  step's summary can say "not trusted" without hashing. The hash is still checked when the step runs. */
type ContentPatch = Partial<Pick<RunCodeAdapterConfig, "runtime" | "code" | "source" | "files" | "packages" | "inputNames" | "outputNames">>;

/** What is typed into a names field, split into names; `problem` says what is wrong with them, when something is. */
function parseNames(raw: string, key: "inputNames" | "outputNames"): { names: string[]; problem: string | null } {
  const names = raw.split(",").map((n) => n.trim()).filter(Boolean);
  const checked = runCodeAdapterConfigSchema.shape[key].safeParse(names);
  return { names, problem: checked.success ? null : (checked.error.issues[0]?.message ?? "Those names can't be used.") };
}

/** Datasets besides "data" and "output" the script reads and produces, each a port of the step. */
function ExtraPorts({ config, changeContent }: { config: RunCodeAdapterConfig; changeContent: (patch: ContentPatch) => void }) {
  const id = useId();
  // What is typed is kept as typed (a trailing comma, a half-finished name); the settings only take names that are valid.
  const [drafts, setDrafts] = useState({ inputNames: (config.inputNames ?? []).join(", "), outputNames: (config.outputNames ?? []).join(", ") });
  const field = (key: "inputNames" | "outputNames", label: string, placeholder: string) => {
    const { problem } = parseNames(drafts[key], key);
    return (
      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
        <Input
          id={`${id}-${key}`}
          value={drafts[key]}
          placeholder={placeholder}
          className="h-8 text-xs"
          onChange={(e) => {
            const raw = e.target.value;
            setDrafts((d) => ({ ...d, [key]: raw }));
            const parsed = parseNames(raw, key);
            if (!parsed.problem) changeContent({ [key]: parsed.names.length > 0 ? parsed.names : undefined });
          }}
        />
        {problem && <p className="text-[11px] text-destructive">{problem}</p>}
      </div>
    );
  };
  const outputs = config.outputNames ?? [];
  const js = config.runtime === "javascript";
  return (
    <div className="space-y-2 rounded-md border border-border bg-card/55 p-2.5">
      <FieldLabel>More inputs and outputs (optional)</FieldLabel>
      {field("inputNames", "Extra inputs", "lookup, regions")}
      {field("outputNames", "Extra outputs", "summary, rejects")}
      <p className="text-[10px] leading-snug text-muted-foreground">
        Each name becomes a connection point on the step (up to {MAX_EXTRA_CODE_PORTS} of each). The script reads them as <code>inputs.name</code> — <code>{js ? "data" : "df"}</code> stays the main input.
        {outputs.length > 0 ? (
          <>
            {" "}
            With extra outputs the script {js ? "returns" : "assigns to df"} an object with one array of rows per output:{" "}
            <code>{js ? "return " : "df = "}{`{ output: rows, ${outputs.map((n) => `${n}: rows`).join(", ")} }`}</code>.
          </>
        ) : (
          " Without any, the script returns its rows as before."
        )}{" "}
        Changing a name asks for the code to be trusted again.
      </p>
    </div>
  );
}

export function CodeStepForm({ config, upstreamDatasetId, update }: { config: RunCodeAdapterConfig; upstreamDatasetId: string | undefined; update: (config: RunCodeAdapterConfig) => void }) {
  const id = useId();
  const [trusted, setTrusted] = useState<boolean | null>(null);
  const [importPath, setImportPath] = useState("");
  const [importNote, setImportNote] = useState<string | null>(null);
  const scripts = listProjectScripts(config.projectId, config.runtime);
  const paramEntries = Object.entries(config.params);
  const datasetName = useDatasetStore((s) => (upstreamDatasetId ? s.datasets[upstreamDatasetId]?.name : undefined));

  // Whether the recorded trust still matches the code as it is now.
  useEffect(() => {
    let cancelled = false;
    void isCodeTrusted(config, config.trust).then((ok) => {
      if (!cancelled) setTrusted(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [config]);

  const changeContent = (patch: ContentPatch) => update({ ...config, ...patch, trust: undefined });

  const changeRuntime = (runtime: CodeRuntime) => {
    if (runtime === config.runtime) return;
    const untouched = config.code === JS_TEMPLATE || config.code === PYTHON_TEMPLATE;
    changeContent({ runtime, code: untouched ? (runtime === "python" ? PYTHON_TEMPLATE : JS_TEMPLATE) : config.code, files: undefined, source: { origin: "inline" } });
    setImportPath("");
    setImportNote(null);
  };

  const importFile = () => {
    if (!importPath) return;
    // The files as the Code editor has them right now — edits not saved yet included — when it has this project open.
    const { contents, source, unsaved } = readProjectFilesNow(config.projectId);
    const code = contents[importPath];
    if (code === undefined) return setImportNote(`"${importPath}" is no longer in the project.`);
    const deps = config.runtime === "javascript" ? collectLocalDependencies(importPath, contents) : { files: {}, unresolved: [] as string[] };
    const count = Object.keys(deps.files).length;
    const unsavedCopied = [importPath, ...Object.keys(deps.files)].filter((path) => unsaved.has(path));
    changeContent({ code, source: { origin: "project-file", path: importPath, importedAt: Date.now() }, files: count > 0 ? deps.files : undefined });
    setImportNote(
      `Copied "${importPath}" ${source === "editor" ? "as it is in the Code editor now" : "as saved in the project"}${count > 0 ? ` with ${count} local file${count === 1 ? "" : "s"} it requires` : ""}. Later edits to the file do not change this step.` +
        (unsavedCopied.length > 0 ? ` It includes changes not saved to the file yet (${unsavedCopied.join(", ")}) — save them in the editor too, or the file will differ from this copy.` : "") +
        (deps.unresolved.length > 0 ? ` Not found: ${deps.unresolved.join(", ")} — the script would fail on ${deps.unresolved.length === 1 ? "it" : "them"}.` : ""),
    );
  };

  const setParams = (entries: [string, ParamValue][]) => update({ ...config, params: Object.fromEntries(entries) });
  const renameParam = (index: number, name: string) => setParams(paramEntries.map(([k, v], i) => (i === index ? [name, v] : [k, v])));
  const revalueParam = (index: number, raw: string) => setParams(paramEntries.map(([k, v], i) => (i === index ? [k, parseParam(raw)] : [k, v])));
  const removeParam = (index: number) => setParams(paramEntries.filter((_, i) => i !== index));
  const addParam = () => {
    let name = "param";
    for (let n = 1; name in config.params; n++) name = `param${n}`;
    setParams([...paramEntries, [name, ""]]);
  };

  const trust = async () => {
    const codeHash = await codeContentHash(config);
    update({ ...config, trust: { codeHash, trustedAt: Date.now() } });
  };

  const fileCount = Object.keys(config.files ?? {}).length;

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <FieldLabel htmlFor={`${id}-runtime`}>Language</FieldLabel>
          <select id={`${id}-runtime`} className={`${hubSelectClass} w-full`} value={config.runtime} onChange={(e) => changeRuntime(e.target.value as CodeRuntime)}>
            <option value="javascript">JavaScript</option>
            <option value="python">Python</option>
          </select>
        </div>
        <div className="space-y-1">
          <FieldLabel htmlFor={`${id}-timeout`}>Stop after (seconds)</FieldLabel>
          <Input id={`${id}-timeout`} type="number" min={1} max={600} value={config.timeoutSec} onChange={(e) => update({ ...config, timeoutSec: Math.max(1, Math.min(600, Math.trunc(Number(e.target.value) || 60))) })} className="h-8 text-xs" />
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground">
        {config.runtime === "javascript" ? (
          <>
            Your script gets <code>data</code> (the rows as objects) and <code>params</code>. <strong>Return</strong> the rows this step should output — an array of objects. <code>console.log</code> goes to the job log.
          </>
        ) : (
          <>
            Your script gets <code>df</code> (the rows as a list of dicts) and <code>params</code>. <strong>Assign</strong> the output rows — a list of dicts — back to <code>df</code>. <code>print</code> goes to the job log.
          </>
        )}
        {datasetName ? ` The rows come from ${datasetName}.` : ""}
      </p>

      <div className="space-y-1.5 rounded-md border border-border bg-card/55 p-2.5">
        <FieldLabel>Import a script from the project</FieldLabel>
        {scripts.length === 0 ? (
          <p className="text-[10px] text-muted-foreground">No saved {config.runtime === "python" ? ".py" : ".js / .ts"} files in this project&rsquo;s Code editor. Write the script below instead.</p>
        ) : (
          <div className="flex items-center gap-1.5">
            <select aria-label="Project script" className={`${hubSelectClass} min-w-0 flex-1`} value={importPath} onChange={(e) => setImportPath(e.target.value)}>
              <option value="">Choose a file…</option>
              {scripts.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
            <button type="button" onClick={importFile} disabled={!importPath} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50">
              Copy into step
            </button>
          </div>
        )}
        {importNote && <p className="text-[10px] leading-snug text-muted-foreground">{importNote}</p>}
        {config.source.origin === "project-file" && !importNote && (
          <p className="text-[10px] text-muted-foreground">
            Copied from &ldquo;{config.source.path}&rdquo;{config.source.importedAt ? ` on ${new Date(config.source.importedAt).toLocaleString()}` : ""}
            {fileCount > 0 ? ` with ${fileCount} local file${fileCount === 1 ? "" : "s"}` : ""}. The step keeps its own copy.
          </p>
        )}
      </div>

      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-code`}>Code</FieldLabel>
        <textarea
          id={`${id}-code`}
          value={config.code}
          onChange={(e) => changeContent({ code: e.target.value, source: config.source.origin === "project-file" ? { ...config.source, origin: "inline", path: undefined } : config.source })}
          spellCheck={false}
          rows={14}
          className="w-full resize-y rounded-md border border-border bg-background p-2 font-mono text-[11px] leading-snug"
        />
      </div>

      {config.runtime === "python" && (
        <div className="space-y-1">
          <FieldLabel htmlFor={`${id}-packages`}>Pyodide packages to load first (optional)</FieldLabel>
          <Input
            id={`${id}-packages`}
            value={(config.packages ?? []).join(", ")}
            onChange={(e) => {
              const packages = e.target.value.split(",").map((p) => p.trim()).filter(Boolean);
              changeContent({ packages: packages.length > 0 ? packages : undefined });
            }}
            placeholder="numpy, pandas"
            className="h-8 text-xs"
          />
          <p className="text-[10px] text-muted-foreground">Built-in Pyodide packages only. The first Python run downloads the runtime, which takes a while.</p>
        </div>
      )}

      <ExtraPorts config={config} changeContent={changeContent} />

      <div className="space-y-1.5">
        <FieldLabel>Settings passed to the script (<code>params</code>)</FieldLabel>
        {paramEntries.map(([name, value], index) => (
          <div key={index} className="flex items-center gap-1.5">
            <Input aria-label={`Setting name ${index + 1}`} value={name} onChange={(e) => renameParam(index, e.target.value)} className="h-8 w-32 text-xs" />
            <Input aria-label={`Setting value ${index + 1}`} value={String(value)} onChange={(e) => revalueParam(index, e.target.value)} className="h-8 min-w-0 flex-1 text-xs" />
            <button type="button" onClick={() => removeParam(index)} className="rounded px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-destructive" aria-label={`Remove setting ${index + 1}`}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" onClick={addParam} className="rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted/50">
          Add a setting
        </button>
        <p className="text-[10px] text-muted-foreground">Numbers and true/false keep their type. Changing a setting does not need the code to be trusted again.</p>
      </div>

      <div className={`space-y-1.5 rounded-md border p-2.5 ${trusted ? "border-hub-success/40 bg-hub-success/5" : "border-hub-warn/50 bg-hub-warn/5"}`}>
        <FieldLabel>Trust</FieldLabel>
        <p className="text-[11px] leading-snug text-muted-foreground">
          This code runs in a browser worker: separate from the page, but <strong>not a security boundary</strong> — it can make network requests and use as much CPU and memory as the browser allows.
          It runs only after you trust this exact code; any edit to the script, its files or its packages asks again.
        </p>
        {trusted ? (
          <p className="text-[11px] font-medium text-hub-success">Trusted{config.trust ? ` on ${new Date(config.trust.trustedAt).toLocaleString()}` : ""} — this exact code will run.</p>
        ) : (
          <>
            <p className="text-[11px] font-medium text-hub-warn">Not trusted — the step will not run yet.</p>
            <button type="button" onClick={() => void trust()} disabled={!config.code.trim()} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50">
              I have read this code and trust it
            </button>
          </>
        )}
      </div>

      <OutputDatasetSection
        value={config.output}
        onChange={(output) => update({ ...config, output })}
        excludeDatasetIds={upstreamDatasetId ? [upstreamDatasetId] : []}
        defaultNameHint="<input dataset> (code)"
      />
    </>
  );
}
