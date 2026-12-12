// The desktop app's published releases, read from GitHub by our server and remembered for ten minutes.

import { logger } from "@/lib/logger";
import type { Release } from "./assets";

export const RELEASES_PAGE = "https://github.com/Overproness/DLWAY-IDE/releases";
const API = "https://api.github.com/repos/Overproness/DLWAY-IDE/releases?per_page=15";

interface GithubRelease {
  tag_name: string;
  published_at: string | null;
  created_at: string;
  prerelease: boolean;
  draft: boolean;
  html_url: string;
  assets: { name: string; browser_download_url: string; size: number; download_count: number; digest?: string | null }[];
}

/** Newest first. Empty when GitHub cannot be reached: the page then points at the releases page. */
export async function readReleases(): Promise<Release[]> {
  try {
    const token = process.env.GITHUB_RELEASES_TOKEN;
    const response = await fetch(API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "DLWAY", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      next: { revalidate: 600 },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const releases = (await response.json()) as GithubRelease[];
    return releases.map((release) => ({
      version: release.tag_name.replace(/^v/, ""),
      date: release.published_at ?? release.created_at,
      prerelease: release.prerelease,
      draft: release.draft,
      url: release.html_url,
      assets: release.assets.map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size, downloads: a.download_count, digest: a.digest ?? null })),
    }));
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "downloads: the releases could not be read");
    return [];
  }
}
