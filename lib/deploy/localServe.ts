// Trying a model as an API on this computer (docs/native-port/10 step 2, 19 E4). A page cannot open a port, so the website says no; the desktop app's file of this name
// (src/studio/desktop/overrides/lib/deploy/localServe.ts) starts its ONNX Runtime server on 127.0.0.1 for the ONNX file a run wrote into the project's folder.

export interface LocalServer {
  id: string;
  /** Where it answers, e.g. "http://127.0.0.1:51234": GET / describes the model, POST /predict scores rows. */
  url: string;
}

/** True when this app can serve a model of the open project. */
export function canServeLocally(): boolean {
  return false;
}

/** Serves the ONNX file at this path of the project's folder ("dlway/runs/<id>/model.onnx"). Rejects with a sentence for the person. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function serveProjectFile(path: string): Promise<LocalServer> {
  throw new Error("Only the desktop app can serve a model on this computer.");
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function stopServing(id: string): Promise<void> {}
