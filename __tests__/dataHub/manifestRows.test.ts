import { describe, it, expect } from "vitest";
import { buildManifestTable } from "../../lib/dataHub/parse/manifestRows";

describe("buildManifestTable", () => {
  it("builds the base manifest columns plus any extras", () => {
    const { headers, rows } = buildManifestTable(
      [
        {
          sample_id: "s1",
          media_ref: "media-1",
          file_name: "a.png",
          folder: "train/cats",
          size_bytes: 1024,
          width: 100,
          height: 80,
          label: "cats",
        },
      ],
      ["width", "height", "label"],
    );
    expect(headers).toEqual(["sample_id", "media_ref", "file_name", "folder", "size_bytes", "width", "height", "label"]);
    const get = (name: string) => rows[0][headers.indexOf(name)];
    expect(get("sample_id")).toBe("s1");
    expect(get("media_ref")).toBe("media-1");
    expect(get("label")).toBe("cats");
  });
});
