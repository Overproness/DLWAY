import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Dataset } from "@/lib/dataHub/model/types";

const links = vi.hoisted(() => ({ sources: new Map<string, unknown>() }));
const disk = vi.hoisted(() => ({ folder: null as unknown }));

vi.mock("@/lib/dataHub/sourceLinks", () => ({
  listDatasetSources: async () => links.sources,
  unlinkDatasetSource: async () => {},
  unlinkAllDatasetSources: async () => {},
  linkDatasetSource: async () => {},
  getDatasetSource: async () => null,
  DATASET_SOURCES_CHANGED_EVENT: "studio:datasetSourcesChanged",
}));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => disk.folder, deleteDiskHandle: async () => {} }));

import { findDatasetsWithMissingFiles, ignoreMissingFilesFor, trashDatasetsWithMissingFiles } from "@/lib/dataHub/sourceWatch";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";

const gone = () => new DOMException("gone", "NotFoundError");
const fileHandle = (state: "present" | "missing" | "unreadable") =>
  ({
    queryPermission: async () => (state === "unreadable" ? "prompt" : "granted"),
    getFile: async () => {
      if (state === "missing") throw gone();
      return {};
    },
  }) as unknown as FileSystemFileHandle;

function folder(options: { present?: boolean; files?: string[] }) {
  const { present = true, files = [] } = options;
  const dir = (children: Record<string, unknown>): FileSystemDirectoryHandle =>
    ({
      queryPermission: async () => "granted",
      values: () => ({
        next: async () => {
          if (!present) throw gone();
          return { done: true, value: undefined };
        },
      }),
      getDirectoryHandle: async (name: string) => {
        const child = children[name];
        if (!child) throw gone();
        return dir(child as Record<string, unknown>);
      },
      getFileHandle: async (name: string) => {
        if (children[name] !== "file") throw gone();
        return {};
      },
    }) as unknown as FileSystemDirectoryHandle;
  const tree: Record<string, unknown> = {};
  for (const path of files) {
    const parts = path.split("/");
    let node = tree;
    parts.slice(0, -1).forEach((part) => (node = (node[part] ??= {}) as Record<string, unknown>));
    node[parts[parts.length - 1]] = "file";
  }
  return dir(tree);
}

function dataset(id: string, extra: Partial<Dataset> = {}): Dataset {
  return { id, projectId: "p", name: `${id}.csv`, kind: "tabular", createdAt: 1, updatedAt: 1, currentVersionId: `${id}-v1`, versionCount: 1, origin: "data_hub", ...extra } as Dataset;
}

function load(...datasets: Dataset[]) {
  useDatasetStore.setState({
    projectId: "p",
    datasets: Object.fromEntries(datasets.map((d) => [d.id, d])),
    datasetOrder: datasets.map((d) => d.id),
  });
}

beforeEach(() => {
  links.sources = new Map();
  disk.folder = null;
});

describe("datasets whose files were deleted from disk", () => {
  it("flags a dataset whose imported source file is gone, and leaves present and unreadable ones alone", async () => {
    load(dataset("kept"), dataset("deleted"), dataset("locked"), dataset("copyOnly"));
    links.sources = new Map<string, unknown>([
      ["kept", fileHandle("present")],
      ["deleted", fileHandle("missing")],
      // After a restart the handle needs a click before it can be read; that is not a deletion.
      ["locked", fileHandle("unreadable")],
    ]);
    const missing = await findDatasetsWithMissingFiles("p");
    expect(missing).toEqual([{ id: "deleted", name: "deleted.csv", reason: "source-missing" }]);
  });

  it("flags an archived dataset whose bundle was deleted from the project folder", async () => {
    const archive = { location: "disk" as const, bundlePath: ".dlway/archive/a.dlway", bytes: 1, freedBytes: 1, verifiedAt: 1 };
    load(dataset("a", { archive }), dataset("b", { archive: { ...archive, bundlePath: ".dlway/archive/b.dlway" } }));
    disk.folder = folder({ files: [".dlway/archive/a.dlway"] });
    expect(await findDatasetsWithMissingFiles("p")).toEqual([{ id: "b", name: "b.csv", reason: "archive-missing" }]);
  });

  it("doesn't blame every archive when the whole project folder is gone. That is the project's problem", async () => {
    const archive = { location: "disk" as const, bundlePath: ".dlway/archive/a.dlway", bytes: 1, freedBytes: 1, verifiedAt: 1 };
    load(dataset("a", { archive }));
    disk.folder = folder({ present: false });
    expect(await findDatasetsWithMissingFiles("p")).toEqual([]);
  });

  it("skips datasets already in Trash, and ones the person restored on purpose", async () => {
    load(dataset("trashed", { deletedAt: 5 }), dataset("restored"));
    links.sources = new Map<string, unknown>([
      ["trashed", fileHandle("missing")],
      ["restored", fileHandle("missing")],
    ]);
    ignoreMissingFilesFor("restored");
    expect(await findDatasetsWithMissingFiles("p")).toEqual([]);
  });

  it("doesn't judge another project's datasets by what is loaded", async () => {
    load(dataset("deleted"));
    links.sources = new Map<string, unknown>([["deleted", fileHandle("missing")]]);
    expect(await findDatasetsWithMissingFiles("some-other-project")).toEqual([]);
  });

  it("moves them to Trash with the reason, rather than deleting them", async () => {
    load(dataset("deleted"));
    links.sources = new Map<string, unknown>([["deleted", fileHandle("missing")]]);
    const trashDataset = vi.fn(async () => {});
    useDatasetStore.setState({ trashDataset });
    const moved = await trashDatasetsWithMissingFiles("p");
    expect(moved.map((m) => m.id)).toEqual(["deleted"]);
    expect(trashDataset).toHaveBeenCalledWith("deleted", "source-missing");
  });
});
