import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLISHED_SCHEMAS, SCHEMA_BASE_URL, portableJsonSchemas } from "@/lib/portable/schema";

const DIR = join(process.cwd(), "public/schemas/portable/v1");

describe("public/schemas/portable/v1", () => {
  const generated = portableJsonSchemas();

  it("holds exactly the published schemas, each equal to what the zod schemas generate (run: node scripts/build-portable-schema.mjs)", () => {
    expect(readdirSync(DIR).sort()).toEqual(Object.keys(PUBLISHED_SCHEMAS).sort());
    for (const [file, json] of Object.entries(generated)) {
      expect(readFileSync(join(DIR, file), "utf8"), file).toBe(JSON.stringify(json, null, 2) + "\n");
    }
  });

  it("gives each schema an id on the published address, a title, and the 2020-12 dialect", () => {
    for (const [file, json] of Object.entries(generated)) {
      expect(json.$id).toBe(SCHEMA_BASE_URL + file);
      expect(typeof json.title).toBe("string");
      expect(json.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    }
  });

  it("lets a newer writer add fields (objects are open), which is what makes older readers keep working", () => {
    const project = generated["dlway.schema.json"] as { additionalProperties?: unknown };
    expect(project.additionalProperties).toEqual({});
  });
});
