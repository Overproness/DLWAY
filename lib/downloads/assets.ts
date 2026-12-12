// Which release file is which download. The names are the ones the desktop app's release workflow produces
// (DLWAY-IDE/.github/workflows/release.yml). Pure, so it can be tested.

export const DOWNLOAD_IDS = ["windows", "mac-arm64", "mac-x64", "deb", "rpm", "appimage", "arch"] as const;
export type DownloadId = (typeof DOWNLOAD_IDS)[number];

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  downloads: number;
  /** "sha256:…" when GitHub has it. */
  digest: string | null;
}

export interface Release {
  version: string;
  date: string;
  prerelease: boolean;
  draft: boolean;
  url: string;
  assets: ReleaseAsset[];
}

export interface Download extends ReleaseAsset {
  id: DownloadId;
  version: string;
  date: string;
  prerelease: boolean;
}

export function downloadIdOf(name: string): DownloadId | null {
  if (/-setup\.exe$/i.test(name)) return "windows";
  if (/\.dmg$/i.test(name)) return /aarch64|arm64/i.test(name) ? "mac-arm64" : "mac-x64";
  if (/\.pkg\.tar\.zst$/i.test(name)) return "arch";
  if (/\.deb$/i.test(name)) return "deb";
  if (/\.rpm$/i.test(name)) return "rpm";
  if (/\.AppImage$/i.test(name)) return "appimage";
  return null;
}

/** For each platform, the file of the newest published release that has one. `releases` is newest first. */
export function latestDownloads(releases: Release[]): Partial<Record<DownloadId, Download>> {
  const found: Partial<Record<DownloadId, Download>> = {};
  for (const release of releases) {
    if (release.draft) continue;
    for (const asset of release.assets) {
      const id = downloadIdOf(asset.name);
      if (id && !found[id]) found[id] = { ...asset, id, version: release.version, date: release.date, prerelease: release.prerelease };
    }
  }
  return found;
}
