# Data Hub: import from Google Drive and OneDrive

Plan written 2026-11-30. The decisions in §9 were all settled on the recommendation (D1–D11). P1–P4 are built and unit-tested; **nothing has run against a real Google or Microsoft account yet** (P0 and §7 are still the owner's to do). §12 lists what was built, where it differs from this plan, and what is left.

Markers used in §3:

- ✔ means the fact was checked in the provider's documentation on 2026-11-30. The sources are listed in §11.
- • means the fact comes from the provider's API reference but was not checked again today.
- ? means the fact is unknown and must be tested in P0 before anything depends on it.

---

## 1. What this adds

This adds two new sources to Data Hub's Add-data wizard: **Google Drive** and **OneDrive** (personal accounts, and work or school accounts). A person signs in with their own account and picks files (or a folder). Each pick becomes a versioned dataset in the library, exactly like a file dropped from the computer. Later the person can check whether those files changed in the drive and pull the changes as the next version. A pipeline step can also keep one file current.

**In v1:**

- **Sign-in.** People sign in with Google or Microsoft from the browser. Several accounts per provider are allowed. A sign-in is remembered on this device by default, or kept for this session only, and can be disconnected and revoked.
- **What can be picked.** One file, many files, or a folder. Folders work on OneDrive in v1, and on Google Drive only if P0 test G1 allows it (§3.1).
- **Google formats.** Google Sheets, Docs, Slides and Drawings are exported into formats Data Hub already reads (§4.7).
- **Share links.** People can paste a share link (Google Drive and Docs links, OneDrive and SharePoint-OneDrive links). The existing **From URL** source hands such links to the right source instead of failing on CORS.
- **Parse options.** One small CSV/TSV gets the same parse-options step a dropped file gets.
- **Large files.** Downloads are paced and resumable and go straight into browser storage, with a storage check before they start. Reloading the page or losing the connection costs one chunk, not the whole file.
- **Provenance.** A chip on the dataset shows where it came from. **Check for updates** and **Pull changes** make the next version, and only changed files are downloaded again.
- **Pipelines.** A new pipeline step: `data.refreshDrive`.
- **Connections screen.** A **Cloud drives** section lists the accounts.
- **Supporting changes.** The privacy page, network inventory, CSP and egress test are updated.

**Not in v1** (see §8): writing files back to a drive, query in place, SharePoint team sites, Dropbox/Box/iCloud, background polling and Google Photos. The provider interface (§4.3) is shaped so the other drives can be added later without changing the job or the data model.

---

## 2. Rules this follows

These rules come from the project's standing decisions and from what the Hugging Face and cloud-bucket sources already do:

1. **The browser talks to Google and Microsoft directly.** There is no new `/api/` route, and no file or token passes through DLWAY's servers. There is no install. Neither the person nor DLWAY has to pay (see D1 and D4 for the paid routes this plan avoids).
2. **Tokens stay in this browser.** They never go into a job's input (jobs are saved to IndexedDB), a pipeline definition, a `.dlway` bundle, a log line, an error message, a toast or analytics. This copies the rules in [lib/objectStore/connections.ts](../lib/objectStore/connections.ts) and [lib/huggingface/token.ts](../lib/huggingface/token.ts).
3. **Least access.** On Google, DLWAY uses `drive.file`, which reaches only the files the person picks. On Microsoft, it uses `Files.Read`, and asks for more only when a feature needs it (D5).
4. **Honest screens.** Anything that cannot work is shown disabled, with the reason (the DataHub design-system rule).
5. **Every new host goes into [lib/privacy/networkInventory.json](../lib/privacy/networkInventory.json) in the same change.** [scripts/check-network-hosts.mjs](../scripts/check-network-hosts.mjs) fails the build otherwise, and the privacy page draws its table from that file.
6. **Packages are added the safe way:** `npm install --package-lock-only`, then `npm pack` into `node_modules`. A plain install damages this tree.

---

## 3. How each provider works

### 3.1 Google Drive

| Topic | Fact | |
|---|---|---|
| Sign-in in a browser with no server | Google Identity Services' **token model** (`google.accounts.oauth2.initTokenClient`) gives an access token and no refresh token. The token lasts about an hour, and a new one needs a click (`requestAccessToken`). The code model needs a backend holding a client secret, which rule 1 excludes. | ✔ |
| Scope | `drive.file` is **non-sensitive and recommended**. It covers files the person opens with the app or picks in the Google Picker. `drive.readonly` is **restricted**: it needs restricted-scope verification plus a yearly third-party security assessment. | ✔ |
| Picker | The Google Picker needs the OAuth token, an API key (the developer key) and the **app id**, which is the Cloud project's number. The app id is what lets a pick grant `drive.file` access. | • |
| Picker scripts and frames | Scripts: `apis.google.com/js/api.js` and `accounts.google.com/gsi/client`. The Picker draws an iframe from `docs.google.com`. Google's own picker-element README also lists `drive.google.com` and `accounts.google.com` under `frame-src`. | ✔ (README) |
| **Picking a folder** | **Unknown.** No official statement says that picking a folder under `drive.file` gives access to the files inside it. Community reports disagree. | ? **G1** |
| Download | `GET https://www.googleapis.com/drive/v3/files/{id}?alt=media&supportsAllDrives=true` with `Authorization: Bearer`. `Range` is supported, so downloads can resume. | • |
| Pinning the bytes | Bytes can be read at a fixed revision with `files/{id}/revisions/{revisionId}?alt=media`, so a file edited during the download cannot mix two versions. | ? **G2** |
| Google Docs, Sheets, Slides | These can only be exported (`files/{id}/export?mimeType=…`). The exported content is capped at **10 MB**. An export is generated on request, so it cannot be resumed. | ✔ |
| Change markers | Binary files have `md5Checksum`, `sha256Checksum`, `headRevisionId`, `size` and `modifiedTime`. Google-native files have only `version` and `modifiedTime`. | • |
| Link-shared files | A person who has never opened a link-shared file may need `X-Goog-Drive-Resource-Keys: {id}/{resourceKey}`. The key is in the share link (`resourcekey=`). | ✔ |
| Shortcuts | `mimeType` is `application/vnd.google-apps.shortcut`, and the target is in `shortcutDetails.targetId` / `targetResourceKey`. Whether `drive.file` reaches the target of a picked shortcut is unknown. | ✔ / ? **G3** |
| Public files without sign-in | Whether `files/{id}?alt=media&key={API key}` reads an "anyone with the link" file from a browser is unknown. | ? **G4** |
| Owner blocked download | `capabilities.canDownload` is false when the owner turned off download/copy for viewers. | • |
| Shared drives | Requests need `supportsAllDrives=true`. The Picker needs the `SUPPORT_DRIVES` feature and a shared-drives view. | • |
| Account label | Whether `about.get?fields=user(emailAddress,displayName)` works with `drive.file` alone is unknown. If it does not, DLWAY adds `openid email` and calls userinfo. | ? **G5** |
| Popups | The token client opens a popup and talks to the opener. **Correction:** the site does send `Cross-Origin-Opener-Policy: same-origin-allow-popups` on Vercel ([vercel.json](../vercel.json)), which popups need to keep working. MSAL's callback page must not have it, so it is excluded there. | • |

**Why `drive.file` + Picker and not our own Drive browser:** a browser that lists the whole Drive needs `drive.readonly`. That scope is restricted, and a restricted scope means a yearly security assessment that the app pays for. The Picker is Google's own window, and it is what makes the non-sensitive scope usable. The cost is that the Google side of the wizard looks less like the bucket browser than the OneDrive side does.

### 3.2 OneDrive (Microsoft Graph)

| Topic | Fact | |
|---|---|---|
| Sign-in in a browser with no server | Register an Entra app with the **single-page application** platform. It uses auth code + PKCE and has no secret. SPA refresh tokens last **24 hours, fixed** (not sliding). After that, the person has to sign in again interactively. The hidden-iframe fallback fails when third-party cookies are blocked. | ✔ |
| Library | MSAL.js (`@azure/msal-browser`, MIT) handles PKCE, the token cache, multiple accounts and claims challenges. | • |
| Permissions (delegated) | `Files.Read` covers the person's own OneDrive. `Files.Read.All` also covers items in other people's drives (shared links, shortcuts). `User.Read` gives the name and email, and `offline_access` gives refresh tokens. By default neither Files permission needs admin consent, but an organisation can restrict user consent. | • |
| Unverified apps | If an organisation has risk-based step-up consent turned on, its users **cannot consent** to a newly registered multi-tenant app without **publisher verification**. Consent screens show "Unverified". Publisher verification needs a Microsoft Cloud Partner Program account, but no paid licence. | ✔ |
| Download | Following `/content`'s 302 redirect fails CORS. Instead, select `@microsoft.graph.downloadUrl`, then fetch it **without** an Authorization header, with `Range` on that URL. The URL is short-lived (about an hour), so it is fetched again when it stops working. | ✔ / • |
| Change markers | `quickXorHash` is the only hash guaranteed on both personal and work accounts. `sha256Hash` is "not supported, don't use", and `sha1Hash` is being withdrawn on personal accounts. `cTag` changes when content changes, and `eTag` also changes on metadata edits. | ✔ |
| Delta | `delta` is documented on the drive root only, and it does not cover shared folders. A check for updates therefore **lists the folders again**, as the bucket check does. | ✔ |
| "Shared with me" | `drive/sharedWithMe` and `drive/recent` are **deprecated and stop returning data after November 2026**. Files shared with the person are reached by **share link** (`GET /shares/u!{base64url(link)}/driveItem`), or through a shortcut added to My files (`remoteItem`). | ✔ / • |
| Microsoft's File Picker v8 | Microsoft hosts this picker in an iframe or popup and talks to it over a `MessagePort`. Picker tokens use other scopes (`OneDrive.ReadOnly` for personal accounts). There are community reports of it breaking. It is **not used in v1** (D3). | ✔ |
| Throttling | Graph answers 429 or 503 with `Retry-After`. | • |
| Download hosts | Personal and work download URLs are served from Microsoft content hosts (`*.sharepoint.com` for work accounts, a consumer content host for personal ones). The exact consumer host is recorded in P0 for the network inventory. | ? **M1** |

---

## 4. Design

### 4.1 What the person does

**Google Drive, files**

1. In Add data, the person chooses **Google Drive**.
2. They click **Sign in with Google**. A popup opens; the person agrees once and the popup closes.
3. They click **Choose from Google Drive**, and Google's Picker opens over the wizard. They browse My Drive, Shared with me or Shared drives, and pick one or many files.
4. The right column lists what was picked, with types and sizes. Google Sheets show **"comes in as an Excel workbook, every tab"**. Storage and data-saver warnings appear here too.
5. The person names the dataset, chooses **one dataset per file** or **one dataset with all files**, and imports.
6. One small CSV goes to parse options first. Every row in the list shows its job's progress, as bucket imports do now.

**Google Drive, a link.** The person pastes `drive.google.com/file/d/…` or `docs.google.com/spreadsheets/d/…`.

- If the file is public and G4 passes, it is read without signing in.
- Otherwise the Picker opens on that one file (`DocsView.setFileIds`), and confirming the pick grants access. Under `drive.file`, a link alone never grants access to a private file.

**Google Drive, a folder.** This depends on G1.

- **If G1 passes:** the person picks a folder, and the wizard lists everything under it (recursive `files.list`). The folder keeps its layout, so Structure detection (COCO, YOLO, ImageFolder, VOC) works.
- **If G1 fails:** the Picker's folder view still lets the person multi-select the files in a folder. The wizard explains that whole folders need D2's broader access, and points to "zip the folder and pick the zip" as the reliable route for big image folders.

**OneDrive**

1. The person chooses **OneDrive** and clicks **Sign in with Microsoft**. A popup opens. Personal, work and school accounts all work.
2. A browser in the wizard (like the bucket browser) shows My files: a breadcrumb, folders, files, sizes and dates. The person ticks files, or ticks a whole folder. Search uses `/me/drive/root/search(q=…)`.
3. A **Paste a link** tab takes OneDrive and SharePoint-OneDrive share links. This is how files shared with the person are reached now that "Shared with me" is gone.
4. The right column and the import work as on Google.

**Later**

- The dataset's top bar shows **"Google Drive · sales.xlsx · imported 30 Nov · Check for updates"**. A check says "2 changed, 1 new". **Pull changes** makes the next version and downloads only what changed.
- If the sign-in has expired, the chip and the job row show **Sign in again**. A download that was interrupted carries on from its last whole part.

**Pipelines.** A **Refresh from a cloud drive** step names one table file. Each run publishes a new version when the file changed (see §4.9 for its limits).

### 4.2 Wizard screens

- **Tiles.** Two tiles are added to `SOURCES` in [AddDataWizard.tsx](../components/studio/datahub/AddDataWizard.tsx) (`google-drive`, `onedrive`), next to Cloud bucket. A tile is disabled, with a reason, when:
  - the provider is not set up on this address (env vars missing), or
  - the browser is offline, or
  - the organisation's network policy does not list the provider's hosts (§4.10).
- **Layout.** The layout is the Kaggle / Hugging Face / bucket **7a pattern**: source and picking on the left, selection summary on the right, with the wide container the wizard already uses for those sources. It is built on `ui/hub.tsx` primitives (`Panel`, `Callout`, `Segmented`, `Tag`, `HubButton`) and has no new styling.
- **Top-bar chip.** The chip reads "Google Drive · connected as a@gmail.com" with **Switch account** and **Disconnect**, matching the existing Hugging Face, bucket and Kaggle chips.
- **`DriveSelectionPanel.tsx`.** This is the right column, shared by both providers. It shows:
  - each picked item with a badge (`fileBadge`), its size and its export chip, plus a remove button;
  - totals by format (reusing `summarize` / `fitsInStorage` from [lib/objectStore/selection.ts](../lib/objectStore/selection.ts));
  - the dataset name (from `suggestName`);
  - the layout toggle. It defaults to "one per file" for tables and "together" for images, media or mixed picks, and is always shown when more than one file is picked;
  - the Structure hint when the paths look like a known template;
  - warnings for items that can't be downloaded, are too big to export, or are missing;
  - the primary button, **Import N files →**.
- **Narrow windows.** The two columns stack, as the existing sources do.
- **Other entry points.** DataHubHome gets two quick-source buttons, and [DataHubCommandPalette.tsx](../components/studio/datahub/DataHubCommandPalette.tsx) gets "Import from Google Drive" and "Import from OneDrive".

### 4.3 Code layout

New code:

```
lib/cloudDrive/
  types.ts            DriveProvider interface, DriveAccount, DriveItem, DriveError (kinds: auth, consent, admin-approval,
                      not-picked, forbidden, not-found, too-big-to-export, cannot-download, changed, throttled, network, other)
  accounts.ts         accounts + tokens: IndexedDB kv when remembered, memory otherwise (pattern: lib/objectStore/connections.ts)
  links.ts            recognise and parse Google / OneDrive / SharePoint share links (pure)
  selection.ts        summary, name, layout default, path collisions ("name (2).csv") (pure)
  importJob.ts        the "driveImport" job (§4.6)
  reviewDownload.ts   one small CSV/TSV fetched for the parse-options step (pattern: lib/objectStore/reviewDownload.ts)
  updates.ts          check and pull (§4.8)
  google/
    loadScripts.ts    loads GIS + Picker scripts once, on demand, only when the Google tile is opened
    auth.ts           token client, login_hint per account, expiry, revoke
    picker.ts         builds and opens the Picker, maps picked docs to DriveItem handles
    driveApi.ts       files.get / files.list / alt=media / revisions / export, error mapping, backoff
    exportFormats.ts  Google-native type -> export MIME and file extension (pure)
  microsoft/
    msal.ts           lazy PublicClientApplication, popup with redirect fallback, silent token, interaction-required handling
    graph.ts          /me, children (paged), item, search, /shares, fresh downloadUrl, error mapping, Retry-After
components/studio/datahub/wizard/
  GoogleDriveSource.tsx, OneDriveSource.tsx, DriveSelectionPanel.tsx, DriveAccountChip.tsx
components/studio/datahub/CloudDriveProvenance.tsx                       (pattern: CloudBucketProvenance.tsx)
components/studio/datahub/database/CloudDriveAccounts.tsx                (next to CloudStorageConnections.tsx)
app/oauth/callback/microsoft/page.tsx                                     MSAL popup/redirect landing; does nothing else
public/.well-known/microsoft-identity-association.json                    publisher-domain proof for the Entra app
lib/pipelines/adapters/refreshDriveAdapter.ts                             + schema, palette entry, operation info
components/studio/pipelines/editor/config/RefreshDriveForm.tsx
```

`DriveProvider` is the seam that lets Dropbox or Box be added later:

```ts
interface DriveProvider {
  id: "google" | "microsoft";
  availability(): { ok: true } | { ok: false; reason: string };  // env set, online, network policy
  signIn(options: { loginHint?: string; scopes?: string[] }): Promise<DriveAccount>;  // from a click only
  token(accountId: string): Promise<string>;                       // never prompts; throws DriveError("auth")
  describe(accountId: string, handles: DriveItemHandle[]): Promise<DriveItem[]>;
  list?(accountId: string, folder: DriveItemHandle, signal: AbortSignal): AsyncIterable<DriveItem>;
  readPlan(accountId: string, item: DriveItem): ReadPlan;          // url + how each request is authorised or re-resolved
  resolveLink(url: string): Promise<DriveItemHandle | { needsPick: DriveItemHandle }>;
  disconnect(accountId: string, options: { revoke: boolean }): Promise<void>;
}
```

Changes to existing code:

| File | Change |
|---|---|
| [AddDataWizard.tsx](../components/studio/datahub/AddDataWizard.tsx) | `AddDataSource`, `SOURCES`, `SOURCE_LABEL`, top-bar chips, the two panels, a new `addDriveDataset` prop. The From URL error path hands Drive/OneDrive links over (it already does this for bucket addresses with `bucketAddress`). |
| [DataHub.tsx](../components/studio/DataHub.tsx) | `importFileJob` gains `driveImport` and `drivePull` branches, and `addDriveDataset` is added (a copy of `addBucketDataset`). |
| [lib/jobs/types.ts](../lib/jobs/types.ts) | `isDownloadJob` counts `driveImport`, so a reload holds the job and resumes it. |
| [lib/dataHub/model/types.ts](../lib/dataHub/model/types.ts) | `origin` gains `"cloud_drive"`, and `DriveRef` / `DriveItemRef` are added along with `DatasetVersion.driveRef` (§4.4). |
| [lib/dataHub/store/datasetStore.ts](../lib/dataHub/store/datasetStore.ts) | `setDatasetDriveOrigin` is added, next to `setDatasetBucketOrigin`. |
| [ui/datasetMeta.ts](../components/studio/datahub/ui/datasetMeta.ts), [DatasetLibrary.tsx](../components/studio/datahub/DatasetLibrary.tsx), [home/DataHubHome.tsx](../components/studio/datahub/home/DataHubHome.tsx) | Origin label "cloud drive" and a library filter with its count. |
| [ProfileView.tsx](../components/studio/datahub/ProfileView.tsx), [structure/StructureManager.tsx](../components/studio/datahub/structure/StructureManager.tsx) | Show `CloudDriveProvenance` where `CloudBucketProvenance` is shown. |
| [lib/dataHub/bundle/format.ts](../lib/dataHub/bundle/format.ts) | `driveRef` goes into bundles without the account email, account id or resource keys (§4.10). |
| [lib/objectStore/redact.ts](../lib/objectStore/redact.ts) | Moves to `lib/net/redact.ts`, re-exported from the old path, with new patterns (§4.10). |
| [lib/objectStore/updates.ts](../lib/objectStore/updates.ts) | The "build the next version from a diff" part moves to a shared helper (§4.8). The bucket tests must still pass unchanged. |
| [proxy.ts](../proxy.ts) | `frame-src` gains the Picker hosts (§4.10). |
| [networkInventory.json](../lib/privacy/networkInventory.json), [app/privacy/page.tsx](../app/privacy/page.tsx), [scripts/egress-smoke.mjs](../scripts/egress-smoke.mjs), `.env.example` | §4.10 and §7. |

### 4.4 Data model

```ts
/** One file of a cloud drive as it was when the dataset was made from it. Never holds a token, a download URL or a resource key. */
export interface DriveItemRef {
  id: string;
  /** OneDrive drive id, and the Google shared drive id when there is one. */
  driveId?: string;
  name: string;
  /** Where it sits in the dataset's file tree. */
  path: string;
  mimeType?: string;
  size: number;
  /** What identifies the content that was read. Google binary files: headRevisionId. Google-native files: version. OneDrive: cTag. */
  revision: string | null;
  checksum?: { kind: "sha256" | "md5" | "quickXor"; value: string };
  modifiedTime: string | null;
  /** Set when a Google file was exported: the MIME type it was exported as. */
  exportedAs?: string;
  /** Our content hash of the stored bytes. */
  hash?: ContentHash;
}

export interface DriveRef {
  provider: "google" | "microsoft";
  /** The account record in this browser (lib/cloudDrive/accounts.ts). On another device there is none, and a check asks the person to sign in. */
  accountId: string;
  /** Shown on the chip ("a@gmail.com"). Not written into bundles. */
  accountLabel: string;
  /** Folders taken whole: on a check, a new file inside one of them counts as added. */
  folders?: { id: string; driveId?: string; path: string }[];
  layout: "single" | "folder";
  mode: "import";
  items: DriveItemRef[];
  importedAt: number;
}
```

Job inputs are saved to IndexedDB, so they name the account and list items. They never carry tokens:

```ts
interface DriveImportJobInput {
  driveImport: true;
  provider: "google" | "microsoft";
  accountId: string;
  datasetName: string;
  /** "each": one job per file, so the wizard enqueues one job per file and this is always one item. "folder": one dataset keeping paths. */
  layout: "each" | "folder";
  items: { id: string; driveId?: string; name: string; path: string; size: number; revision: string | null; exportAs?: string }[];
  folders?: DriveRef["folders"];
}
interface DrivePullInput { drivePull: true; datasetId: string; versionId: string }
```

Resource keys from pasted Google links are kept next to the account's token in `accounts.ts`, keyed by file id. They are never kept in a job, a ref or a bundle.

### 4.5 Accounts and tokens

Account records live in IndexedDB `kv` under `cloudDrive.accounts`. Each record holds `{ id, provider, label, providerUserId, remember, createdAt, lastUsedAt }`.

**Google**

- One token per account is kept as `{ token, expiresAt, scopes }`. It is held in memory, or in `kv` under `cloudDrive.token.{id}` when the person chose to remember it.
- Remembering the token only saves a click within the hour it lasts, so the screen says that plainly.
- To get a new token, the person clicks; DLWAY then calls `requestAccessToken({ prompt: "", login_hint })`. When consent is already given, the popup closes by itself.

**Microsoft**

- MSAL holds the tokens. `cacheLocation` is `localStorage` when remembered and `sessionStorage` when not. `acquireTokenSilent` uses the refresh token for up to 24 hours after sign-in, and `InteractionRequiredAuthError` turns into `DriveError("auth")`.
- MSAL's cache format and any encryption it applies are checked in P0 (test **M2**). If it cannot honour the remember choice, a custom cache is put in `kv`.

**Several accounts**

- Several accounts per provider are allowed (a personal and a work Microsoft account, for example).
- **Switch account** in the chip signs in another account. The wizard always shows which account a pick is from.

**Disconnect**

- Disconnect forgets the account and its tokens on this device.
- **Disconnect and revoke** on Google calls `google.accounts.oauth2.revoke`. On Microsoft there is no browser revoke, so the screen links to the account's "apps with access" page: account.live.com for personal accounts, myapps.microsoft.com for work accounts.

**DLWAY sign-out** does not clear Hugging Face tokens or bucket keys today. See D7.

### 4.6 The import job (`driveImport`)

The job runs in the existing import job runner, so closing the wizard never cancels it. It runs these steps in order:

1. **Token.** Get the account's token without a prompt. If there is none, or it has expired, the job fails with a **retryable** `DriveError("auth")`. The job row and the Jobs screen offer **Sign in again**, which gets a token from the click and re-queues the job. Downloads continue from saved parts.
2. **Describe.** Fetch fresh metadata for every item.
   - An item that is gone or trashed fails the job with the item's name.
   - A revision that moved since the pick is taken as the new one and noted in the log.
   - On Google, an item with `canDownload: false` stops the job with the owner-blocked message (§4.11).
3. **Preflight.**
   - Check storage with the 80% rule (`fitsInStorage`).
   - Warn about large downloads when data saver is on (`useDataSaver`).
   - For Google files up to 8 MB that carry a `sha256Checksum`, compare it with this project's blob index (`findDatasetsByContentHash`). Our hash for inputs up to one 8 MB chunk is a plain SHA-256, so a duplicate is found **before** anything is downloaded, and the row offers **Link it** / **Keep copy** as dropped duplicates do.
4. **Download.**
   - **Binary files** go through `fetchResumable` ([lib/net/downloads/fetchFile.ts](../lib/net/downloads/fetchFile.ts)), the same manager the Hugging Face import uses, into OPFS (`putBlob`). This gives pausing, the download-speed limit and resuming after a reload.
   - The download id is stable (`downloadId("gdrive" | "onedrive", fileUrl)`, built from the address without the token).
   - The `fetch` hook adds a fresh Google token to each request. On OneDrive it fetches a new `downloadUrl` when the old one returns 401 or 403.
   - Google's `sha256Checksum` is passed as `expectedSha256`, so the whole file is verified.
   - Files up to 32 MB run six at a time and bigger ones run one at a time, as in the bucket import.
   - **Exports** use one plain GET, with progress from `readBody`. The response is held in memory because it is 10 MB at most.
5. **Same-file check.**
   - On Google, read the pinned revision (G2). If pinning is not possible, compare `headRevisionId` before and after.
   - On OneDrive, compare `cTag` and size before and after.
   - A difference raises `DriveError("changed")`: "sales.csv changed in Google Drive while it was being read. Import it again to read the new version."
6. **Ingest.**
   - One file goes to `addFile`, so every existing format, archive and bundle path applies.
   - A folder layout goes to `ingestFolderAsDataset` with the relative paths, so Structure detection runs.
   - One small CSV/TSV does not reach this step: it was fetched earlier through `reviewDownload.ts` and went to parse options, as `downloadForReview` does for buckets.
7. **Record.** Write `driveRef` with `setDatasetDriveOrigin`, call `forgetDownload` on the finished downloads, and release the download's blob references (as the bucket job does).

Throttling (Google `rateLimitExceeded` / `userRateLimitExceeded`, Graph 429/503) is handled with exponential backoff and `Retry-After`. It is logged as a warning, not as a failure.

### 4.7 Google-native files

| Google type | Exported as | Then |
|---|---|---|
| Sheets | `.xlsx`, keeping every tab. A one-tab sheet can be exported as `.csv` instead, from a per-item choice. | The existing workbook import, with its sheet picker |
| Docs | `.docx` (default) or `.md` | The existing DOCX / Markdown importers |
| Slides | `.pdf` | The existing PDF import (OCR when it is scanned) |
| Drawings | `.png` | An image dataset |
| Forms | Cannot be exported. The item is disabled with: "Link the form to a Google Sheet (Responses → Link to Sheets) and pick that sheet." | — |
| Sites, My Maps, Apps Script, Jamboard and other Google-only types | Shown disabled: "Google doesn't let apps download this kind of file." | — |
| Anything over 10 MB once exported | Fails up front when its size can be estimated, otherwise on the 10 MB error. Message: "Google exports at most 10 MB. In Sheets use File → Download → .xlsx, then drop the file here." | (D10) |

### 4.8 Keeping a dataset current

- **`CloudDriveProvenance`** is a copy of [CloudBucketProvenance.tsx](../components/studio/datahub/CloudBucketProvenance.tsx). It shows the provider, the first item's name (or "N files"), when it was imported, and **Check for updates**. Nothing polls.
- **Check.** Describe each recorded item again and list each folder taken whole again. Compare by `id` plus `revision`/`checksum`/`size` to get **added / changed / removed / unchanged** with `bytesToFetch`. This is the same shape as `BucketDiff`, and the chip uses the same `describeDiff` wording.
- **Pull** is a `drivePull` job. It is refused if the dataset has moved past the version that was checked, as `runBucketPull` does. Unchanged files keep their stored blobs; changed and added files are downloaded as in §4.6; removed files are left out. The new version is `createdBy: "sync"` with the label "pulled from Google Drive: 2 changed, 1 added".
- **Shared helper.** The part of `runBucketPull` that builds the next version (keep unchanged assets, swap changed ones, add new ones, compute stats, call `addVersion`) moves to `lib/dataHub/remoteSync.ts`, and buckets and drives both call it. Today's bucket tests are the safety net for that move.

### 4.9 Pipeline step `data.refreshDrive`

This step is modelled on [refreshBucketAdapter.ts](../lib/pipelines/adapters/refreshBucketAdapter.ts).

- **Config:** `{ projectId, provider, accountId, accountLabel?, fileId, driveId?, fileName, exportAs?, whenUnchanged: "skip" | "pass", restartToken?, output }`. It never holds a token.
- **Each run:** describe the file. If its revision is the one the last successful run delivered (the watermark), end without output or pass the old output on. Otherwise download it (100 MB cap, `MAX_FETCH_BYTES`), compare content hashes, and publish when the content differs.
- **Form:** **Choose file…** opens the same Picker (Google) or browser (OneDrive), so nobody types an id.
- **Limits written on the step:**
  - It runs in the browser, so nothing refreshes while Studio is closed.
  - A Google sign-in lasts about an hour. A scheduled run after that stops with "Sign in to Google Drive again", and the next run after signing in carries on.
  - A Microsoft sign-in keeps working for 24 hours.
  - One table file per step.

### 4.10 Security and privacy

- **CSP ([proxy.ts](../proxy.ts) `buildAppCsp`).**
  - `frame-src` gains `https://docs.google.com https://drive.google.com`, plus `https://accounts.google.com` if P0 shows the GIS or Picker iframes need it.
  - `script-src` already allows scripts that our nonced code inserts (`'strict-dynamic'`), so the Google script hosts need no entry. P0 confirms there are no violations.
  - `connect-src` already allows `https:`.
  - The OneDrive side needs no frame host, because it has no picker and renewal after 24 hours is a click.
- **Industry mode.** [proxy.ts](../proxy.ts) narrows `connect-src` to the organisation policy's origins. The tiles read the policy (`lib/ai/policy-client.ts`) and are disabled, with "Your organisation's network policy doesn't allow Google Drive", unless the policy's `networkOrigins` include the provider's hosts.
- **Network inventory.** There are two new entries with `via: "browser"` and `when: "deliberate"`:
  - **Google Drive:** `www.googleapis.com`, `accounts.google.com`, `apis.google.com`, `docs.google.com`, `drive.google.com`, `oauth2.googleapis.com` (revoke). It sends "Your Google sign-in, and requests for the files you pick. Nothing from your datasets is sent."
  - **OneDrive:** `login.microsoftonline.com`, `login.live.com`, `graph.microsoft.com`, `*.sharepoint.com`, plus the consumer download host from M1.

  The privacy page and the egress smoke test both read this file.
- **Privacy page.** Add Google's required statement: DLWAY's use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. Also say plainly that files are copied into this browser only, and that no copy passes through DLWAY.
- **Redaction.** `lib/net/redact.ts` adds patterns for:
  - JWTs (`eyJ…​.…​.…`, Microsoft tokens);
  - `tempauth=` (OneDrive download URLs);
  - `resourcekey=`;
  - `key=` (API key);
  - `code=` / `state=`, as the Hugging Face callback already redacts them.

  Every `DriveError` message, job log line and `lastTest`-style detail goes through `redactText`. This matters because `instrumentation-client.ts` captures exceptions.
- **Analytics.** Nothing beyond what an import already records. If the import event has a source field, the two new values are `google_drive` and `onedrive`. File names, ids and emails are never sent.
- **Bundles.** `driveRef` is kept so another device can still say where a dataset came from and check it after signing in. `accountId`, `accountLabel` and resource keys are dropped. File ids are kept, since they grant nothing without access.
- **Client ids and the API key are public** (`NEXT_PUBLIC_*`), as the Hugging Face client id is. The Google API key is restricted by HTTP referrer and to the Picker API (and the Drive API, if G4 uses it).

### 4.11 Errors, in the person's words

| Cause | What the screen says | What it offers |
|---|---|---|
| Popup blocked | "Your browser blocked the sign-in window." | Retry. On Microsoft, a full-page sign-in that comes back here, as the Hugging Face sign-in does. |
| Consent refused or window closed | "Sign-in was cancelled. Nothing was shared." | Sign in |
| Google token expired, or Graph `InvalidAuthenticationToken` | "Your Google sign-in has expired (it lasts about an hour)." | Sign in again (resumes) |
| Google `appNotAuthorizedToFile` / 404 on a pasted link | "DLWAY can only open Drive files you choose in Google's picker." | Choose it (opens the Picker on that file) |
| Google `canDownload: false` | "The owner of this file turned off downloading for viewers." | — |
| Google `exportSizeLimitExceeded` | §4.7 | — |
| Google `cannotDownloadAbusiveFile` | "Google flagged this file and only its owner can download it." | — |
| Entra AADSTS65001 | "Microsoft needs your consent first." | Sign in |
| Entra AADSTS90094 / admin approval | "Your organisation needs an administrator to approve DLWAY before you can use OneDrive here." | A copyable request explaining what DLWAY asks for (D4) |
| Entra AADSTS50020 / account type | "This kind of Microsoft account can't be used with DLWAY's app registration." | — |
| 403 on a shared item | "You don't have access to this file in OneDrive any more." | — |
| File changed mid-read | §4.6 step 5 | Import again |
| Not enough browser storage | "This needs X; about Y is free in this browser." | Pick less |
| Offline | Tiles disabled: "You're offline." | — |

### 4.12 Limits stated in the product

These limits are stated in the wizard's hints and on the step:

- **Google:** DLWAY sees only the files the person picks; a Google sign-in lasts about an hour; Google files export at 10 MB at most; files whose owner blocked downloads cannot be read; folders work only if G1 passes, or with the broader access in D2.
- **OneDrive:** work accounts may need an administrator's approval; SharePoint team sites are not supported in v1; files shared with the person are opened through their link, or by adding a shortcut to My files; a sign-in renews by itself for 24 hours.
- **Both:**
  - Studio must stay open while an import runs, as it must for every import today.
  - The data is **copied**: later edits in the drive arrive only through **Pull changes**.
  - Browser storage is the ceiling on size.

---

## 5. Phases

Each phase ends with its tests passing, a browser check with real accounts, and its findings written back into this file.

### P0: spike (size: S)

The owner first registers the test apps (§7). Then, in a scratch page on dev port 3005, the following questions are answered with results recorded in a new §12:

| Test | Question | Decides |
|---|---|---|
| **G1** | Picking a folder under `drive.file`: can its files be listed and downloaded? Does that include files added to it after the pick, files the person doesn't own, and shared-drive folders? | Google folders (D2) |
| **G2** | Does `revisions/{headRevisionId}?alt=media` work under `drive.file`, with `Range`? | Pinning bytes (§4.6 step 5) |
| **G3** | Picked shortcut: is the target readable? | Shortcut handling |
| **G4** | Public "anyone with the link" file: does it read from a browser with the API key and no sign-in? Does that include a resource-key file? | Sign-in-free links |
| **G5** | Does `about.get` return the email under `drive.file` alone? | Scopes |
| G6 | Picker in Chrome, Edge, Firefox and Safari: any CSP violations? Does it work with third-party cookies blocked? Does `setFileIds` preselect a pasted file? | CSP, link flow |
| G7 | 300 MB file: `Range` resume across a reload; a token expiring mid-download, then a click to resume | Job design |
| **M1** | `downloadUrl` from a browser, with `Range`, for a personal and a work account: which hosts serve it, and how long does it stay valid? | Inventory, re-resolve |
| **M2** | MSAL: bundle size when lazy-loaded; cache under `localStorage` vs `sessionStorage`; popup on this site's headers | D3, §4.5 |
| M3 | Unverified multi-tenant app: consent with a personal account and with an M365 developer-tenant user, under default consent settings | D4 |
| M4 | `/shares/u!…/driveItem` with `Files.Read` vs `Files.Read.All`, for a personal and a work share link; `remoteItem` shortcuts | D5 |
| M5 | Folder of 5,000 files: listing time and throttling | Folder caps |

**Exit:** every **bold** test above has an answer, and §9's decisions are settled.

### P1: Google Drive files (size: L)

- **Built:** `lib/cloudDrive/{types,accounts,links,selection,importJob,reviewDownload}.ts` and `google/*`.
  - Wizard: the Google tile, `GoogleDriveSource`, `DriveSelectionPanel` and the account chip.
  - Data: the `driveImport` job branch, `isDownloadJob`, the `cloud_drive` origin, `driveRef`, `setDatasetDriveOrigin` and the library label and filter.
  - Behaviour: the Google-native exports from §4.7 and the parse-options step for a small CSV.
  - Duplicates: the duplicate check before download.
  - Supporting changes: CSP, network inventory, privacy page, redaction, `.env.example`.
- **Accepted when:**
  - With a real account, these become datasets: a CSV (through parse options), a 300 MB Parquet (resumed after a reload), a Sheet with three tabs (sheet picker shown) and a Doc.
  - An expired token shows Sign in again and resumes.
  - `check-network-hosts` passes, and the egress smoke test with the Google journey passes.
  - No token appears in IndexedDB jobs, logs or bundles (a test searches for it).

### P2: OneDrive (size: L)

- **Built:** `microsoft/*`, the MSAL landing page, `OneDriveSource` (browser, search, link tab), whole folders keeping their layout (Structure detection), share links, the work-account admin-approval message, and the Microsoft inventory entry.
- **Accepted when:**
  - With a personal account and a work (developer-tenant) account, these are imported: a file, a folder with a COCO layout (Structure opens on it), and a share link from another account.
  - Throttling is survived on a 5,000-file folder.

### P3: Links and polish (size: M)

- **Built:**
  - From URL hands over Drive, Docs, OneDrive and SharePoint-OneDrive links.
  - Google folder support if G1 passed (otherwise the multi-select path, with its explanation).
  - Command palette entries and DataHubHome quick buttons.
  - The **Cloud drives** section on the Connections screen: accounts, remembered or not, token state, last used, Disconnect, Disconnect and revoke.
  - Accessibility pass: keyboard through the browser and the selection list, focus after the Picker closes.
- **Accepted when:** each link form in `links.ts` tests is opened end-to-end at least once by hand.

### P4: Keeping current (size: M)

- **Built:** `CloudDriveProvenance`, check and pull, the `drivePull` job, the shared `remoteSync.ts` (bucket tests unchanged and green), and `data.refreshDrive` with its form and palette entry.
- **Accepted when:**
  - After editing the Sheet in Google and replacing a file in OneDrive, Check says what changed and Pull makes a version that downloaded only those files.
  - A scheduled pipeline run publishes a changed OneDrive CSV.
  - A Google run after expiry stops with the sign-in message.

### P5: Later, only if decided (§8)

---

## 6. Testing

**Unit tests (vitest)** go in `__tests__/cloudDrive/`:

- `links.test.ts`: every Google and Microsoft link form, including `resourcekey`, `/u/1/`, `open?id=`, `uc?id=`, `1drv.ms` and `-my.sharepoint.com/:x:/g/personal/…`. It also covers `u!` base64url encoding and rejects look-alike hosts.
- `exportFormats.test.ts`: every row of §4.7.
- `selection.test.ts`: the layout default, path collisions and the storage-fit rule.
- `importJob.test.ts`: mocked `fetch`, the way the bucket and Hugging Face tests mock it. Cases:
  - `206` parts and resume after a simulated reload;
  - 401 mid-file leading to a retryable auth error, then resume;
  - an expired `downloadUrl` that is re-resolved;
  - a changed revision;
  - an export that is too large;
  - `canDownload: false`;
  - 429 with `Retry-After`;
  - a duplicate found by `sha256Checksum`.
- `updates.test.ts`: diff and pull (added, changed, removed, unchanged), with bytes reused.
- `redact.test.ts`: JWT, `tempauth`, `resourcekey`, `key`, `code`, `ya29.`.
- `accounts.test.ts`: remember vs session, several accounts, expiry, disconnect.
- **No-secret test:** run an import, then search the saved jobs, the dataset store and an exported bundle for the token, the resource key and the download URL. None may appear.
- Component tests modelled on [__tests__/components/datahub/cloudBucketSource.test.ts](../__tests__/components/datahub/cloudBucketSource.test.ts).

**In the browser.**

- A CDP smoke script, `scripts/datahub-drive-smoke.mjs`, follows the existing `datahub-*` scripts and the Hugging Face sign-in smoke. It needs a DLWAY test login plus the test accounts. Credentials come from the environment only.
- `egress-smoke.mjs` gains a Drive journey.

**Matrix to tick by hand before release:**

- Browsers: Chrome, Edge, Firefox and Safari.
- Accounts: personal Google, Google Workspace, personal Microsoft and work Microsoft.
- Situations: popup blocked, reload mid-download, offline, data saver on, industry mode on, two accounts, narrow window.

---

## 7. Setup only the owner can do

This is one-time setup that needs the owner's own accounts.

**Google**

1. In the Google Cloud console, choose a project (D6) and enable the **Google Drive API** and the **Google Picker API**.
2. Under Google Auth Platform → Branding, set:
   - app name DLWAY;
   - support email info@dlway.org;
   - logo;
   - home page https://dlway.org and privacy policy https://dlway.org/privacy;
   - authorised domain dlway.org.

   Set the audience to **External** and publish it **in production**. Under Data access, add only `…/auth/drive.file` (plus `openid email` if G5 fails). Complete brand verification if Google asks for it; it needs dlway.org verified in Search Console.
3. Create an OAuth client of type **Web application**, with authorised JavaScript origins `https://dlway.org`, `http://localhost:3000` and `http://localhost:3005`. It needs no redirect URI.
4. Create an API key restricted to HTTP referrers `https://dlway.org/*`, `http://localhost:3000/*`, `http://localhost:3005/*` **and `https://docs.google.com/*`** (the Picker rejects the key without it), and to the Picker API.
5. Note the project number (IAM & Admin → Settings).
6. Set the env vars in `.env.local` and on Vercel: `NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY` and `NEXT_PUBLIC_GOOGLE_DRIVE_APP_ID`.

**Microsoft**

1. An Entra tenant (directory) is needed: sign up for an Azure free account (phone and a non-prepaid card) or Azure for Students (school email, no card). The Microsoft 365 Developer Program sandbox is now limited to qualifying subscribers (such as Visual Studio Professional or Enterprise), so do not count on it for a work test account.
2. In App registrations → New, name it DLWAY and choose **Accounts in any organizational directory and personal Microsoft accounts**. Add the platform **Single-page application** with redirect URIs `https://dlway.org/oauth/callback/microsoft`, `http://localhost:3000/oauth/callback/microsoft` and `http://localhost:3005/oauth/callback/microsoft`.
3. Under API permissions, add the Microsoft Graph delegated permissions `User.Read`, `Files.Read` and `offline_access`, plus `Files.Read.All` per D5.
4. Under Branding, set the publisher domain to dlway.org. DLWAY serves the proof file `public/.well-known/microsoft-identity-association.json`. Add the home, terms and privacy addresses and the logo.
5. Publisher verification is optional (D4).
6. Set the env var `NEXT_PUBLIC_MS_CLIENT_ID`.

**Dropbox** (added 2026-12-02, §13)

1. Sign in at https://www.dropbox.com/developers/apps with any Dropbox account (the free Basic plan is enough; the API costs nothing) and choose **Create app**: **Scoped access**, **Full Dropbox**, name it DLWAY (the name must be unique across Dropbox and cannot be changed after production approval).
2. **Permissions** tab: tick `account_info.read`, `files.metadata.read` and `files.content.read`, then **Submit**. Nothing else (no write scope).
3. **Settings** tab: add the redirect URIs `https://dlway.org/oauth/callback/dropbox`, `http://localhost:3000/oauth/callback/dropbox` and `http://localhost:3005/oauth/callback/dropbox`; turn **Allow public clients (Implicit Grant & PKCE)** on. Leave the access-token expiration on **short-lived**. Copy the **App key**; never use or copy the App secret.
4. Set `NEXT_PUBLIC_DROPBOX_APP_KEY` in `.env.local` and on Vercel, and redeploy.
5. The app starts in **Development** status: it works at once for the owner's own account, and for others after **Enable additional users** (Settings tab), up to 500 people. When the 50th person links it Dropbox gives two weeks to apply for **production** status (Settings → Apply for production; it needs an app icon on the Branding tab and a short description of how the API is used, and costs nothing). Without approval the app stops linking new people.

**Test accounts (D8):** one Google account and one Microsoft personal account with sample files (a CSV, a big Parquet, a three-tab Sheet, a Doc, a COCO folder), and one work or school account (any Microsoft 365 account with OneDrive).

---

## 8. Later (not v1)

- **Save to Google Drive / OneDrive.** Pipelines and exports would write results back. On Google, `drive.file` already allows creating files. Microsoft would need `Files.ReadWrite`. This would reuse the privacy levels the bucket write uses (`lib/governance/connectionPrivacy`).
- **Query Parquet in place on OneDrive.** `downloadUrl` takes `Range` without a header, so DuckDB could read it as it reads Hugging Face links, with the URL re-derived each session. Google cannot do this, because its downloads need a Bearer header and DuckDB-WASM's HTTP reader cannot send one.
- **SharePoint team sites and document libraries** (`Sites.Read.All`, which needs admin consent).
- **Dropbox and Box** through the same `DriveProvider` interface. Both offer browser PKCE.
- **Google Sheets over 10 MB** through the Sheets API (a sensitive scope, which means app verification). See D10.

---

## 9. Decisions

| # | Question | Options | Recommendation |
|---|---|---|---|
| D1 | Google access level | (a) `drive.file` + Picker; (b) `drive.readonly` with our own Drive browser | **(a).** (b) is a restricted scope: verification plus a security assessment every year, paid by DLWAY, and it sees every file. |
| D2 | Google folders if G1 fails | (a) multi-select in the Picker and explain; (b) add `drive.readonly` later for a "whole folder" mode | **(a) for v1.** Revisit (b) only if people actually ask for Drive image folders. |
| D3 | OneDrive picking UI and library | (a) our own browser + MSAL; (b) Microsoft's File Picker v8; (c) our own browser + hand-written PKCE | **(a).** It matches the bucket browser, needs no third-party iframe, and works for both account types. MSAL covers Entra's edge cases. (c) saves bundle size; choose it only if M2 finds MSAL too heavy. |
| D4 | Microsoft account types and publisher verification | (a) personal + work, unverified, with a clear admin-approval message; (b) also do publisher verification (needs a Cloud Partner Program account, which expects an organisation); (c) personal accounts only | **(a).** You have no company and none is planned. Personal accounts work; some work tenants will need their admin. Revisit (b) if one is formed. |
| D5 | `Files.Read.All` (files shared with the person) | (a) ask for it only when the person opens a share link or a shortcut (incremental consent); (b) ask at sign-in; (c) never | **(a).** It keeps the first consent minimal, and shared links are the only route left since "Shared with me" was withdrawn. |
| D6 | Which Google Cloud project | (a) the Firebase sign-in project; (b) a new project | **(a)** if its consent screen is already published as DLWAY: one brand and one verification. Choose (b) if you want Drive quota and keys kept apart. |
| D7 | Clear cloud-drive sign-ins when someone signs out of DLWAY | (a) yes; (b) no, like Hugging Face and buckets today | **(a)**, and consider doing the same for Hugging Face tokens and bucket keys as a separate change. A shared computer should not hand one person's Drive to the next. |
| D8 | Real test accounts | You provide them (§7) | Needed before P0 can finish. |
| D9 | Saving results back to a drive | Later (§8) or never | Decide after P4. |
| D10 | Google Sheets over 10 MB | (a) tell the person to download manually; (b) Sheets API (sensitive scope, app verification) | **(a).** |
| D11 | Several files picked at once | (a) default "one dataset per file" for tables and "together" for media, with a toggle; (b) always one dataset, as buckets do | **(a).** It matches what happens when several files are dropped from the computer. |

---

## 10. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| G1 fails (no folder access under `drive.file`) | Google image folders are awkward | D2(a): explain, multi-select, zip route. The OneDrive side is unaffected. |
| Microsoft tenants block unverified apps | Some work users cannot sign in | A clear admin-approval message (§4.11). Personal accounts are unaffected. D4(b) later. |
| Google's one-hour tokens | Long imports and scheduled runs stop for a click | Resumable downloads plus Sign in again. The limit is stated on the step. |
| Provider API changes (as "Shared with me" just was) | A path stops working | Every call sits behind `driveApi.ts` / `graph.ts` with mapped errors. The smoke script runs before each release. |
| Third-party scripts (GIS, Picker) loaded from Google | Cannot be self-hosted, and they conflict with the own-copies goal | They load only when the Google tile is opened. The network inventory and privacy page say so. |
| MSAL bundle size | Heavier Studio | Lazy `import()` inside `lib/cloudDrive/microsoft/` only. Add it to the bundle-discipline list (`scripts/check-bundle-discipline.mjs`). |
| Tokens leaking into errors or analytics | Account exposure | Redaction everywhere, plus the no-secret test (§6). |
| Download hosts not in the inventory | Build check or egress test fails | M1 records the real hosts before P2 lands. |

---

## 11. Sources (checked 2026-11-30)

- Google — choosing Drive API scopes (`drive.file` non-sensitive, `drive.readonly` restricted): https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Google — restricted scopes and the security assessment: https://support.google.com/cloud/answer/13464325
- Google — using the token model (no automatic refresh, a click for a new token): https://developers.google.com/identity/oauth2/web/guides/use-token-model
- Google — `files.export` (10 MB limit): https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export
- Google — resource keys: https://developers.google.com/drive/api/v3/resource-keys
- Google — Picker web component and its sample CSP: https://developers.google.com/workspace/drive/picker/guides/web-component , https://app.unpkg.com/@googleworkspace/drive-picker-element@0.7.3/files/README.md
- Community reports on folders under `drive.file` (unofficial, conflicting): https://discuss.google.dev/t/google-drive-sheets-api-with-drive-file-scope-on-shared-folder-files/402266 , https://groups.google.com/g/google-apps-script-community/c/_W-NKbttfbo
- Microsoft — refresh tokens (24 hours for SPAs): https://learn.microsoft.com/en-ca/entra/identity-platform/refresh-tokens , https://learn.microsoft.com/en-us/entra/msal/javascript/browser/token-lifetimes
- Microsoft — publisher verification: https://learn.microsoft.com/en-ca/entra/identity-platform/publisher-verification-overview
- Microsoft — working with CORS (`downloadUrl`): https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/working-with-cors , https://learn.microsoft.com/en-us/graph/api/driveitem-get-content
- Microsoft — hashes: https://learn.microsoft.com/en-us/graph/api/resources/hashes , https://devblogs.microsoft.com/microsoft365dev/deprecation-of-sha1hash-on-onedrive-personal/
- Microsoft — delta: https://learn.microsoft.com/en-us/graph/api/driveitem-delta
- Microsoft — `sharedWithMe` deprecated, no data after November 2026: https://learn.microsoft.com/en-us/graph/api/drive-sharedwithme
- Microsoft — File Picker v8: https://learn.microsoft.com/onedrive/developer/controls/file-pickers

## 12. Implementation status (2026-11-30)

### Built

- **P1 Google Drive:** `lib/cloudDrive/` (types, config, accounts, links, selection, range fixes, download, import job, parse-step download) and `google/` (sign-in, Picker, Drive API, exports, provider). Wizard tile, step, selection panel, account bar. Job branches `driveImport` / `drivePull`, origin `cloud_drive`, `DatasetVersion.driveRef`, bundle stripping, redaction, CSP frames, network inventory, privacy page, env example.
- **P2 OneDrive:** `microsoft/` (MSAL, Graph, provider), the callback page and the publisher-domain route, the browser with search and share links, whole folders.
- **P3:** From URL hands drive links over; command palette and first-run buttons; **cloud drives** section on Connections; "Sign in again" on failed rows, the job list and the provenance chip; signing out of DLWAY forgets drive sign-ins (D7).
- **P4:** provenance chip, check, pull (shared `lib/dataHub/remoteSync.ts` with buckets), `data.refreshDrive` with its form.
- **Tests:** `__tests__/cloudDrive/`, `__tests__/lib/pipelines/refreshDrive.test.ts` and `__tests__/components/datahub/driveSources.test.ts` (64 tests), against fake Google and Graph servers (`__tests__/helpers/fakeDrive.ts`) through the real resumable download manager, dataset store and pipeline runner; the two wizard steps are rendered in jsdom, with only the sign-in windows and Google's Picker stood in for.

### Different from the plan above

| Plan | Built | Why |
|---|---|---|
| Microsoft falls back to a full-page redirect when the popup is blocked | Popup only, with "allow pop-ups" | A redirect needs the Studio to finish the sign-in on its next load and loses what is on screen |
| Duplicates offer **Link it / Keep copy** | The selection panel says "already in your library as …" before downloading | The store is content-addressed, so importing again costs no space |
| Google bytes pinned to a revision (§4.6 step 5) | Revision compared before and after | G2 untested; the comparison is safe either way |
| Public link read without signing in (G4) | Not built; a link opens the Picker on that file | G4 untested |
| Google folders if G1 passes | Not built; the screen says to pick the files | G1 untested |
| Google-native change marker: `version` | `modifiedTime` | `version` also counts changes that don't touch the content |
| `lib/net/redact.ts` | Patterns added to `lib/objectStore/redact.ts` | No move needed |
| MSAL "remember on this device" | Lasts while the browser is open (up to 24 h) | MSAL encrypts its localStorage cache with a session-cookie key; the screen says so |
| Pipeline step's **Choose file…** | Also lists files already imported; Picker (Google) or inline browser (OneDrive) | A reliable route even if Google's Picker misbehaves inside the side panel |

### Not done or not verified

- **Real accounts:** every P0 test (G1–G7, M1–M5) is still open. Until then, treat as unproven: the Picker (including inside the pipeline side panel), the Google token window, MSAL's popup and callback, whether Google and OneDrive expose `Content-Range` (worked around), and the download hosts in the inventory.
- **Browser:** the Studio screens have not been looked at in a browser (they need a DLWAY login).
- `scripts/datahub-drive-smoke.mjs` and the egress-smoke Drive journey are not written (they need the accounts; `egress-smoke.mjs` was also being edited by another session).
- Saving to a drive, query in place, SharePoint team sites (§8): not built, as planned.


## 13. Dropbox (added 2026-12-02)

Dropbox is the third drive. It follows the same rules as §2: the browser talks to Dropbox directly, no DLWAY server route carries a file or a token, and nothing from a Dropbox is kept on DLWAY's side.

### How it works

- **Sign-in:** OAuth authorization code with PKCE, no secret (`dropbox/auth.ts`). A window opens on Dropbox's consent page with `token_access_type=offline` and the three scopes; Dropbox sends it back to `/oauth/callback/dropbox`, which reads the one-time code, takes it out of its own address and hands it to the asking window on a `BroadcastChannel` named after the random `state` (`dropbox/callbackProtocol.ts`; the page is excluded from the COOP header in `vercel.json`, as the Microsoft one is). The asking window swaps the code for tokens with the verifier that never left it.
- **Tokens:** an access token (hours) and a refresh token, kept in IndexedDB when the person says "remember", in memory otherwise, and sent only to Dropbox. A renewal needs no window; several downloads asking at once share one renewal. DLWAY itself forgets a remembered refresh token after **30 days without use** (each renewal pushes it on), so a stolen disk image does not hold a permanent key. Disconnecting calls `/2/auth/token/revoke`, which ends this sign-in (its refresh token and every access token made from it) at Dropbox, not just here; a sign-in made on another device is its own and is not touched. Google can do this too; Microsoft cannot.
- **Reading:** `POST content.dropboxapi.com/2/files/download` with `Authorization`, `Dropbox-API-Arg: {"path":"id:…"}` and `Range`. The file is named by its **id**, so a rename or a move does not break a dataset. There is no temporary address (unlike OneDrive) and no export step (unlike Google). Probed live on 2026-12-02 with CORS preflights from `https://dlway.org`: `api.dropboxapi.com` and `content.dropboxapi.com` allow `Authorization`, `Range` and `Dropbox-API-Arg` and expose `Content-Range`, `Accept-Ranges`, `ETag` and `Dropbox-API-Result`; the token address allows any origin. (The code still synthesises `Content-Range` if a response lacks it.)
- **Listing:** `list_folder` (500 a page, `continue` by cursor); a folder ticked whole is read with `recursive: true`, paths made relative to it from the segments (`path_lower` for the count, `path_display` for the names), at most 10,000 files. Search is `search_v2` with `filename_only`. Identical calls made at the same moment share one answer, because Dropbox itself answers the second of two identical folder listings with 429.
- **Revision:** Dropbox's `rev`. A file with `is_downloadable: false` (a Paper doc) is shown but cannot be picked.
- **Not built:** shared links (the Add-to-my-Dropbox route is the way, and the screen says so), Dropbox Business team spaces and shared team folders outside the person's own root (no `Dropbox-API-Path-Root`), Paper docs, saving to Dropbox.

### Cost and rate limits

- The Dropbox API, an app registration and production approval cost nothing. No call is billed to the app: every call is made by the person's browser with their own sign-in. DLWAY's own hosting is untouched, because the files do not pass through it.
- What Dropbox does limit is calls per person who linked the app (429 with `Retry-After`; the numbers are not published). `lib/cloudDrive/requestPacer.ts` makes every Dropbox call of an account, from every screen, job and pipeline step, wait its turn: at most 4 waiting for an answer and 100 ms between starts (about 10 a second). A 429 is waited out for the time Dropbox names (JSON calls up to five tries; a download part by the download manager, which honours `Retry-After`).
- The same cap on folder size (10,000 files) and on files read at once (`SMALL_FILE_CONCURRENCY`, 6) applies to all three drives.

### Tests

`__tests__/cloudDrive/dropbox.test.ts`, `dropboxAuth.test.ts`, `dropboxImport.test.ts`, `requestPacer.test.ts` and the Dropbox part of `__tests__/components/datahub/driveSources.test.ts`, against `__tests__/helpers/fakeDropbox.ts`: listing and search, error meanings, 429 waiting, the PKCE sign-in with a stood-in window and channel (the verifier behind the challenge, no secret, wrong state ignored, cancelled, blocked, wrong account, missing scope), renewal (single flight, 30-day forgetting, revoked refresh token, offline), revoking, the full import through the real download manager (nested folder, resume after a run-out sign-in, 429 mid-download, a file changed while read), check and pull, and the wizard step rendered in jsdom.

### Not verified

- Never run against a real Dropbox account or app: the consent screen, `force_reauthentication` (ignored by Dropbox if unknown), the exact token-response `scope` string, a second account, a Dropbox Business account, and large (GB) files.
- The callback page was checked in headless Chromium against the production build (the hand-over, the address cleared, a refusal, no state, someone else's state); the real redirect from dropbox.com was not.

### Sources (checked 2026-12-02)

- OAuth guide (PKCE, offline access, `refresh_token` call with `client_id` only): https://docs.dropboxapi.com/dropbox-api/docs/oauth , https://dropbox.tech/developers/using-oauth-2-0-with-offline-access
- Endpoints: `files/download`, `get_metadata`, `list_folder`, `search_v2`, `auth/token/revoke`, `users/get_current_account` under https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/
- Rate limits and production approval: https://docs.dropboxapi.com/dropbox-api/docs/performance , https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide
