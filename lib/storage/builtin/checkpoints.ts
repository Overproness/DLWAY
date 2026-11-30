// The progress a training run saved in this browser (lib/ml/browserCheckpoints.ts), as the storage manager shows it: one item for each model with a slot, its size, and the epoch
// it reached. Unlike the project's files these live in the browser's private file storage, outside the blob store, so they are counted as the item's own bytes, and deleting one
// removes just that slot (the model it came from, and any model it made, are untouched).

import { deleteBrowserCheckpoint, describeSlot, listBrowserCheckpoints } from "@/lib/ml/browserCheckpoints";
import type { StorageProvider } from "../providers";

export const checkpointsProvider: StorageProvider = {
  id: "builtin:checkpoints",
  module: "modelBuilder",
  order: 60,

  async scan(ctx) {
    const slots = await listBrowserCheckpoints(ctx.projectId);
    return slots.map((slot) => ({
      id: `checkpoint:${slot.name}`,
      kind: "checkpoint",
      title: `Saved progress: ${slot.name}`,
      subtitle: `${describeSlot(slot)}${slot.finished ? " · finished" : " · can be resumed"}`,
      updatedAt: slot.savedAt,
      hashes: [],
      ownBytes: slot.bytes,
      records: 1,
      target: { view: "model" },
      actions: ["delete" as const],
      ref: { name: slot.name },
    }));
  },

  async deleteItem(projectId, item) {
    const name = typeof item.ref?.name === "string" ? item.ref.name : null;
    if (!name) throw new Error("That saved progress cannot be found.");
    if (!(await deleteBrowserCheckpoint(projectId, name))) throw new Error("The saved progress could not be removed. Try again.");
  },
};
