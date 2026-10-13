// Browser-side helper wrapping the two authenticated fetches ("download the zip" + "look up the
// current version for update-tracking") that both real Kaggle-import call sites need:
// DataHub.tsx's own background "kaggleImport" job, and AddDataWizard.tsx's inline per-file-status
// flow. Extracted here once both needed the identical logic, rather than copy-pasted a second time.

export interface KaggleDownloadResult {
  file: File;
  /** Kaggle's own version number at import time, when the detail lookup succeeded — lets a later
   *  "check for updates" tell whether a newer version exists upstream. */
  versionNumber: number | null | undefined;
  upstreamLastUpdated: string | null | undefined;
  licenseName: string | null | undefined;
}

/** `getToken` is injected rather than imported directly since the two callers resolve it two
 *  different ways: a reactive `useAccountStore` hook value in a component, or a point-in-time
 *  `useAccountStore.getState().getValidToken()` read from inside a background job handler. */
export async function downloadKaggleDataset(
  ownerSlug: string,
  datasetSlug: string,
  getToken: () => Promise<string | null>,
  signal?: AbortSignal,
  /** Bytes received so far, and the Content-Length when the response carries one. */
  onProgress?: (bytes: number, total: number | undefined) => void,
): Promise<KaggleDownloadResult> {
  const token = await getToken();
  if (!token) throw new Error("Sign in is required to import from Kaggle.");
  const res = await fetch("/api/studio/kaggle/datasets/download", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ownerSlug, datasetSlug }),
    signal,
  });
  if (!res.ok) {
    const contentType = res.headers.get("content-type") || "";
    const body = contentType.includes("application/json") ? await res.json() : null;
    throw new Error(body?.error || `Download failed with ${res.status}`);
  }
  const lengthHeader = Number(res.headers.get("content-length"));
  const total = Number.isFinite(lengthHeader) && lengthHeader > 0 ? lengthHeader : undefined;
  const chunks: BlobPart[] = [];
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      onProgress(received, total);
    }
  } else {
    chunks.push(await res.blob());
  }
  const file = new File(chunks, `${datasetSlug}.zip`, { type: "application/zip" });

  // Best-effort: a failed/rate-limited detail lookup must not block an import that already
  // succeeded — checkKaggleUpdate reports "unknown" honestly when these stay undefined.
  let versionNumber: number | null | undefined;
  let upstreamLastUpdated: string | null | undefined;
  let licenseName: string | null | undefined;
  try {
    const detailToken = await getToken();
    const detailRes = await fetch(
      `/api/studio/kaggle/datasets/${encodeURIComponent(ownerSlug)}/${encodeURIComponent(datasetSlug)}`,
      { headers: { Authorization: `Bearer ${detailToken}` } },
    );
    if (detailRes.ok) {
      const detail = await detailRes.json();
      versionNumber = detail.dataset?.currentVersionNumber;
      upstreamLastUpdated = detail.dataset?.lastUpdated;
      licenseName = detail.dataset?.licenseName ?? null;
    }
  } catch {
    // leave both undefined
  }

  return { file, versionNumber, upstreamLastUpdated, licenseName };
}
