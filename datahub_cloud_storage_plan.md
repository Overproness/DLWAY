# Data Hub: cloud buckets (S3, Google Cloud Storage, Azure Blob)

**Status:** Proposed plan. No application code is changed by this document.

**Written:** 10 October 2026.

**What it turns on:** the disabled "S3 / GCS / Azure" card in the Add-data wizard and the disabled "Cloud bucket" button on the library's empty state.

**Standing instructions this plan follows:**

- DLWAY stays a no-install tool, and stays free.
- Keys and data never pass through DLWAY's server (the local-first roadmap; the trust plan's "no silent relay" rule).
- Anything not supported is shown disabled with the reason, never faked.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [How it works](#3-how-it-works) · [Workstreams](#4-workstreams) · [Order of work](#5-order-of-work) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions needed](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Sources](#10-sources)

## 1. Summary

The wizard's own comment says "Cloud buckets aren't offered in a local-first app". They can be offered without breaking that promise: **the browser talks to the bucket directly**, the way the Hugging Face source already does. No new server route is added in any phase.

What the user gets:

1. **Connect** to Amazon S3, any S3-compatible store (Cloudflare R2, MinIO, Backblaze B2, Wasabi, DigitalOcean Spaces), Google Cloud Storage or Azure Blob Storage. Public buckets need no key.
2. **Browse** the bucket by folder, pick files or a whole prefix.
3. **Download** into this browser (every format Data Hub reads; a prefix becomes one structured dataset), or **query Parquet in place** without copying it.
4. **Stay current:** check for changes, pull only what changed as a new version, and refresh from a pipeline step.
5. Later: **write back** (export a dataset, or a pipeline's output) to a bucket.

Three things decide the shape of the work:

- **The bucket has to allow it.** A browser can only read a bucket that names the DLWAY site in its CORS rule. S3, Azure and Google's XML interface send no such permission by default; only Google's JSON interface always does. So the connection step has to detect this case and hand the user the exact rule to paste ([§3.1](#31-what-the-bucket-has-to-allow)). People who cannot change their bucket are the main product risk ([D1](#8-decisions-needed)).
- **Keys live in the browser.** They are used to sign requests on the device and are sent to nobody but the storage provider ([§3.2](#32-signing-in), [§3.4](#34-what-is-stored-where)).
- **Query in place depends on a DuckDB-WASM behaviour that is currently broken for signed links** in the version we ship ([§2](#2-where-we-are), last rows). A short spike (P0) settles the read route before anything is built on it.

Order: **P0** spike → **P1** S3-compatible download → **P2** Azure and Google → **P3** query in place and updates → **P4** writing to buckets.

## 2. Where we are

| Area | Today | Code |
| --- | --- | --- |
| Entry points | The wizard card is listed with `disabled: "Cloud bucket import isn't available yet"`; `chooseSource` returns early for `"cloud"`; `AddDataSource` has no cloud member. The library's empty state has a disabled "Cloud bucket" button. The command palette has no entry. | [AddDataWizard.tsx](components/studio/datahub/AddDataWizard.tsx), [DataHubHome.tsx](components/studio/datahub/home/DataHubHome.tsx), [DataHubCommandPalette.tsx](components/studio/datahub/DataHubCommandPalette.tsx) |
| The model to copy: Hugging Face | Browser-direct. The token is kept on the device (IndexedDB `kv`, "Remember on this device" ticked by default) and read at run time, never placed in job input. Files stream straight into OPFS through `putBlob`, then go through the normal ingest path. Runs as the `hfImport` branch of the import job. | [hubClient.ts](lib/huggingface/hubClient.ts), [token.ts](lib/huggingface/token.ts), [importJob.ts](lib/huggingface/importJob.ts), [DataHub.tsx](components/studio/DataHub.tsx) |
| Not the model to copy: Kaggle and databases | Both go through DLWAY's server with credentials saved there, and need an account. | `app/api/studio/kaggle/*`, `app/api/studio/database/*`, [externalCredentials/service.ts](lib/externalCredentials/service.ts) |
| Query in place | One asset type, `RemoteParquetRef`, whose `provider` is the literal `"huggingface"`. Two readers call the Hugging Face code and token directly. Pipelines refuse a remote asset; so do Save Files and the research export. | [model/types.ts](lib/dataHub/model/types.ts), [loadDatasetSource.ts](lib/dataHub/transform/loadDatasetSource.ts), [profile/session.ts](lib/dataHub/profile/session.ts), [registerDatasetVersionTable.ts](lib/pipelines/assets/registerDatasetVersionTable.ts) |
| Provenance and updates | `Dataset.origin` has no cloud value. Kaggle and Hugging Face record a marker at import and offer "check for updates" on click; neither re-imports by itself. Pipelines have refresh steps for Kaggle, Hugging Face and databases. | [kaggleSync.ts](lib/dataHub/kaggleSync.ts), [HuggingFaceProvenance.tsx](components/studio/datahub/HuggingFaceProvenance.tsx), [refreshHuggingFaceAdapter.ts](lib/pipelines/adapters/refreshHuggingFaceAdapter.ts) |
| Pipeline outputs | Database tables and Save Files are built. "Object storage is still to do." | [pipelines_next_phases_plan.md](pipelines_next_phases_plan.md) §6 |
| Network policy | The page may connect to any `https:` host, and to `http:` only on localhost. So an HTTPS bucket endpoint works with no policy change; a plain-HTTP endpoint on another machine does not. | [proxy.ts](proxy.ts) |
| Libraries | `fast-xml-parser` is already a dependency (S3 and Azure answer listings in XML). No AWS, Azure or Google storage SDK is installed, and none is needed. | [package.json](package.json), [parse/xml.ts](lib/dataHub/parse/xml.ts) |
| Design file | Only the source pill "S3 / GCS / Azure" exists. There is no artboard for a bucket step. | [DataHub Design.dc.html](design/DataHub%20Design.dc.html) |
| Analytics | The PostHog client is initialised with `capture_exceptions: true`. An error message that contained a signed link would be sent there. | [instrumentation-client.ts](instrumentation-client.ts) |
| DuckDB-WASM | Version 1.33.1-dev57.0, self-hosted, single-threaded. Our wrapper registers remote files in plain HTTP mode only. | [engine/duckdb.ts](lib/dataHub/engine/duckdb.ts) |
| **DuckDB finding 1** (read from the installed worker file) | To open a remote file it first sends `HEAD` with a `Range` header and wants a `206` answer. If that fails it sends a one-byte `GET`, but reads the size from `Content-Length` (which is `1`) instead of `Content-Range`, finds no size, and **downloads the whole file**. A presigned S3 link is signed for `GET` only, so its `HEAD` is refused and it always lands in that fallback. This is upstream issue #2228, open, affecting 1.30.0 onwards. | `node_modules/@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js` |
| **DuckDB finding 2** | The same worker has its own S3 mode (`DuckDBDataProtocol.S3` with region, endpoint, access key, secret and session token). It signs the `HEAD` and each ranged `GET` separately, so it does not hit finding 1. Its settings are global to the one engine the whole Studio shares. | `node_modules/@duckdb/duckdb-wasm/dist/types/src/bindings/runtime.d.ts` |
| A side effect worth checking | Hugging Face's private "query in place" hands DuckDB signed links ([remoteSource.ts](lib/huggingface/remoteSource.ts)). If those links refuse `HEAD`, it is silently downloading whole files today. It has never been exercised in a real browser. P0 checks it. | |

## 3. How it works

### 3.1 What the bucket has to allow

A web page may only read another site's answer if that site says so (CORS). There is no way around this from inside a browser.

| Route | Readable from the browser with no change to the bucket? |
| --- | --- |
| Amazon S3 and S3-compatible stores | **No.** The bucket needs a CORS rule that names the DLWAY site. |
| Azure Blob Storage | **No.** CORS is off by default and is set on the storage account's Blob service (at most five rules), not on a container. |
| Google Cloud Storage, JSON interface | **Yes.** Google's JSON endpoints always allow it, whatever the bucket's setting. |
| Google Cloud Storage, XML interface (needed for HMAC keys and for ranged reads by DuckDB) | **No.** It follows the bucket's CORS setting. |

So the connection step does three things:

1. **Tells a CORS refusal apart from a wrong key.** The browser hides the status of a refused cross-site request, so the test first checks that the endpoint is reachable at all, then makes the real request. "Reachable, but the real request was blocked" means CORS. P0 confirms this works on all three providers.
2. **Shows the exact rule to paste,** filled in with the site's own address (`window.location.origin`, so it is also right on localhost and on a self-hosted copy), with a copy button and the one command that applies it. For S3:

   ```json
   [{
     "AllowedOrigins": ["<this site's address>"],
     "AllowedMethods": ["GET", "HEAD"],
     "AllowedHeaders": ["*"],
     "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "x-amz-version-id"],
     "MaxAgeSeconds": 3600
   }]
   ```

   Read-only on purpose. `PUT` and `POST` are added to the snippet only when writing is turned on (W8).
3. **Offers a way out for people who cannot change the bucket:** the exact download command for their own tool (`aws s3 sync`, `gcloud storage cp`, `az storage blob download-batch`) and "then drop the folder here". It costs no privacy. A relay through our server is a decision, not a default ([D1](#8-decisions-needed)).

### 3.2 Signing in

| Provider | Public data | With a credential (first release) | Not in the first release |
| --- | --- | --- | --- |
| S3 and S3-compatible | No key | Access key ID and secret, plus a session token for temporary credentials. Region and, for non-AWS stores, the endpoint. | AWS single sign-on |
| Google Cloud Storage | No key, JSON interface | (a) An HMAC key, through the S3-compatible path (bucket needs CORS). (b) A pasted short-lived access token (`gcloud auth print-access-token`, valid about an hour), JSON interface, no bucket change needed. | "Sign in with Google"; service-account key files |
| Azure Blob Storage | Public container | A SAS link or token for the container with read and list permission. | "Sign in with Microsoft"; the account key (never: it is full control of the account) |

- **Signing happens on the device.** S3-style requests are signed with AWS Signature Version 4 using the browser's own crypto. A small in-repo signer, tested against AWS's published worked examples, is preferred over adding a package (the signer is about 150 lines; the lock file is fragile; fewer dependencies is the trust plan's direction). `aws4fetch` (MIT, no dependencies) is the fallback if it proves fiddly.
- **Our own requests use signed links, not signed headers,** so most of them need no preflight round trip.
- **The wizard asks for a read-only key** and shows the smallest policy that works (list the bucket under a prefix, read its objects). It never tests for write access.
- **The sign-in buttons wait** because each needs an app registered with the provider in the name of whoever runs DLWAY, and Google's needs a review ([D3](#8-decisions-needed)).

### 3.3 Two ways in

**Download** (every provider, every format):

- One file goes through the normal single-file import, including the parse-options step for a small CSV. A zip or tar is extracted as it is today.
- Several files or a prefix become **one dataset that keeps its folder layout**, so the Structure step's detection (COCO, YOLO, ImageFolder, VOC) works exactly as for a dropped folder.
- Bytes stream from the bucket into OPFS without being held in memory. Large objects are read in ranged parts, so a dropped connection retries one part, not the file. Small files download six at a time.
- The total size is shown before anything starts, checked against free browser storage (the Hugging Face source's 80% rule), with "query in place instead" offered when it will not fit.

**Query in place** (Parquet only at first, like Hugging Face):

- Nothing is copied. DuckDB reads only the byte ranges a query needs. One file, many files, or a Hive-partitioned prefix (`year=2025/month=10/…`).
- The route depends on P0. Reading the worker suggests:
  - **Private S3-style buckets** (AWS, R2, MinIO, Google with an HMAC key): DuckDB's own S3 mode works as it is. Because its settings are global, **one private S3-style connection can be live at a time**; a query that joins two private buckets with different keys is not possible in place, and the message says "download one of them".
  - **Plain links** (public objects, Azure SAS links): this depends on how the service answers a `HEAD` that carries a `Range` header. S3 answers `206` and works. A service that answers `200` falls into the whole-file fallback, unless DuckDB is opened with `reliableHeadRequests: false`.
  - **Signed S3 links** become the preferred route once issue #2228 is fixed upstream (the fix is small; we can offer it). They keep the secret out of DuckDB and allow several connections at once.
- If no route gives true ranged reads for a provider, that provider is download-only in P3 and says why.
- When a linked dataset is opened, the recorded size and ETag of its files are compared with the bucket's. A mismatch shows "changed in the bucket since it was linked", rather than quietly reading different data.

### 3.4 What is stored where

| Thing | Where | Never in |
| --- | --- | --- |
| The secret (key, token, SAS) | This browser only: IndexedDB `kv`, or memory when "Remember on this device" is unticked ([D2](#8-decisions-needed)). | Job input (jobs are saved to IndexedDB), the dataset model, `.dlway` bundles, pipeline definitions, run records, logs, error messages, analytics, DLWAY's server |
| The connection (provider, endpoint, region, bucket, a display name) | This browser, listed under Connections | — |
| On each dataset version | A new `bucketRef`: provider, endpoint, region, bucket, prefix, mode, and for each object its key, size, ETag, last-modified time and (after download) our content hash | The secret, or any signed link |

- **A stronger store where the route allows it.** The browser can keep a signing key that scripts may use but cannot read out (a non-extractable WebCrypto key). That works for everything our own code signs: listing, downloading, signed links. DuckDB's S3 mode needs the raw secret, so a connection used for private query-in-place cannot use it. P0's outcome decides how much of this we get.
- **A project opened on another device** still shows where its data came from. Opening a linked dataset there asks for a key for that bucket, the same way a private Hugging Face dataset asks for a token.

### 3.5 Honest limits

- Imports run while the tab is open, like every other import.
- The endpoint must be HTTPS, or localhost.
- A bucket that is only reachable on a private network works when the browser is on that network. This is one thing browser-direct does better than a relay would.
- Downloading costs the bucket's owner transfer fees. The size is shown first.
- Not supported at first, each shown with its reason: requester-pays buckets, objects encrypted with a customer-supplied key, archived objects (Glacier and the like), S3 directory buckets.
- Listing is by folder and by page. A prefix with more than about 100,000 objects is offered as query-in-place or a narrower prefix, not a download.
- A wrong computer clock breaks request signing. The error is recognised and explained.

## 4. Workstreams

### W1. The storage library

**Goal:** one small, provider-neutral library that everything else calls. No React, no stores, injectable `fetch` for tests.

New folder `lib/objectStore/`:

- `types.ts`: `ObjectStoreConnection`, `ObjectEntry` (key, size, etag, lastModified), the client interface (`list`, `head`, `openStream` with an optional range, `signedUrl`), and one error type with kinds `cors`, `auth`, `forbidden`, `not-found`, `clock`, `network`, `other`.
- `sigv4.ts`: header signing and signed links.
- `s3Client.ts`: ListObjectsV2 (paged, by delimiter, URL-encoded keys), HeadObject, GetObject. Virtual-hosted addresses for AWS; path-style for custom endpoints and bucket names containing dots.
- `parseLocation.ts`: `s3://`, `gs://`, `az://`, and the HTTPS forms of all three, into provider, bucket, prefix, region and endpoint. Lets a pasted link pre-fill the form, and lets "From URL" hand a bucket link over to this source.
- `rangedReader.ts`: the part-by-part stream with retry and an "object changed mid-download" check.
- `redact.ts`: strips the query string from any bucket URL before it reaches an error, a log line or a toast.
- `corsHelp.ts`: the per-provider rule and command, filled with the site's address.

**Done when** the unit tests in [§6](#6-testing) pass and the library has no import from `components/` or any store.

### W2. Connections and credentials

- `lib/objectStore/connections.ts` and `credentials.ts`, following [token.ts](lib/huggingface/token.ts): remembered or session-only, read at run time.
- "Test connection": one list call of one key, classified by W1's error kinds, with the CORS help from §3.1 when that is the cause.
- The Connections screen gets a "Cloud storage · kept on this device" group beside the database cards: name, provider, bucket, last test, datasets linked, *Forget key*, *Remove*. Database connections stay server-side and are labelled as such, so the difference is visible.

**Done when** a connection survives a reload when remembered and is gone when not; removing it leaves no secret in IndexedDB.

### W3. The wizard step

No artboard exists for this step ([D6](#8-decisions-needed)). It follows the Kaggle and Hugging Face layout (artboard 7a) on the shared `ui/hub.tsx` parts.

- New `components/studio/datahub/wizard/CloudBucketSource.tsx`.
- **Left:** provider tabs (S3-compatible · Google · Azure), a "paste a bucket link" field, saved connections, then the browser: breadcrumb, folders and files with size and date, checkboxes, filter by name, "select everything under this folder".
- **Right:** what is selected (count, total size, formats found, a detected layout if any), *Download* or *Query in place*, the storage check, the button.
- **Top bar:** "S3 · bucket-name · connected", like the Kaggle and Hugging Face pills.
- Turn on the three entry points (wizard card, empty-state button, a command-palette action) and correct the wizard's header comment.
- `AddDataSource` gains `"cloud"`; `Dataset.origin` gains `"cloud_storage"`; the places that switch on origin get the new case ([datasetMeta.ts](components/studio/datahub/ui/datasetMeta.ts), [DataHubHome.tsx](components/studio/datahub/home/DataHubHome.tsx), [DatasetLibrary.tsx](components/studio/datahub/DatasetLibrary.tsx), [StructureManager.tsx](components/studio/datahub/structure/StructureManager.tsx), [toLegacyDataSource.ts](lib/dataHub/model/toLegacyDataSource.ts)).

**Done when** a user can go from the card to a dataset in the library without leaving the wizard, and every failure names its cause and the next step.

### W4. The download job

- `lib/objectStore/importJob.ts`, a `bucketImport` branch of the import job beside `hfImport`. Its input holds the connection id and the chosen keys, never a secret.
- Reuses `putBlob`, `createByteReporter`, `ingestFolderAsDataset` and `addFile` exactly as the Hugging Face job does.
- Writes `bucketRef` on the new version. Cancel works mid-file. A failed job leaves no half dataset; its bytes are left to the storage sweep, as today.
- A `CloudBucketProvenance` chip in the dataset top bar: provider, bucket and prefix, "downloaded" or "queried in place".

**Done when** a 2 GB object and a 20,000-file image prefix both import with flat memory use, and a pulled network cable mid-import resumes.

### W5. Azure and Google

- `azureClient.ts`: List Blobs and Get Blob with a SAS; public containers. The SAS is appended at request time and never stored with the dataset.
- `gcsClient.ts`: the JSON interface for public buckets and a pasted access token (with a clear "this token expires in about an hour" line). HMAC keys reuse `s3Client.ts` pointed at Google's endpoint.
- Provider-specific CORS help (`az storage cors add …`, `gcloud storage buckets update --cors-file …`).

**Done when** the P1 journeys pass on both, against real accounts.

### W6. Query in place

- Widen `RemoteParquetRef`: `provider` becomes `"huggingface" | "s3" | "gcs" | "azure"`, `split` becomes optional, and bucket assets carry the connection id and each file's ETag. The stored URL is always the plain one.
- One dispatcher, `lib/dataHub/engine/registerRemote.ts`, replaces the two hard-coded Hugging Face calls. It fetches the right credential itself.
- `EngineHandle` gains what the chosen route needs (an S3-mode register, and setting the S3 options), with a lock so two private connections cannot interleave.
- Pipelines: teach [registerDatasetVersionTable.ts](lib/pipelines/assets/registerDatasetVersionTable.ts) to use the dispatcher, so linked datasets (bucket and Hugging Face) can feed a pipeline. Save Files keeps refusing them, correctly.

**Done when** `count(*)` over a 500 MB Parquet file in a private bucket transfers under 5% of the file, measured in the browser's network log.

### W7. Updates

- **Check:** list the prefix again and compare with `bucketRef`: added, changed, removed, and bytes. On click only; nothing polls.
- **Pull:** a new version (`createdBy: "sync"`). Objects whose key, size and ETag are unchanged reuse the blob already stored, so only changed bytes are downloaded. A linked dataset is re-pointed instead.
- **Pipeline step "Refresh from bucket"** (`data.refreshBucket`), modelled on the Hugging Face refresh step: the step stores the connection's id, not its key; the watermark is the object's ETag; same 100 MB single-table limit to start.

**Done when** changing one file out of a thousand downloads one file, and a scheduled pipeline picks it up.

### W8. Writing to a bucket

Outward-facing, so it is last and off by default.

- A per-connection write switch, reusing the wording and shape of the database write policy ([WritePolicyDialog.tsx](components/studio/datahub/database/WritePolicyDialog.tsx)).
- **Export** a dataset version to a prefix: its original files, Parquet, or a `.dlway` bundle. Multipart for large objects.
- **Never deletes. Never overwrites unless asked:** new objects are written with a create-only condition where the store supports one, and with a check first where it does not.
- **Pipeline step "Save to bucket"**, under the pipelines plan's rule for external writes: never retried automatically, reconciled not repeated. Each write carries its run id in the object's metadata, and the record of writes is kept in the project, since no server is involved.

**Done when** an export round-trips (export, then import from the same prefix, same content hash) on all three providers.

### W9. Privacy plumbing

- Every URL passes through `redact.ts` before it can reach an error, a job log or a toast. A test plants a signed link and fails if any query string survives.
- PostHog: a `before_send` scrub as a second layer; bucket names, endpoints and object keys are never event properties; network capture in session replay stays off or masked.
- The trust plan's network inventory gets one entry: "Cloud storage: your browser to the endpoint you typed. Keys stay in this browser. Nothing passes through DLWAY."
- A test asserts that P1 to P4 added no route under `app/api/`.

## 5. Order of work

| Phase | Work | Size | Needs |
| --- | --- | --- | --- |
| **P0. Spike** (no product code) | Against a real bucket on each provider: listing, ranged reads and signed links from the Studio's own address; which CORS headers are truly needed; the CORS-versus-key test. DuckDB: bytes transferred for `count(*)` on a large Parquet file over each route in §3.3, including `reliableHeadRequests: false`, a custom endpoint, a session token and Hive-partitioned names. The Hugging Face private check. Findings are appended to this file. | S | D4 |
| **P1. S3-compatible download** | W1, W2, W3, W4, the S3 half of W9 | L | D2, D6 |
| **P2. Azure and Google** | W5 | M | D4 |
| **P3. Query in place and updates** | W6, W7 | L | P0's answer |
| **P4. Writing** | W8 | M–L | D5 |
| **P5. Only if decided** | Sign-in buttons; a relay | — | D1, D3 |

P1 is useful on its own: it covers AWS, R2, MinIO, B2, Wasabi, Spaces, and Google with an HMAC key.

## 6. Testing

| Workstream | Tests |
| --- | --- |
| W1 | Signer against AWS's published worked examples for header and link signing, plus session tokens and odd keys (spaces, `+`, non-ASCII). Listing fixtures from AWS, R2, MinIO, Google and Azure: paging, folders, URL-encoded keys, empty prefixes. A table of location strings for `parseLocation`. The ranged reader: a failed part retries, a changed object aborts, cancel stops. |
| W2 | Remembered versus session-only; removal leaves nothing behind; each error kind maps to its message; the CORS help carries the current origin. |
| W3 | The browser harness (headless Chromium over CDP): card → connect → browse → select → import → dataset opens; a blocked bucket shows the rule; a wrong key says so. |
| W4 | With a mocked client: one file, a prefix, a cancel, a failure part-way, the storage-full path. Job input contains no secret (asserted on the saved job row). |
| W5 | The W3 and W4 journeys per provider. |
| W6 | The transfer measurement from the "done when"; an expired key or SAS gives a clear message; the lock keeps two connections apart; a pipeline reads a linked dataset. |
| W7 | Diff logic as pure unit tests; a pull re-downloads only what changed; the refresh step's watermark, following [refreshHuggingFace.test.ts](__tests__/lib/pipelines/refreshHuggingFace.test.ts). |
| W8 | Round trip; create-only refuses an existing key; a repeated run reconciles and does not write twice. |
| W9 | The planted-link test; the no-new-route test; during an import, the only hosts contacted are the bucket's (network log). |

**Where the tests run.** Local stand-ins for speed: MinIO (one Windows executable) for S3-style, Azurite (an npm package) for Azure. These are developer tools; users install nothing. **Stand-ins are permissive about CORS, which is the main risk, so each phase is signed off against real services** ([D4](#8-decisions-needed)).

## 7. Risks

- **Many users cannot change their bucket's CORS rule,** especially on a company bucket. Then browser-direct cannot work for them. The defences: Google's JSON route needs no change; the download-command way out; an honest message. Whether to go further is [D1](#8-decisions-needed).
- **Keys in a browser can be read by any script on the site.** DLWAY runs user-written code, in isolated workers, but the risk is real. The defences: ask for read-only keys, session-only as an option, the non-extractable store where the route allows, and no key ever in a file that leaves the device.
- **Query in place may be weaker than hoped** in the DuckDB version we ship: one private connection at a time, or download-only for a provider. P0 finds out before P3 is built.
- **S3-compatible stores differ in small ways** (addressing style, listing details, conditional writes). Each named store gets a fixture and one real check; others are labelled "should work".
- **A signed link in an error or an analytics event is a leaked credential** until it expires. W9 exists for this, and it is tested, not assumed.
- **Transfer fees and storage limits** surprise people. Sizes are shown before the download starts.
- **Writing to someone's bucket can destroy data.** Off by default, create-only, never deletes.

## 8. Decisions needed

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | For buckets whose owner will not add a CORS rule: offer a relay through DLWAY's server (keys and data would pass through it, it needs an account, and the host's time limits cap file size), or not. | **No relay.** Offer the copy-ready download command and "drop the folder here". This matches dropping our own git relay. Revisit only if real users are blocked. |
| D2 | "Remember on this device" for cloud keys: ticked by default, as you chose for Hugging Face, or unticked because these keys can be far more powerful than a read token. | Ticked, to match Hugging Face, with the key held in the non-extractable store wherever the route allows and a visible "use a read-only key" note. Your call. |
| D3 | "Sign in with Google / Microsoft / AWS". Each needs an app registered in the name of whoever runs DLWAY; Google's needs a review. | Not now. Keys, tokens and SAS cover the first release. Decide after P2, from what users ask for. |
| D4 | Real test buckets. CORS behaviour is the main risk, and local stand-ins do not reproduce it. | One small bucket each on AWS S3 (or R2), Google Cloud Storage and Azure, from you, with a throwaway read-only key. If only one is possible, S3. |
| D5 | Is writing to buckets (P4) wanted at all in this round? | Yes, after P3, off by default per connection. |
| D6 | The bucket step has no artboard. Build it on the Kaggle and Hugging Face pattern, or wait for a design. | Build on the 7a pattern now; restyle if you design one later. |

## 9. Out of scope

- A server relay or proxy of any kind (D1).
- Provider sign-in buttons, service-account key files, Azure account keys (D3).
- Querying CSV or JSON in place. DuckDB can do it, but it reads the whole file; it can follow Parquet.
- Table formats layered on buckets: Delta Lake, Iceberg, Hudi.
- Other stores: Google Drive, Dropbox, OneDrive, SFTP, HDFS.
- Background sync while the Studio is closed. Nothing runs when the tab is shut.
- Using a bucket as the place a project itself is saved.

## 10. Sources

- Google Cloud, [Cross-origin resource sharing](https://docs.cloud.google.com/storage/docs/cross-origin): JSON endpoints always allow CORS; XML endpoints follow the bucket's setting; `storage.cloud.google.com` never allows it.
- Google Cloud, [Cloud Storage OAuth scopes](https://docs.cloud.google.com/storage/docs/oauth-scopes): the read-only scope.
- AWS, [Download and upload objects with presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html): signed for one HTTP method; valid up to 7 days with a user's key, and no longer than the credential itself with temporary ones.
- AWS, [Elements of a CORS configuration](https://docs.aws.amazon.com/AmazonS3/latest/dev/ManageCorsUsingJava.html): `ExposeHeaders` and the one-wildcard rule for `AllowedHeaders`.
- Microsoft, [CORS support for Azure Storage](https://learn.microsoft.com/en-us/rest/api/storageservices/cross-origin-resource-sharing--cors--support-for-the-azure-storage-services): off by default, set per service on the account, at most five rules, not an authorisation mechanism.
- Microsoft, [Create a service SAS](https://learn.microsoft.com/en-us/rest/api/storageservices/create-service-sas): container scope, the read and list permissions, HTTPS-only and expiry, stored access policies.
- Cloudflare, [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors): signed links still need a CORS rule in a browser.
- DuckDB-WASM, [issue #2228](https://github.com/duckdb/duckdb-wasm/issues/2228): signed links fall back to a whole-file download from 1.30.0 on; open.
- Checks run in this repository on 10 October 2026: the installed DuckDB-WASM version and its worker's remote-open code; the wizard, Hugging Face, Kaggle and database sources; the dataset model's remote assets and their readers; the page's network policy; the PostHog client settings.
