// A MongoDB collection read in `_id` order, the same idea as the SQL adapters' key paging: `find().skip().limit()` with no sort returns documents in
// whatever order the storage engine likes, and a document inserted or deleted ahead of the cursor moves every later page. Each page here starts
// right after the last `_id` of the one before and stops at the highest `_id` there was when the reading began. Only `_id` is a key MongoDB
// guarantees on every document; it may be an ObjectId, a number or a string — all three travel to the browser and back as text or a number.

import { rowsFromRecords } from "../rows";
import type { AdapterPreviewOptions, DatabaseRowsResult, TableMeta } from "../types";
import type { PagingValue } from "../keysetPaging";

/** What the driver needs to rebuild a key from the text it travelled as. */
interface IdKind {
  objectId: boolean;
  date: boolean;
  number: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Collection = any;

const isObjectId = (value: unknown): boolean => typeof value === "object" && value !== null && typeof (value as { toHexString?: unknown }).toHexString === "function";

function kindOf(id: unknown): IdKind {
  return { objectId: isObjectId(id), date: id instanceof Date, number: typeof id === "number" };
}

/** An `_id` as it travels: an ObjectId as its hex text, a date as ISO text, a number as itself, anything else as text. */
export function idToWire(id: unknown): PagingValue | null {
  if (id === null || id === undefined) return null;
  if (typeof id === "number") return Number.isFinite(id) ? id : null;
  if (typeof id === "string") return id;
  if (isObjectId(id)) return (id as { toHexString(): string }).toHexString();
  if (id instanceof Date) return Number.isNaN(id.getTime()) ? null : id.toISOString();
  return null;
}

async function idFromWire(value: PagingValue, kind: IdKind): Promise<unknown> {
  if (kind.objectId) {
    const { ObjectId } = await import("mongodb");
    if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value)) throw new Error("A document key that was an ObjectId came back as something else.");
    return new ObjectId(value);
  }
  if (kind.date) return new Date(String(value));
  if (kind.number) return typeof value === "number" ? value : Number(value);
  return value;
}

/** One page of the collection in `_id` order (and past a position when asked), or null when the request wants neither. */
export async function readMongoByKey(input: {
  collection: Collection;
  meta: TableMeta;
  options: AdapterPreviewOptions | undefined;
  limit: number;
  clean: (record: Record<string, unknown>) => Record<string, unknown>;
}): Promise<DatabaseRowsResult | null> {
  const { collection, meta, options, limit, clean } = input;
  const incrementalRequest = options?.incremental;
  const keyset = options?.keyset ?? (incrementalRequest ? {} : undefined);
  if (!keyset) return null;
  if (keyset.columns && keyset.columns.some((c) => c !== "_id")) throw new Error("A MongoDB collection is read in order by _id; other key columns can't be used.");

  const filters: Record<string, unknown>[] = [];
  if (incrementalRequest) {
    // A position on a date field is a Date in the database but ISO text on the way here: compare like with like.
    const sample = await collection.findOne({ [incrementalRequest.column]: { $exists: true } }, { projection: { [incrementalRequest.column]: 1 } });
    if (!sample) {
      const known = meta.columns?.some((c) => c.name === incrementalRequest.column);
      if (!known && !incrementalRequest.column.includes(".")) throw new Error(`The collection has no field “${incrementalRequest.column}” to read new documents by.`);
    }
    if (incrementalRequest.since !== undefined) {
      const holds = sample?.[incrementalRequest.column];
      const since = holds instanceof Date && typeof incrementalRequest.since === "string" ? new Date(incrementalRequest.since) : incrementalRequest.since;
      filters.push({ [incrementalRequest.column]: { $gte: since } });
    }
  }

  const first = await collection.findOne(filters.length > 0 ? { $and: filters } : {}, { projection: { _id: 1 }, sort: { _id: 1 } });
  if (!first) {
    const empty = rowsFromRecords([], meta.columns, meta.rowCountEstimate, 0, limit);
    empty.nextOffset = null;
    empty.paging = { consistency: "key", keyColumns: ["_id"], nextAfter: null, upTo: null };
    return empty;
  }
  const kind = kindOf(first._id);

  let upTo = keyset.upTo?.[0];
  if (!keyset.after && upTo === undefined) {
    const top = await collection.findOne(filters.length > 0 ? { $and: filters } : {}, { projection: { _id: 1 }, sort: { _id: -1 } });
    const wire = idToWire(top?._id);
    if (wire === null) throw new Error("The _id of a document can't be used to read the collection in order. It isn't an ObjectId, a number, a date or text.");
    upTo = wire;
  }
  const bounds: Record<string, unknown>[] = [...filters];
  if (keyset.after) bounds.push({ _id: { $gt: await idFromWire(keyset.after[0], kind) } });
  if (upTo !== undefined) bounds.push({ _id: { $lte: await idFromWire(upTo, kind) } });

  const page = (await collection
    .find(bounds.length > 0 ? { $and: bounds } : {})
    .sort({ _id: 1 })
    .limit(limit)
    .toArray()) as Record<string, unknown>[];

  const result = rowsFromRecords(page.map(clean), meta.columns, meta.rowCountEstimate, 0, limit);
  result.nextOffset = null;
  let nextAfter: PagingValue[] | null = null;
  if (page.length >= limit) {
    const wire = idToWire(page[page.length - 1]._id);
    if (wire === null) throw new Error("The _id of a document can't be used to read the collection in order. It isn't an ObjectId, a number, a date or text.");
    nextAfter = [wire];
  }
  result.paging = { consistency: "key", keyColumns: ["_id"], nextAfter, upTo: upTo === undefined ? null : [upTo] };
  return result;
}
