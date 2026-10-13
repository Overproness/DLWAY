"use client";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ReplacePartitionsAdapterConfig } from "@/lib/pipelines/adapters/replacePartitionsAdapter";
import { OutputDatasetSection } from "./OutputDatasetSection";

export function ReplacePartitionsForm({ config, upstreamDatasetId, update }: { config: ReplacePartitionsAdapterConfig; upstreamDatasetId: string | undefined; update: (config: ReplacePartitionsAdapterConfig) => void }) {
  const id = useId();

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Keeps a table in partitions. The value in the partition column says which partition each incoming row belongs to; every row the table already has in a partition that arrives again is replaced by the arriving rows of
        it, and partitions that don&rsquo;t arrive stay as they are. Each change is a new version of the table.
      </p>

      <div className="space-y-1">
        <Label htmlFor={`${id}-column`} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Partition column
        </Label>
        <Input id={`${id}-column`} value={config.partitionColumn} onChange={(e) => update({ ...config, partitionColumn: e.target.value })} placeholder="month" className="h-8 text-xs" />
        <p className="text-[10px] text-muted-foreground">A column such as a month, a day or a region. Every incoming row needs a value in it, a row without one can&rsquo;t say which partition to replace, so the step fails rather than guess.</p>
        {!config.partitionColumn.trim() && <p className="text-[11px] text-destructive">Name the partition column.</p>}
      </div>

      <p className="rounded-md border border-border bg-card/55 p-2.5 text-[10px] leading-snug text-muted-foreground">
        Running the same period again gives the same table, so a retry or a repeated backfill window can&rsquo;t duplicate anything, and when nothing changes no version is added. Unlike Upsert Rows, a row that is gone from the
        source is gone from its partition too. Replaced partitions keep their place in the table; new ones are added at the end. Columns the table doesn&rsquo;t have yet are added.
      </p>

      <OutputDatasetSection value={config.output} onChange={(output) => update({ ...config, output })} excludeDatasetIds={upstreamDatasetId ? [upstreamDatasetId] : []} defaultNameHint="<dataset> (partitioned)" />
    </>
  );
}
