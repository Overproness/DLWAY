import { describe, expect, it } from "vitest";
import { downloadIdOf, latestDownloads, type Release } from "../../lib/downloads/assets";
import { downloadCounts, installCount, DOWNLOAD_TALLY, SIGNED_IN_TALLY } from "../../lib/downloads/record";
import { summarizeDownloads } from "../../lib/analytics/reports/downloads";
import type { TallyDoc } from "../../lib/analytics/models";

const asset = (name: string) => ({ name, url: `https://example.invalid/${name}`, size: 1, downloads: 0, digest: null });
const release = (version: string, names: string[], extra: Partial<Release> = {}): Release => ({ version, date: "2026-12-11", prerelease: false, draft: false, url: "", assets: names.map(asset), ...extra });

describe("release files", () => {
  it("names the platform of every file the release workflow makes, and nothing else", () => {
    expect(downloadIdOf("DLWAY_0.2.0_x64-setup.exe")).toBe("windows");
    expect(downloadIdOf("DLWAY_0.2.0_aarch64.dmg")).toBe("mac-arm64");
    expect(downloadIdOf("DLWAY_0.2.0_x64.dmg")).toBe("mac-x64");
    expect(downloadIdOf("DLWAY_0.2.0_amd64.deb")).toBe("deb");
    expect(downloadIdOf("DLWAY-0.2.0-1.x86_64.rpm")).toBe("rpm");
    expect(downloadIdOf("DLWAY_0.2.0_amd64.AppImage")).toBe("appimage");
    expect(downloadIdOf("dlway-0.2.0-1-x86_64.pkg.tar.zst")).toBe("arch");
    for (const other of ["DLWAY_0.2.0_x64-setup.exe.sig", "latest.json", "DLWAY_0.2.0_amd64.AppImage.sig", "claurst-complete-source-0.2.0.tar.gz"]) expect(downloadIdOf(other)).toBeNull();
  });

  it("takes each platform's newest published file, skipping drafts", () => {
    const found = latestDownloads([
      release("0.3.0", ["DLWAY_0.3.0_x64-setup.exe"], { draft: true }),
      release("0.2.0", ["DLWAY_0.2.0_x64-setup.exe"]),
      release("0.1.0", ["DLWAY_0.1.0_x64-setup.exe", "DLWAY_0.1.0_amd64.deb"], { prerelease: true }),
    ]);
    expect(found.windows?.version).toBe("0.2.0");
    expect(found.deb).toMatchObject({ version: "0.1.0", prerelease: true });
    expect(found.rpm).toBeUndefined();
  });
});

const tally = (name: string, module: string, a: string, b: string, count: number, visitors?: string[]): TallyDoc => ({ day: "2026-12-11", name, module, a, b, count, visitors, expireAt: new Date() });

describe("download counts", () => {
  it("keeps the platform, version, country and signed-in state only", () => {
    expect(downloadCounts({ id: "deb", version: "0.2.0", country: "pk", signedIn: false })).toEqual([{ name: DOWNLOAD_TALLY, module: "PK", a: "deb", b: "0.2.0" }]);
    expect(downloadCounts({ id: "deb", version: "0.2.0", country: "<script>", signedIn: true }).map((c) => [c.name, c.module])).toEqual([[DOWNLOAD_TALLY, "unknown"], [SIGNED_IN_TALLY, "unknown"]]);
  });

  it("describes an install by system and package", () => {
    expect(installCount({ kind: "install", os: "linux", arch: "x86_64", package: "rpm", distro: "fedora", version: "0.2.0", install: "id" })).toEqual({ name: "app_install", module: "linux", a: "rpm fedora", b: "0.2.0 x86_64", who: "id" });
  });

  it("counts a computer once, however often it reported", () => {
    const report = summarizeDownloads([
      tally("app_download", "PK", "deb", "0.2.0", 3),
      tally("app_download", "US", "windows", "0.2.0", 1),
      tally("app_download_signed_in", "PK", "deb", "0.2.0", 2),
      tally("app_install", "linux", "rpm fedora", "0.2.0 x86_64", 2, ["a", "b"]),
      tally("app_install", "linux", "rpm fedora", "0.2.0 x86_64", 1, ["a"]),
    ]);
    expect(report).toMatchObject({ downloads: 4, signedIn: 2, installs: 2, updates: 0 });
    expect(report.byFile[0]).toEqual({ platform: "deb", version: "0.2.0", count: 3 });
    expect(report.byCountry.map((c) => c.country)).toEqual(["PK", "US"]);
    expect(report.byInstall[0]).toMatchObject({ os: "linux", pack: "rpm fedora", installs: 3 });
  });
});
