// The integrity check on its own (M8): queued when a dataset with a target gets a fresh version or roles, once, and not for what was already there.

import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { watchIntegrity, type IntegrityJobInput } from "../../../lib/dataHub/integrity/background";
import { useDatasetStore } from "../../../lib/dataHub/store/datasetStore";

const roles = (updatedAt: number) => ({ roles: [{ name: "label", role: "target" }], updatedAt });
const dataset = (id: string, versionId: string, schemaAt: number, extra: object = {}) => ({ id, name: id, currentVersionId: versionId, mlSchema: roles(schemaAt), ...extra });
const version = (id: string, createdAt: number, rowCount = 100) => ({ id, createdAt, stats: { rowCount } });

describe("the integrity check on its own", () => {
  it("queues what was just made or given roles, once, and leaves old, targetless, trashed and huge ones", () => {
    const old = Date.now() - 3_600_000;
    useDatasetStore.setState({
      datasets: { old: dataset("old", "v-old", old), untargeted: { id: "untargeted", name: "u", currentVersionId: "v-u" } } as never,
      versions: { "v-old": version("v-old", old), "v-u": version("v-u", Date.now()) } as never,
    });
    const queued: IntegrityJobInput[] = [];
    const stop = watchIntegrity("p", (_title, input) => queued.push(input));
    expect(queued).toEqual([]);

    const now = Date.now();
    useDatasetStore.setState((s) => ({
      datasets: { ...s.datasets, fresh: dataset("fresh", "v-new", old), roled: dataset("roled", "v-old", now), huge: dataset("huge", "v-huge", now), trashed: dataset("trashed", "v-new", now, { deletedAt: now }) } as never,
      versions: { ...s.versions, "v-new": version("v-new", now), "v-huge": version("v-huge", now, 2_000_000) } as never,
    }));
    expect(queued).toEqual([{ datasetId: "fresh", versionId: "v-new" }, { datasetId: "roled", versionId: "v-old" }]);
    // the same state again queues nothing more
    useDatasetStore.setState((s) => ({ datasets: { ...s.datasets } }));
    expect(queued).toHaveLength(2);
    stop();
    useDatasetStore.setState({ datasets: {}, versions: {} });
  });
});
