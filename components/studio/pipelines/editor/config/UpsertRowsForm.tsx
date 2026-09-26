"use client";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { UpsertRowsAdapterConfig } from "@/lib/pipelines/adapters/upsertRowsAdapter";
import { OutputDatasetSection } from "./OutputDatasetSection";

export function UpsertRowsForm({ config, upstreamDatasetId, update }: { config: UpsertRowsAdapterConfig; upstreamDatasetId: string | undefined; update: (config: UpsertRowsAdapterConfig) => void }) {
  const id = useId();
  // Kept as typed (a trailing comma, a half-finished name); the settings take the names as soon as they are readable.
  const [keys, setKeys] = useState(config.keyColumns.join(", "));

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Merges the connected rows into a table by key: a row whose key is already in the table replaces it, and a row with a new key is added. Everything else stays. Each change is a new
        version of the table, so its history is its versions. Put it after &ldquo;New Rows&rdquo; to keep a table up to date from data that arrives in pieces.
      </p>

      <div className="space-y-1">
        <Label htmlFor={`${id}-keys`} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Key columns
        </Label>
        <Input
          id={`${id}-keys`}
          value={keys}
          onChange={(e) => {
            setKeys(e.target.value);
            update({ ...config, keyColumns: e.target.value.split(",").map((c) => c.trim()).filter(Boolean) });
          }}
          placeholder="id"
          className="h-8 text-xs"
        />
        <p className="text-[10px] text-muted-foreground">
          Comma-separated columns that identify a row (a combination works). Required. A row with an empty key can&rsquo;t be matched, so the step fails rather than guess.
        </p>
        {config.keyColumns.length === 0 && <p className="text-[11px] text-destructive">Add at least one key column.</p>}
      </div>

      <p className="rounded-md border border-border bg-card/55 p-2.5 text-[10px] leading-snug text-muted-foreground">
        Merging the same rows again gives the same table, so a retry can&rsquo;t duplicate anything, and when nothing changes no new version is added. If the new rows repeat a key, the last one is used.
        Columns the table doesn&rsquo;t have yet are added. Rows removed from the source are not removed from the table.
      </p>

      <OutputDatasetSection
        value={config.output}
        onChange={(output) => update({ ...config, output })}
        excludeDatasetIds={upstreamDatasetId ? [upstreamDatasetId] : []}
        defaultNameHint="<dataset> (table)"
      />
    </>
  );
}
