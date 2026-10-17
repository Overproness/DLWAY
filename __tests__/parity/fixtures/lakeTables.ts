// A Delta Lake table and Iceberg tables made on the fly, the way the engines that write them lay them out: Parquet data files (written by DuckDB), and a log of JSON commits with a Parquet checkpoint (Delta) or JSON metadata
// with Avro manifests (Iceberg). Nothing here is read by the code under test except through the files.
import avro from "avsc";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";

let counter = 0;

/** A Parquet file with the rows a query gives. */
export async function parquetOf(engine: EngineHandle, sql: string): Promise<Uint8Array> {
  const name = `fixture-${++counter}.parquet`;
  await engine.query(`COPY (${sql}) TO '${name}' (FORMAT PARQUET)`);
  try {
    return await engine.readFile(name);
  } finally {
    await engine.dropFile(name).catch(() => {});
  }
}

const json = (...lines: object[]): string => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
const version = (n: number): string => String(n).padStart(20, "0");
const SCHEMA = (extra: object[] = []): string =>
  JSON.stringify({
    type: "struct",
    fields: [
      { name: "order_id", type: "long", nullable: true, metadata: {} },
      { name: "product", type: "string", nullable: true, metadata: {} },
      { name: "amount", type: "double", nullable: true, metadata: {} },
      { name: "region", type: "string", nullable: true, metadata: {} },
      ...extra,
    ],
  });

export const DELTA_TIMES = [1_700_000_000_000, 1_700_000_100_000, 1_700_000_200_000, 1_700_000_300_000];

export interface DeltaFixture {
  files: Record<string, Uint8Array | string>;
  /** Rows of the table at each version, as "order_id:product:amount:region(:discount)" sorted. */
  rowsAt: string[][];
}

/** A table `sales` partitioned by region, with four versions: create (North 1, 2; South 3), append (North 4), update (North 1 and 2 rewritten, the old file removed), add a column (South 5 with a discount). A checkpoint at version 2. */
export async function deltaSales(engine: EngineHandle): Promise<DeltaFixture> {
  const part = (rows: string, discount = false) => parquetOf(engine, `SELECT * FROM (VALUES ${rows}) t(order_id, product, amount${discount ? ", discount" : ""})`);
  const north0 = await part("(1::BIGINT, 'Widget', 10.5), (2::BIGINT, 'Gadget', 20.0)");
  const south0 = await part("(3::BIGINT, 'Widget', 7.25)");
  const north1 = await part("(4::BIGINT, 'Gizmo', 99.0)");
  const north2 = await part("(1::BIGINT, 'Widget', 11.0), (2::BIGINT, 'Gadget', 20.0)");
  const south1 = await part("(5::BIGINT, 'Widget', 7.25, 0.1)", true);
  const add = (path: string, region: string, size: number, rows: number) => ({ add: { path, partitionValues: { region }, size, modificationTime: DELTA_TIMES[0], dataChange: true, stats: JSON.stringify({ numRecords: rows }) } });
  const log = "sales/_delta_log/";
  const files: Record<string, Uint8Array | string> = {
    "sales/region=North/part-0000.parquet": north0,
    "sales/region=South/part-0000.parquet": south0,
    "sales/region=North/part-0001.parquet": north1,
    "sales/region=North/part-0002.parquet": north2,
    "sales/region=South/part-0001.parquet": south1,
    [`${log}${version(0)}.json`]: json(
      { commitInfo: { timestamp: DELTA_TIMES[0], operation: "CREATE TABLE AS SELECT", operationParameters: { partitionBy: '["region"]' } } },
      { protocol: { minReaderVersion: 1, minWriterVersion: 2 } },
      { metaData: { id: "t-1", format: { provider: "parquet", options: {} }, schemaString: SCHEMA(), partitionColumns: ["region"], configuration: {}, createdTime: DELTA_TIMES[0] } },
      add("region=North/part-0000.parquet", "North", north0.length, 2),
      add("region=South/part-0000.parquet", "South", south0.length, 1),
    ),
    [`${log}${version(1)}.json`]: json({ commitInfo: { timestamp: DELTA_TIMES[1], operation: "WRITE", operationParameters: { mode: "Append" } } }, add("region=North/part-0001.parquet", "North", north1.length, 1)),
    [`${log}${version(2)}.json`]: json(
      { commitInfo: { timestamp: DELTA_TIMES[2], operation: "UPDATE" } },
      { remove: { path: "region=North/part-0000.parquet", deletionTimestamp: DELTA_TIMES[2], dataChange: true } },
      add("region=North/part-0002.parquet", "North", north2.length, 2),
    ),
    [`${log}${version(3)}.json`]: json(
      { commitInfo: { timestamp: DELTA_TIMES[3], operation: "ADD COLUMNS" } },
      { metaData: { id: "t-1", format: { provider: "parquet", options: {} }, schemaString: SCHEMA([{ name: "discount", type: "double", nullable: true, metadata: {} }]), partitionColumns: ["region"], configuration: {}, createdTime: DELTA_TIMES[0] } },
      add("region=South/part-0001.parquet", "South", south1.length, 1),
    ),
  };
  // the checkpoint at version 2: the table's definition and the files that are live then
  const PROTOCOL = "STRUCT(minReaderVersion INTEGER, minWriterVersion INTEGER)";
  const META = "STRUCT(id VARCHAR, schemaString VARCHAR, partitionColumns VARCHAR[], configuration MAP(VARCHAR, VARCHAR), createdTime BIGINT)";
  const ADD = "STRUCT(path VARCHAR, partitionValues MAP(VARCHAR, VARCHAR), size BIGINT, modificationTime BIGINT, dataChange BOOLEAN, stats VARCHAR)";
  const REMOVE = "STRUCT(path VARCHAR, deletionTimestamp BIGINT, dataChange BOOLEAN)";
  const row = (kind: "protocol" | "metaData" | "add", value: string) =>
    `SELECT ${kind === "protocol" ? value : `NULL::${PROTOCOL}`} AS protocol, ${kind === "metaData" ? value : `NULL::${META}`} AS metaData, ${kind === "add" ? value : `NULL::${ADD}`} AS "add", NULL::${REMOVE} AS remove`;
  const addValue = (path: string, region: string, size: number, rows: number) =>
    `{'path': '${path}', 'partitionValues': MAP {'region': '${region}'}, 'size': ${size}, 'modificationTime': ${DELTA_TIMES[0]}, 'dataChange': false, 'stats': '{"numRecords":${rows}}'}::${ADD}`;
  files[`${log}${version(2)}.checkpoint.parquet`] = await parquetOf(
    engine,
    [
      row("protocol", `{'minReaderVersion': 1, 'minWriterVersion': 2}::${PROTOCOL}`),
      row("metaData", `{'id': 't-1', 'schemaString': '${SCHEMA().replace(/'/g, "''")}', 'partitionColumns': ['region'], 'configuration': MAP {}, 'createdTime': ${DELTA_TIMES[0]}}::${META}`),
      row("add", addValue("region=North/part-0001.parquet", "North", north1.length, 1)),
      row("add", addValue("region=North/part-0002.parquet", "North", north2.length, 2)),
      row("add", addValue("region=South/part-0000.parquet", "South", south0.length, 1)),
    ].join(" UNION ALL "),
  );
  files[`${log}_last_checkpoint`] = JSON.stringify({ version: 2, size: 5 });
  const rowsAt = [
    ["1:Widget:10.5:North", "2:Gadget:20:North", "3:Widget:7.25:South"],
    ["1:Widget:10.5:North", "2:Gadget:20:North", "3:Widget:7.25:South", "4:Gizmo:99:North"],
    ["1:Widget:11:North", "2:Gadget:20:North", "3:Widget:7.25:South", "4:Gizmo:99:North"],
    ["1:Widget:11:North", "2:Gadget:20:North", "3:Widget:7.25:South", "4:Gizmo:99:North", "5:Widget:7.25:South"],
  ].map((r) => r.slice().sort());
  return { files, rowsAt };
}

// ---- Iceberg ----------------------------------------------------------------------------------------------------------------------------------------

const MANIFEST_ENTRY = {
  type: "record",
  name: "manifest_entry",
  fields: [
    { name: "status", type: "int" },
    { name: "snapshot_id", type: ["null", "long"], default: null },
    {
      name: "data_file",
      type: {
        type: "record",
        name: "r2",
        fields: [
          { name: "content", type: "int", default: 0 },
          { name: "file_path", type: "string" },
          { name: "file_format", type: "string" },
          { name: "partition", type: { type: "record", name: "r102", fields: [{ name: "region", type: ["null", "string"], default: null }] } },
          { name: "record_count", type: "long" },
          { name: "file_size_in_bytes", type: "long" },
        ],
      },
    },
  ],
};
const MANIFEST_LIST = {
  type: "record",
  name: "manifest_file",
  fields: [
    { name: "manifest_path", type: "string" },
    { name: "manifest_length", type: "long" },
    { name: "partition_spec_id", type: "int" },
    { name: "content", type: "int", default: 0 },
    { name: "added_snapshot_id", type: "long" },
  ],
};

export function avroFile(schema: object, records: object[]): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const encoder = new avro.streams.BlockEncoder(avro.Type.forSchema(schema as never));
    encoder.on("data", (c: Buffer) => chunks.push(c));
    encoder.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    encoder.on("error", reject);
    for (const r of records) encoder.write(r);
    encoder.end();
  });
}

export interface IcebergFixture {
  files: Record<string, Uint8Array | string>;
  snapshotIds: number[];
  /** Rows at each snapshot, "order_id:product:region", sorted. */
  rowsAt: string[][];
}

const entry = (status: number, snapshot: number, path: string, region: string, rows: number, size: number, content = 0) => ({ status, snapshot_id: snapshot, data_file: { content, file_path: path, file_format: "PARQUET", partition: { region }, record_count: rows, file_size_in_bytes: size } });

/** A table `orders` laid out as Iceberg: three snapshots (append two files; append a third; overwrite: the first file deleted and a fourth added). Metadata paths are absolute, as engines write them, and name a warehouse the folder was moved from. */
export async function icebergOrders(engine: EngineHandle, options: { deleteFiles?: boolean } = {}): Promise<IcebergFixture> {
  const a = await parquetOf(engine, "SELECT * FROM (VALUES (1::BIGINT, 'Widget', 'North'), (2::BIGINT, 'Gadget', 'North')) t(order_id, product, region)");
  const b = await parquetOf(engine, "SELECT * FROM (VALUES (3::BIGINT, 'Widget', 'South')) t(order_id, product, region)");
  const c = await parquetOf(engine, "SELECT * FROM (VALUES (4::BIGINT, 'Gizmo', 'North')) t(order_id, product, region)");
  const d = await parquetOf(engine, "SELECT * FROM (VALUES (5::BIGINT, 'Gizmo', 'South'), (6::BIGINT, 'Widget', 'South')) t(order_id, product, region)");
  const home = "s3://warehouse/db/orders";
  const ids = [3051729675574, 3055729675574, 3059729675574];
  const times = [1_700_000_000_000, 1_700_000_100_000, 1_700_000_200_000];
  const manifestOf = (n: number, entries: object[]) => avroFile(MANIFEST_ENTRY, entries).then((bytes) => ({ path: `metadata/m${n}.avro`, bytes }));
  const m1 = await manifestOf(1, [entry(1, ids[0], `${home}/data/a.parquet`, "North", 2, a.length), entry(1, ids[0], `${home}/data/b.parquet`, "South", 1, b.length)]);
  const m2 = await manifestOf(2, [entry(1, ids[1], `${home}/data/c.parquet`, "North", 1, c.length)]);
  const m3 = await manifestOf(3, [entry(2, ids[2], `${home}/data/a.parquet`, "North", 2, a.length), entry(0, ids[0], `${home}/data/b.parquet`, "South", 1, b.length), entry(0, ids[1], `${home}/data/c.parquet`, "North", 1, c.length), entry(1, ids[2], `${home}/data/d.parquet`, "South", 2, d.length)]);
  const listEntry = (m: { path: string; bytes: Uint8Array }, snapshot: number, content = 0) => ({ manifest_path: `${home}/${m.path}`, manifest_length: m.bytes.length, partition_spec_id: 0, content, added_snapshot_id: snapshot });
  const list1 = await avroFile(MANIFEST_LIST, [listEntry(m1, ids[0])]);
  const list2 = await avroFile(MANIFEST_LIST, [listEntry(m1, ids[0]), listEntry(m2, ids[1])]);
  const list3 = await avroFile(MANIFEST_LIST, [listEntry(m3, ids[2]), ...(options.deleteFiles ? [listEntry(m2, ids[2], 1)] : [])]);
  const snapshot = (n: number, operation: string, list: string) => ({ "snapshot-id": ids[n], "timestamp-ms": times[n], "manifest-list": `${home}/metadata/${list}`, summary: { operation }, "schema-id": 0 });
  const meta = (upTo: number) =>
    JSON.stringify({
      "format-version": 2,
      "table-uuid": "9c12d441-03fe-4693-9a96-a0705ddf69c0",
      location: home,
      "last-updated-ms": times[upTo],
      schemas: [{ "schema-id": 0, type: "struct", fields: [{ id: 1, name: "order_id", required: false, type: "long" }, { id: 2, name: "product", required: false, type: "string" }, { id: 3, name: "region", required: false, type: "string" }] }],
      "current-schema-id": 0,
      "current-snapshot-id": ids[upTo],
      snapshots: [snapshot(0, "append", "snap-1.avro"), snapshot(1, "append", "snap-2.avro"), snapshot(2, "overwrite", "snap-3.avro")].slice(0, upTo + 1),
    });
  const files: Record<string, Uint8Array | string> = {
    "orders/data/a.parquet": a,
    "orders/data/b.parquet": b,
    "orders/data/c.parquet": c,
    "orders/data/d.parquet": d,
    "orders/metadata/m1.avro": m1.bytes,
    "orders/metadata/m2.avro": m2.bytes,
    "orders/metadata/m3.avro": m3.bytes,
    "orders/metadata/snap-1.avro": list1,
    "orders/metadata/snap-2.avro": list2,
    "orders/metadata/snap-3.avro": list3,
    "orders/metadata/v1.metadata.json": meta(0),
    "orders/metadata/v2.metadata.json": meta(1),
    "orders/metadata/v3.metadata.json": meta(2),
    "orders/metadata/version-hint.text": "3",
  };
  const rowsAt = [["1:Widget:North", "2:Gadget:North", "3:Widget:South"], ["1:Widget:North", "2:Gadget:North", "3:Widget:South", "4:Gizmo:North"], ["3:Widget:South", "4:Gizmo:North", "5:Gizmo:South", "6:Widget:South"]].map((r) => r.slice().sort());
  return { files, snapshotIds: ids, rowsAt };
}
