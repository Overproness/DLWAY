// lib/kaggle/client.ts
//
// Kaggle API v1 client: current KGAT tokens use Bearer auth; legacy username/key
// credentials still use HTTP Basic. Reference: https://www.kaggle.com/docs/api

const KAGGLE_API_BASE = "https://www.kaggle.com/api/v1";
const FETCH_TIMEOUT_MS = 15_000;

export interface KaggleCredentialInput {
  username?: string | null;
  key: string;
}

export interface KaggleDatasetSummary {
  ref: string; // "<ownerSlug>/<datasetSlug>"
  ownerSlug: string;
  datasetSlug: string;
  title: string;
  subtitle: string | null;
  totalBytes: number;
  downloadCount: number;
  voteCount: number;
  usabilityRating: number | null;
  lastUpdated: string | null;
  /** e.g. "CC0: Public Domain". Null when Kaggle's response names no licence — never guessed. */
  licenseName: string | null;
}

export interface KaggleDatasetFile {
  name: string;
  totalBytes: number;
  description: string | null;
}

export interface KaggleDatasetDetail extends KaggleDatasetSummary {
  files: KaggleDatasetFile[];
  filesTruncated?: boolean;
  description: string | null;
  /** Kaggle's own monotonically-increasing version number for the dataset. `/datasets/view`
   *  returns this; `/datasets/list` (search) does not. Used to detect "a newer version exists
   *  upstream" for an already-imported dataset. `null` if Kaggle's response omitted it. */
  currentVersionNumber: number | null;
}

function authHeader(cred: KaggleCredentialInput): string {
  if (cred.key.startsWith("KGAT_")) return `Bearer ${cred.key}`;
  if (!cred.username?.trim()) throw new Error("A Kaggle username is required for a legacy API key.");
  return `Basic ${Buffer.from(`${cred.username}:${cred.key}`).toString("base64")}`;
}

async function kaggleFetch(
  cred: KaggleCredentialInput,
  path: string,
  init?: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${KAGGLE_API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: authHeader(cred),
        Accept: "application/json",
        ...(init?.headers || {}),
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

/** Kaggle's dataset list/view responses carry `licenseName`; its dataset-metadata shape uses
 *  `licenses: [{ name }]`. Accept either, and treat blanks and "unknown" as absent. */
export function parseKaggleLicenseName(raw: Record<string, unknown>): string | null {
  const direct = typeof raw.licenseName === "string" ? raw.licenseName.trim() : "";
  let fromList = "";
  if (Array.isArray(raw.licenses)) {
    for (const entry of raw.licenses as unknown[]) {
      const name = entry && typeof entry === "object" ? (entry as { name?: unknown }).name : undefined;
      if (typeof name === "string" && name.trim()) {
        fromList = name.trim();
        break;
      }
    }
  }
  const name = direct || fromList;
  return name && name.toLowerCase() !== "unknown" ? name : null;
}

function toSummary(raw: Record<string, unknown>): KaggleDatasetSummary {
  const ref = String(raw.ref ?? "");
  const [ownerSlug, datasetSlug] = ref.split("/");
  return {
    ref,
    ownerSlug: ownerSlug ?? "",
    datasetSlug: datasetSlug ?? "",
    title: String(raw.title ?? ref),
    subtitle: (raw.subtitle as string | null) ?? null,
    totalBytes: Number(raw.totalBytes ?? 0),
    downloadCount: Number(raw.downloadCount ?? 0),
    voteCount: Number(raw.voteCount ?? 0),
    usabilityRating: raw.usabilityRating != null ? Number(raw.usabilityRating) : null,
    lastUpdated: (raw.lastUpdated as string | null) ?? null,
    licenseName: parseKaggleLicenseName(raw),
  };
}

/** Verifies credentials by hitting an authenticated endpoint that returns quickly. */
export async function verifyKaggleCredential(cred: KaggleCredentialInput): Promise<void> {
  const res = await kaggleFetch(cred, "/datasets/list?page=1&pageSize=1");
  if (res.status === 401 || res.status === 403) {
    throw new Error("Kaggle rejected these credentials, check your username and API key.");
  }
  if (!res.ok) {
    throw new Error(`Kaggle API returned ${res.status} ${res.statusText}`);
  }
}

export async function searchKaggleDatasets(
  cred: KaggleCredentialInput,
  query: string,
  page = 1,
): Promise<KaggleDatasetSummary[]> {
  const params = new URLSearchParams({
    search: query,
    page: String(page),
    pageSize: "20",
  });
  const res = await kaggleFetch(cred, `/datasets/list?${params.toString()}`);
  if (res.status === 401 || res.status === 403) {
    throw new Error("Kaggle rejected these credentials, check your username and API key.");
  }
  if (!res.ok) {
    throw new Error(`Kaggle search failed: ${res.status} ${res.statusText}`);
  }
  const json = (await res.json()) as Record<string, unknown>[];
  return Array.isArray(json) ? json.map(toSummary) : [];
}

export async function getKaggleDatasetDetail(
  cred: KaggleCredentialInput,
  ownerSlug: string,
  datasetSlug: string,
): Promise<KaggleDatasetDetail> {
  const res = await kaggleFetch(cred, `/datasets/view/${ownerSlug}/${datasetSlug}`);
  if (res.status === 404) throw new Error("Dataset not found.");
  if (res.status === 401 || res.status === 403) {
    throw new Error("Kaggle rejected these credentials, check your username and API key.");
  }
  if (!res.ok) {
    throw new Error(`Kaggle dataset lookup failed: ${res.status} ${res.statusText}`);
  }
  const raw = (await res.json()) as Record<string, unknown>;
  let files = Array.isArray(raw.files)
    ? (raw.files as Record<string, unknown>[]).map((f) => ({
        name: String(f.name ?? ""),
        totalBytes: Number(f.totalBytes ?? 0),
        description: (f.description as string | null) ?? null,
      }))
    : [];
  let filesTruncated = false;
  // /view currently returns an empty files array for real datasets. The file
  // catalogue has its own endpoint and continuation token.
  if (!files.length) {
    let pageToken = "";
    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({ pageSize: "200" });
      if (pageToken) params.set("pageToken", pageToken);
      const listed = await kaggleFetch(cred, `/datasets/list/${ownerSlug}/${datasetSlug}?${params}`);
      if (!listed.ok) throw new Error(`Kaggle file lookup failed: ${listed.status} ${listed.statusText}`);
      const catalogue = await listed.json() as { datasetFiles?: Record<string, unknown>[]; nextPageToken?: string; errorMessage?: string };
      if (catalogue.errorMessage) throw new Error(catalogue.errorMessage);
      files = files.concat((catalogue.datasetFiles ?? []).map(file => ({ name: String(file.name ?? ""), totalBytes: Number(file.totalBytes ?? 0), description: typeof file.description === "string" ? file.description : null })));
      pageToken = catalogue.nextPageToken ?? "";
      if (!pageToken) break;
      if (page === 9) filesTruncated = true;
    }
  }
  return {
    ...toSummary({ ...raw, ref: `${ownerSlug}/${datasetSlug}` }),
    files,
    filesTruncated,
    description: (raw.description as string | null) ?? null,
    currentVersionNumber: raw.currentVersionNumber != null ? Number(raw.currentVersionNumber) : null,
  };
}

/** Streams the dataset's zip archive from Kaggle; caller is responsible for size limits. */
export async function downloadKaggleDatasetArchive(
  cred: KaggleCredentialInput,
  ownerSlug: string,
  datasetSlug: string,
): Promise<Response> {
  const res = await kaggleFetch(
    cred,
    `/datasets/download/${ownerSlug}/${datasetSlug}`,
    undefined,
    // Kaggle downloads can take a while for larger datasets — allow more
    // headroom than the shorter search/detail timeout.
    55_000,
  );
  if (res.status === 401 || res.status === 403) {
    throw new Error("Kaggle rejected these credentials, check your username and API key.");
  }
  if (res.status === 404) throw new Error("Dataset not found.");
  if (!res.ok) {
    throw new Error(`Kaggle download failed: ${res.status} ${res.statusText}`);
  }
  return res;
}

/**
 * One byte range of the dataset's zip archive. The archive is fetched part by part so that no single request is long or large (the cap and the time limit of one proxied
 * download no longer bound the dataset), and so a dropped download carries on from the last part. Kaggle answers the first hop with a redirect to a signed storage address; the
 * range travels with the redirect and the credential does not (the runtime drops it for another origin). Returns the upstream response: 206 when the range was honoured.
 */
export async function downloadKaggleDatasetRange(
  cred: KaggleCredentialInput,
  ownerSlug: string,
  datasetSlug: string,
  range: { from: number; to: number },
): Promise<Response> {
  const res = await kaggleFetch(
    cred,
    `/datasets/download/${encodeURIComponent(ownerSlug)}/${encodeURIComponent(datasetSlug)}`,
    { headers: { Range: `bytes=${range.from}-${range.to}`, Accept: "*/*" } },
    55_000,
  );
  if (res.status === 401 || res.status === 403) throw new Error("Kaggle rejected these credentials, check your username and API key.");
  if (res.status === 404) throw new Error("Dataset not found.");
  if (res.status === 416) return res;
  if (!res.ok) throw new Error(`Kaggle download failed: ${res.status} ${res.statusText}`);
  return res;
}

/** The numbers in a `Range: bytes=a-b` header, or null when it is not a single closed range of at most `maxBytes`. */
export function parseByteRange(header: string | null, maxBytes: number): { from: number; to: number } | null {
  const m = /^bytes=(\d{1,15})-(\d{1,15})$/.exec(header ?? "");
  if (!m) return null;
  const from = Number(m[1]);
  const to = Number(m[2]);
  return to >= from && to - from + 1 <= maxBytes ? { from, to } : null;
}
