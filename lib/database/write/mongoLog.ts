// The write log kept in the app's own database (see lib/models.ts DatabaseWriteLog). The rules it has to keep are the ones lib/database/write/log.ts describes and the
// in-memory log there shows: one applied-or-unfinished entry per (connection, write id), a failed one can be replaced, dry runs are found by their fingerprint.

import connectDB from "@/lib/db";
import { DatabaseWriteLog } from "@/lib/models";
import type { IDatabaseWriteLog } from "@/lib/models";
import type { WriteLogEntry, WriteLogStore } from "./log";

function toDoc(entry: WriteLogEntry) {
  return { ...entry, createdAt: new Date(entry.createdAt), finishedAt: entry.finishedAt ? new Date(entry.finishedAt) : null, counts: entry.counts ?? null, error: entry.error ?? null };
}

function fromDoc(doc: IDatabaseWriteLog): WriteLogEntry {
  return {
    userId: doc.userId,
    connectionId: doc.connectionId,
    writeId: doc.writeId ?? null,
    dryRun: doc.dryRun,
    table: doc.table,
    kind: doc.kind as WriteLogEntry["kind"],
    mode: doc.mode as WriteLogEntry["mode"],
    approval: doc.approval as WriteLogEntry["approval"],
    fingerprint: doc.fingerprint,
    rows: doc.rows,
    status: doc.status,
    ...(doc.counts ? { counts: doc.counts as unknown as WriteLogEntry["counts"] } : {}),
    ...(doc.error ? { error: doc.error } : {}),
    createdAt: doc.createdAt.getTime(),
    ...(doc.finishedAt ? { finishedAt: doc.finishedAt.getTime() } : {}),
  };
}

export function createMongoWriteLog(): WriteLogStore {
  return {
    async findWrite(connectionId, writeId) {
      await connectDB();
      const doc = (await DatabaseWriteLog.findOne({ connectionId, writeId, dryRun: false }).lean()) as IDatabaseWriteLog | null;
      return doc ? fromDoc(doc) : null;
    },
    async start(entry) {
      await connectDB();
      try {
        await DatabaseWriteLog.create(toDoc(entry));
        return true;
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err;
        // Someone has this write id. A failed attempt may be tried again; anything else holds it.
        const replaced = await DatabaseWriteLog.findOneAndUpdate({ connectionId: entry.connectionId, writeId: entry.writeId, dryRun: false, status: "failed" }, { $set: toDoc(entry) });
        return !!replaced;
      }
    },
    async finish(connectionId, writeId, patch) {
      await connectDB();
      await DatabaseWriteLog.updateOne(
        { connectionId, writeId, dryRun: false },
        { $set: { status: patch.status, counts: patch.counts ?? null, error: patch.error ?? null, finishedAt: patch.finishedAt ? new Date(patch.finishedAt) : new Date() } },
      );
    },
    async recordDryRun(entry) {
      await connectDB();
      await DatabaseWriteLog.create(toDoc(entry));
    },
    async findDryRun(userId, connectionId, fingerprint, sinceMs) {
      await connectDB();
      const doc = (await DatabaseWriteLog.findOne({ userId, connectionId, fingerprint, dryRun: true, status: "dryrun", createdAt: { $gte: new Date(sinceMs) } }).lean()) as IDatabaseWriteLog | null;
      return doc ? fromDoc(doc) : null;
    },
    async recent(userId, connectionId, limit) {
      await connectDB();
      const docs = (await DatabaseWriteLog.find({ userId, connectionId }).sort({ createdAt: -1 }).limit(limit).lean()) as IDatabaseWriteLog[];
      return docs.map(fromDoc);
    },
  };
}
