// lib/database/adapters/mongodb.ts
import { AggregateSpec,AggregateRowResult,TableRef } from "../types";
import { Db } from "mongodb";


const AGG_OPERATORS: Record<AggregateSpec["measures"][number]["agg"], string> = {
  sum: "$sum",
  avg: "$avg",
  count: "$sum", // count uses $sum: 1 pattern, handled specially below
  min: "$min",
  max: "$max",
};

export async function mongoAggregate(
  db: Db,
  tableRef: TableRef,
  spec: AggregateSpec,
): Promise<AggregateRowResult> {
  const collection = db.collection(tableRef.name);
  const groupStage: Record<string, unknown> = { _id: `$${spec.groupBy}` };
  for (const m of spec.measures) {
    groupStage[m.field] =
      m.agg === "count"
        ? { $sum: 1 }
        : { [AGG_OPERATORS[m.agg]]: `$${m.field}` };
  }
  const pipeline = [
    { $group: groupStage },
    { $project: { name: "$_id", _id: 0, ...Object.fromEntries(spec.measures.map((m) => [m.field, 1])) } },
  ];
  const rows = await collection.aggregate(pipeline).toArray();
  return { rows: rows as Record<string, string | number>[], totalGroups: rows.length };
}

export async function mongoEstimatedCount(
  db: Db,
  tableRef: TableRef,
): Promise<number> {
  const collection = db.collection(tableRef.name);
  // Fast, uses collection metadata — does NOT scan documents
  return collection.estimatedDocumentCount();
}