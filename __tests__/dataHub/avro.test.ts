import { describe, it, expect } from "vitest";
import avro from "avsc";
import { parseAvro } from "../../lib/dataHub/parse/avro";

function buildAvroBuffer(records: { id: number; name: string }[]): Promise<ArrayBuffer> {
  const type = avro.Type.forSchema({
    type: "record",
    name: "Person",
    fields: [
      { name: "id", type: "int" },
      { name: "name", type: "string" },
    ],
  });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const encoder = new avro.streams.BlockEncoder(type);
    encoder.on("data", (chunk: Buffer) => chunks.push(chunk));
    encoder.on("end", () => {
      const combined = Buffer.concat(chunks);
      resolve(combined.buffer.slice(combined.byteOffset, combined.byteOffset + combined.byteLength));
    });
    encoder.on("error", reject);
    for (const record of records) encoder.write(record);
    encoder.end();
  });
}

describe("parseAvro", () => {
  it("reads an Avro object container file into headers/rows", async () => {
    const buffer = await buildAvroBuffer([
      { id: 1, name: "Alice" },
      { id: 2, name: "Bob" },
    ]);
    const result = await parseAvro(buffer);
    expect(result.headers.sort()).toEqual(["id", "name"]);
    expect(result.rows).toHaveLength(2);
    const idCol = result.headers.indexOf("id");
    const nameCol = result.headers.indexOf("name");
    expect(result.rows.map((r) => [r[idCol], r[nameCol]])).toEqual([
      [1, "Alice"],
      [2, "Bob"],
    ]);
    expect(result.truncated).toBe(false);
  });

  it("caps records at the given row limit and marks the result truncated", async () => {
    const buffer = await buildAvroBuffer([
      { id: 1, name: "A" },
      { id: 2, name: "B" },
      { id: 3, name: "C" },
    ]);
    const result = await parseAvro(buffer, 2);
    expect(result.rows).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });
});
