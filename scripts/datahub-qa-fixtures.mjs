// Convert the repository's actual Iris observations without inventing records.
// All generated files stay in the ignored QA directory.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as xlsx from 'xlsx';
import { tableFromArrays, tableToIPC } from 'apache-arrow';
import { zipSync, strToU8, unzipSync } from 'fflate';
import { createDuckDB, ConsoleLogger, LogLevel, NODE_RUNTIME } from '@duckdb/duckdb-wasm/blocking';

const require = createRequire(import.meta.url);
const root = '.research-validation/datahub-fixtures';
await fs.mkdir(root, { recursive: true });
const csv = await fs.readFile('public/samples/iris.csv', 'utf8');
const lines = csv.trim().split(/\r?\n/);
const headers = lines.shift().split(',');
const rows = lines.map(line => line.split(',').map((value, i) => i < 4 ? Number(value) : value));
const records = rows.map(row => Object.fromEntries(headers.map((header, i) => [header, row[i]])));
const write = (name, content) => fs.writeFile(path.join(root, name), content);
await write('iris-actual.json', JSON.stringify(records));
await write('iris-actual.jsonl', records.map(record => JSON.stringify(record)).join('\n') + '\n');
await write('iris-actual.tsv', [headers, ...rows].map(row => row.join('\t')).join('\n') + '\n');
await write('iris-actual-semicolon.csv', [headers, ...rows].map(row => row.join(';')).join('\n') + '\n');
await write('iris-headerless.csv', lines.join('\n') + '\n');
await write('iris-utf16.csv', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csv, 'utf16le')]));
const book = xlsx.utils.book_new();
xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([headers, ...rows]), 'Iris');
await write('iris-actual.xlsx', xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }));
const arrow = tableFromArrays(Object.fromEntries(headers.map((header, i) => [header, rows.map(row => row[i])])));
await write('iris-actual.arrow', tableToIPC(arrow));
const readme = 'Actual Iris observations copied unchanged from public/samples/iris.csv. 150 rows.';
await write('iris-actual.zip', zipSync({ 'iris/measurements.csv': strToU8(csv), 'iris/README.md': strToU8(readme) }));
await fs.mkdir(path.join(root, 'iris-folder/tables'), { recursive: true });
await write('iris-folder/tables/measurements.csv', csv);
await write('iris-folder/README.md', readme);

const db = await createDuckDB({
  mvp: {
    mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'),
    mainWorker: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs'),
  },
  eh: {
    mainModule: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'),
    mainWorker: require.resolve('@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs'),
  },
}, new ConsoleLogger(LogLevel.ERROR), NODE_RUNTIME);
await db.instantiate();
db.registerFileBuffer('iris.csv', new TextEncoder().encode(csv));
db.registerFileBuffer('iris.parquet', new Uint8Array(0));
const connection = db.connect();
try {
  connection.query("COPY (SELECT * FROM read_csv_auto('iris.csv')) TO 'iris.parquet' (FORMAT PARQUET, USE_TMP_FILE false)");
  await write('iris-actual.parquet', db.copyFileToBuffer('iris.parquet'));
} finally {
  connection.close();
  db.reset();
}
await write('expected.json', JSON.stringify({
  source: 'public/samples/iris.csv', rows: rows.length, columns: headers.length,
  duplicates: rows.length - new Set(rows.map(row => JSON.stringify(row))).size,
  setosa: records.filter(record => record.species === 'setosa').length,
  setosaAfterDedup: new Set(rows.filter(row => row[4] === 'setosa').map(row => JSON.stringify(row))).size,
  meanSepalLength: rows.reduce((sum, row) => sum + row[0], 0) / rows.length,
  range5to7Violations: rows.filter(row => row[0] < 5 || row[0] > 7).length,
}, null, 2));
console.log('Actual Iris fixtures written to ' + root);

// Optional actual images and YOLO labels from the dataset publisher's release.
if (process.argv.includes('--coco8')) {
  const response = await fetch('https://github.com/ultralytics/assets/releases/download/v0.0.0/coco8.zip');
  if (!response.ok) throw new Error('COCO8 download HTTP ' + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 5_000_000) throw new Error('Unexpected COCO8 archive size.');
  await write('coco8.zip', bytes);
  const absoluteRoot = path.resolve(root);
  let count = 0;
  for (const [name, content] of Object.entries(unzipSync(bytes))) {
    if (name.endsWith('/') || name.includes('__MACOSX') || name.endsWith('.DS_Store')) continue;
    const target = path.resolve(absoluteRoot, name);
    if (!target.startsWith(absoluteRoot + path.sep)) throw new Error('Invalid archive path.');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    count++;
  }
  console.log('Actual COCO8 images and labels extracted: ' + count + ' files.');
}

// Optional real recordings used by MDN's media documentation.
if (process.argv.includes('--media')) {
  for (const [filename, url] of [
    ['viper-actual.mp3', 'https://raw.githubusercontent.com/mdn/webaudio-examples/main/audio-analyser/viper.mp3'],
    ['flower-actual.mp4', 'https://developer.mozilla.org/shared-assets/videos/flower.mp4'],
  ]) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(filename + ': HTTP ' + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 10_000_000) throw new Error('Unexpected media sample size.');
    await write(filename, bytes);
    console.log(filename + ': ' + bytes.length + ' bytes.');
  }
}
