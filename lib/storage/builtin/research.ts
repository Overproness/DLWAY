// Research in the storage manager. A session holds its specification revisions, tasks, generations, extractions, runs and figures,
// and the papers (stored PDFs and their page text) that no other session uses. Papers are shared between sessions, so they are
// split three ways to keep "what deleting frees" true: those only one session reads (they go with it, as deleteResearchSession
// does), those several sessions read (they stay until the last of them goes), and those no session reads.

import { getAll as idbGetAll, getAllByIndex } from "@/lib/idb/db";
import { getActiveProjectId, getProjectAssets, getProjectLockState } from "@/lib/project-store";
import { deleteResearchSession } from "@/lib/research/repository";
import { findDependents } from "../dependents";
import type { StorageProvider } from "../providers";
import type { ProvidedItem } from "../types";
import { blobHashesIn } from "../usage";

interface Session { id: string; title: string; createdAt: number; updatedAt: number; assignments: { documentId: string }[] }
interface Doc { id: string; blobHash: string | null; parsedHash: string | null; filename?: string; title?: string }
interface Spec { id: string; sessionId: string; sources?: { documentId: string }[] }
interface Owned { id: string; sessionId: string }
interface KvRow { key: string; projectId?: string; value?: { sessionId?: string } }

class Bucket {
  bytes = 0;
  records = 0;
  hashes = new Set<string>();
  add(value: unknown): void {
    const text = JSON.stringify(value) ?? "";
    this.bytes += text.length;
    this.records++;
    for (const hash of blobHashesIn(text)) this.hashes.add(hash);
  }
  addHash(hash: string | null | undefined): void {
    if (hash) this.hashes.add(hash);
  }
}

const RESEARCH_ASSET_TYPES = new Set(["researchSession", "researchDocument", "researchSpec", "researchGeneration", "researchFigure"]);

export const researchProvider: StorageProvider = {
  id: "builtin:research",
  module: "research",
  order: 30,

  async scan(ctx) {
    const db = ctx.db;
    const [sessions, documents, specs, tasks, generations, kv] = await Promise.all([
      getAllByIndex<Session>(db, "researchSessions", "by_project", ctx.projectId),
      getAllByIndex<Doc>(db, "researchDocuments", "by_project", ctx.projectId),
      getAllByIndex<Spec>(db, "researchSpecRevisions", "by_project", ctx.projectId),
      getAllByIndex<Owned>(db, "researchTasks", "by_project", ctx.projectId),
      getAllByIndex<Owned>(db, "researchGenerations", "by_project", ctx.projectId),
      idbGetAll<KvRow>(db, "kv"),
    ]);
    const projectKv = kv.filter((row) => typeof row.key === "string" && row.key.startsWith("research:") && (row.projectId === ctx.projectId || row.key.includes(`:${ctx.projectId}:`) || row.key.endsWith(`:${ctx.projectId}`)));
    const assets = getProjectAssets(ctx.projectId).filter((a) => RESEARCH_ASSET_TYPES.has(a.type));
    for (const asset of assets) ctx.claimedAssetIds.add(asset.id);

    // Who reads each paper: a session that has it assigned, or cites it in one of its specification revisions.
    const readers = new Map<string, Set<string>>();
    const read = (documentId: string, sessionId: string) => {
      const set = readers.get(documentId) ?? new Set<string>();
      set.add(sessionId);
      readers.set(documentId, set);
    };
    for (const session of sessions) for (const a of session.assignments) read(a.documentId, session.id);
    for (const spec of specs) for (const source of spec.sources ?? []) read(source.documentId, spec.sessionId);

    const buckets = new Map<string, Bucket>(sessions.map((s) => [s.id, new Bucket()]));
    const shared = new Bucket();
    const unread = new Bucket();
    const leftover = new Bucket();
    const bucketOfDoc = (doc: Doc): Bucket => {
      const who = readers.get(doc.id);
      if (!who || who.size === 0) return unread;
      if (who.size > 1) return shared;
      return buckets.get([...who][0]) ?? unread;
    };

    for (const session of sessions) buckets.get(session.id)!.add(session);
    for (const spec of specs) (buckets.get(spec.sessionId) ?? leftover).add(spec);
    for (const task of tasks) (buckets.get(task.sessionId) ?? leftover).add(task);
    for (const generation of generations) (buckets.get(generation.sessionId) ?? leftover).add(generation);
    for (const session of sessions) {
      for (const extraction of await getAllByIndex(db, "researchExtractions", "by_session", session.id)) buckets.get(session.id)!.add(extraction);
      await ctx.tick();
    }
    const specSession = new Map(specs.map((s) => [s.id, s.sessionId]));
    const generationSession = new Map(generations.map((g) => [g.id, g.sessionId]));
    const docById = new Map(documents.map((d) => [d.id, d]));
    for (const doc of documents) {
      const bucket = bucketOfDoc(doc);
      bucket.add(doc);
      bucket.addHash(doc.blobHash);
      bucket.addHash(doc.parsedHash);
    }
    // Page text, the usage ledger, runs and figures live in the key-value store. A run's figures are found through the run.
    const runSession = new Map<string, string>();
    for (const row of projectKv) {
      const runId = (row.key.match(/^research:run:[^:]+:(.+)$/) ?? [])[1];
      if (runId && row.value?.sessionId) runSession.set(runId, row.value.sessionId);
    }
    for (const row of projectKv) {
      const figuresOf = (row.key.match(/^research:figures:[^:]+:(.+)$/) ?? [])[1];
      const sessionByKey = (row.key.match(/^research:usage:(.+)$/) ?? [])[1] ?? row.value?.sessionId ?? (figuresOf ? runSession.get(figuresOf) : undefined);
      const pagesOf = (row.key.match(/^research:pages:(.+)$/) ?? [])[1];
      const bucket = pagesOf && docById.has(pagesOf) ? bucketOfDoc(docById.get(pagesOf)!) : sessionByKey ? buckets.get(sessionByKey) ?? leftover : leftover;
      bucket.add(row);
    }
    // Research assets: each goes to the session it belongs to, found by its own id or by naming the session.
    for (const asset of assets) {
      const text = JSON.stringify(asset);
      const owner =
        buckets.get(asset.id) ??
        buckets.get(specSession.get(asset.id) ?? "") ??
        buckets.get(generationSession.get(asset.id) ?? "") ??
        (docById.has(asset.id) ? bucketOfDoc(docById.get(asset.id)!) : undefined) ??
        buckets.get(sessions.find((s) => text.includes(s.id))?.id ?? "") ??
        leftover;
      owner.add(asset);
    }

    const items: ProvidedItem[] = sessions.map((session) => {
      const bucket = buckets.get(session.id)!;
      return {
        id: `research:${session.id}`,
        kind: "researchSession",
        title: session.title,
        subtitle: `${session.assignments.length} paper${session.assignments.length === 1 ? "" : "s"} assigned`,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        hashes: bucket.hashes,
        ownBytes: bucket.bytes,
        records: bucket.records,
        target: { view: "research" },
        actions: ["delete"],
        ref: { sessionId: session.id },
      };
    });
    const note = (id: string, title: string, subtitle: string, bucket: Bucket, viewOnly: string): void => {
      if (bucket.records === 0 && bucket.hashes.size === 0) return;
      items.push({ id, kind: "records", title, subtitle, hashes: bucket.hashes, ownBytes: bucket.bytes, records: bucket.records, target: { view: "research" }, actions: [], viewOnly });
    };
    note("research:shared-papers", "Papers read by several sessions", "Kept until the last session that reads them is deleted", shared, "These go when the last session that reads them is deleted.");
    note("research:unread-papers", "Papers no session reads", "Added to Research but not assigned to any session", unread, "Assign them to a session in Research, or they stay here.");
    note("research:other-records", "Other research records", "Records that belong to no session", leftover, "These are small records the Research module keeps for itself.");
    return items;
  },

  async describeDelete(projectId, item) {
    const sessionId = item.ref?.sessionId as string | undefined;
    if (!sessionId) return {};
    if (getActiveProjectId() !== projectId || getProjectLockState() !== "leader") {
      return { refusal: "Open this project, and make sure it is the one you are working in, before deleting its research." };
    }
    const own = new Set(getProjectAssets(projectId).filter((a) => a.type.startsWith("research")).map((a) => a.id));
    return { usedBy: await findDependents(projectId, [sessionId], { ownAssetIds: own }) };
  },

  async deleteItem(_projectId, item) {
    const sessionId = item.ref?.sessionId as string | undefined;
    if (!sessionId) throw new Error("This research session can no longer be found.");
    await deleteResearchSession(sessionId);
  },
};
