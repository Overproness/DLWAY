"use client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hubSelectClass } from "@/components/studio/datahub/ui/hub";
import type { SaveFilesAdapterConfig } from "@/lib/pipelines/adapters/saveFilesAdapter";
import { parseFolderPath } from "@/lib/pipelines/portability/folderPath";

const FieldLabel = ({ children, htmlFor }: { children: string; htmlFor?: string }) => (
  <Label htmlFor={htmlFor} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
    {children}
  </Label>
);

export function SaveFilesForm({ config, connectedPorts, update }: { config: SaveFilesAdapterConfig; connectedPorts: string[]; update: (config: SaveFilesAdapterConfig) => void }) {
  const folder = parseFolderPath(config.folder);
  const problem = !folder.ok ? folder.message : folder.segments.length === 0 ? "Give a folder inside the project folder, such as pipeline-output." : null;

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Writes what is connected into a folder inside your project&rsquo;s folder on disk. It needs the project folder open (Code view &rsaquo; Open Folder) and the browser&rsquo;s permission to write to it; if
        either is missing the step fails and says so.
      </p>

      <div className="space-y-1.5">
        <FieldLabel htmlFor="save-folder">Folder</FieldLabel>
        <Input id="save-folder" value={config.folder} onChange={(e) => update({ ...config, folder: e.target.value })} placeholder="pipeline-output" className="h-8 text-xs" maxLength={400} />
        {problem ? <p className="text-[11px] text-destructive">{problem}</p> : <p className="text-[10px] text-muted-foreground">Relative to the project folder. Created if it doesn&rsquo;t exist. It can&rsquo;t leave the project folder or use .git or .dlway.</p>}
      </div>

      <div className="space-y-1.5">
        <FieldLabel htmlFor="save-existing">If a file with the same name is already there</FieldLabel>
        <select id="save-existing" className={`${hubSelectClass} w-full`} value={config.onExisting} onChange={(e) => update({ ...config, onExisting: e.target.value as SaveFilesAdapterConfig["onExisting"] })}>
          <option value="rename">Keep it, add a number to the new file</option>
          <option value="replace">Replace it</option>
        </select>
      </div>

      {(connectedPorts.includes("data") || connectedPorts.length === 0) && (
        <div className="space-y-1.5">
          <FieldLabel htmlFor="save-format">A dataset is saved as</FieldLabel>
          <select id="save-format" className={`${hubSelectClass} w-full`} value={config.dataFormat} onChange={(e) => update({ ...config, dataFormat: e.target.value as SaveFilesAdapterConfig["dataFormat"] })}>
            <option value="original">The file it is stored as</option>
            <option value="csv">A CSV file</option>
          </select>
        </div>
      )}

      <p className="text-[10px] text-muted-foreground">
        A dataset is saved as one file; an export&rsquo;s files go into a folder named after it; a model as a .dlway-model.json file; metrics as a .metrics.json file. Connect any of them, none is required, but at least
        one is.
      </p>
    </>
  );
}
