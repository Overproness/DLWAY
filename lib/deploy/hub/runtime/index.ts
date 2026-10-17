// The Hub runtime's public face. Built by scripts/build-deploy-runtime.mjs into one script that puts `DLWAYHub` on the page, next to the worker that runs the model:
//
//   DLWAYHub.mountHub(document.getElementById("app"));
//
// The page reads hub.json and app.json from where it was served, starts runtime/dlway-hub-worker.js, and draws the form the model's task needs.

import { bytesFromBase64 } from "../../runtime/files";
import { mountHub, explainError, HUB_WORKER_PATH, AUTO_LOAD_BYTES } from "./app";

export { mountHub, explainError, bytesFromBase64, HUB_WORKER_PATH, AUTO_LOAD_BYTES };
export type { HubHandle, HubMountOptions, SelfTestReport } from "./app";
