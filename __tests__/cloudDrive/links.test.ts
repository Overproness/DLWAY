import { describe, expect, it } from "vitest";
import { encodeShareUrl, parseDriveLink } from "@/lib/cloudDrive/links";

const ID = "1AbC_dEf-GhIjKlMnOp";

describe("Google Drive and Docs links", () => {
  it.each([
    [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, "file"],
    [`https://drive.google.com/file/u/1/d/${ID}/view`, "file"],
    [`https://drive.google.com/open?id=${ID}`, "file"],
    [`https://drive.google.com/uc?id=${ID}&export=download`, "file"],
    [`https://drive.google.com/drive/folders/${ID}`, "folder"],
    [`https://drive.google.com/drive/u/0/folders/${ID}?usp=drive_link`, "folder"],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, "file"],
    [`https://docs.google.com/spreadsheets/u/2/d/${ID}/edit`, "file"],
    [`https://docs.google.com/document/d/${ID}/edit`, "file"],
    [`https://docs.google.com/presentation/d/${ID}/edit`, "file"],
    [`https://docs.google.com/drawings/d/${ID}/edit`, "file"],
  ])("reads %s", (link, kind) => {
    expect(parseDriveLink(link)).toMatchObject({ provider: "google", kind, id: ID });
  });

  it("keeps a link's resource key", () => {
    expect(parseDriveLink(`https://drive.google.com/file/d/${ID}/view?resourcekey=0-abc123`)).toMatchObject({ id: ID, resourceKey: "0-abc123" });
  });

  it("says why a form can't be read", () => {
    const form = parseDriveLink(`https://docs.google.com/forms/d/${ID}/edit`);
    expect(form).toMatchObject({ provider: "google", kind: "unsupported" });
  });

  it("is not taken in by look-alikes, published pages or other addresses", () => {
    for (const link of [
      `https://drive.google.com.evil.example/file/d/${ID}/view`,
      `https://evil.example/drive.google.com/file/d/${ID}`,
      "https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghij/pubhtml",
      "https://drive.google.com/file/d/short/view",
      "https://example.com/data.csv",
      "not a link",
      "ftp://drive.google.com/file/d/" + ID,
    ])
      expect(parseDriveLink(link)).toBeNull();
  });
});

describe("OneDrive links", () => {
  it.each([
    "https://1drv.ms/x/s!AbCdEf",
    "https://onedrive.live.com/?id=ABC%21123&cid=XYZ",
    "https://contoso-my.sharepoint.com/:x:/g/personal/someone_contoso_com/EabcDEF?e=1",
  ])("reads %s", (link) => {
    expect(parseDriveLink(link)).toMatchObject({ provider: "microsoft", kind: "share" });
  });

  it("says that team sites aren't supported", () => {
    expect(parseDriveLink("https://contoso.sharepoint.com/:x:/s/team/Eabc")).toMatchObject({ provider: "microsoft", kind: "unsupported" });
  });

  it("is not taken in by look-alikes", () => {
    expect(parseDriveLink("https://contoso-my.sharepoint.com.evil.example/x")).toBeNull();
    expect(parseDriveLink("https://evil-sharepoint.com/x")).toBeNull();
  });

  it("encodes a share address as Graph takes it: u! and URL-safe base64 with no padding", () => {
    const link = "https://1drv.ms/x/s!Ab+/é?e=x";
    const encoded = encodeShareUrl(link);
    expect(encoded.startsWith("u!")).toBe(true);
    expect(encoded.slice(2)).not.toMatch(/[+/=]/);
    const back = encoded.slice(2).replace(/-/g, "+").replace(/_/g, "/");
    expect(Buffer.from(back, "base64").toString("utf8")).toBe(link);
  });
});
