// Opt-in: URL Parameter Parsing folds into SQL (lib/dataHub/transform/foldSpecial.ts) and gives the table and the note of the step in memory (which reads each cell with `new URL`) on a REAL DuckDB, for
// URLs written plainly, and stays in memory when the column holds a cell the WHATWG parser might read another way. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { both, equalFold, foldTable, sameFrame, staysInMemory } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const columns = [{ name: "id", sql: "INTEGER", type: "int64" as const }, { name: "link", sql: "VARCHAR", type: "string" as const }];
const urls = (values: CellValue[]) => values.map((v, i) => [i + 1, v] as CellValue[]);
const ALL = ["hostname", "pathname", "protocol", "port", "search", "hash", "origin", "param:id", "param:ref", "param:a", "param:b", "param:k-1"];

const PLAIN = [
  "http://example.com", "https://example.com/", "https://Example.COM/Path/To/File.html", "HTTP://EXAMPLE.org:8080/a?x=1&y=2#top", "https://example.com:443/", "http://example.com:80/x", "http://example.com:0080/x",
  "https://example.com:80/", "http://example.com:443/", "http://example.com:65535/", "http://example.com:0/", "https://a.b.c.d.example.co.uk/p?id=42&ref=home#frag", "http://localhost", "http://localhost:3000/api/v1/items?id=7",
  "https://example.com?id=5", "https://example.com#only", "https://example.com/?", "https://example.com/#", "https://example.com/?#", "https://example.com/a//b///c", "https://example.com//", "http://example.com/a.b/c.d.e",
  "https://example.com/?id=", "https://example.com/?id", "https://example.com/?=x&id=1", "https://example.com/?id=1&id=2", "https://example.com/?&&id=3&&", "https://example.com/?ref=a=b=c", "https://example.com/?a=1&b=&a=2",
  "https://example.com/?k-1=dash&K-1=upper", "https://example.com/?ID=upper&id=lower", "https://my-host.example.com/x", "https://a1.b2.c3/x", "https://x-y--z.example.com", "http://abc.def/p/q;r=s", "http://example.com/a,b+c:d@e=f",
  "https://example.com/p?x=a/b?c:d@e", "https://example.com/p#a/b?c=d", "https://example.com/p?x=(y)*!$,;-", "http://1a.2b.com/", "http://a.b-c.d", "http://a/", "http://a.b", "https://EXAMPLE.com:8443/Mixed/Case?Q=V#F",
  null,
];
const REFUSED = [
  "", " ", "example.com", "//example.com/x", "ftp://example.com/x", "mailto:a@b.com", "http://", "http:///x", "http://user:pw@example.com/", "http://example.com:99999/", "http://example.com:65536/", "http://example.com:/x",
  "http://127.0.0.1/", "http://127.1/", "http://1.2.3/", "http://0x7f.0.0.1/", "http://example.com./", "http://example..com/", "http://-a.com/", "http://xn--bcher-kva.example/", "http://bücher.example/",
  "http://example.com/a/../b", "http://example.com/./a", "http://example.com/a/.", "http://example.com/a/..", "http://example.com/%2e%2e/a", "http://example.com/a b", "http://example.com/a%20b", "http://example.com/a\\b",
  "http://example.com/?q=a+b", "http://example.com/?q=%41", "http://example.com/?q=a b", "http://example.com/?q='x'", "http://example.com/#a b", " http://example.com/", "http://example.com/ ", "http://exa_mple.com/",
  "http://example.com/é", "http://example.com/?é=1", "HTTPS://[::1]/", "http://example.com:8o/", "https:example.com", "http:\\\\example.com", "http://example.com/a|b", "http://example.com/a\"b", "http://example.com/a<b>",
];

describe.skipIf(!DUCKDB_ENABLED)("url parsing folds into SQL", { timeout: 300_000 }, () => {
  it("gives the step's table for plain URLs: every component, every kind of query, empty cells", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, urls(PLAIN));
    for (const extract of [["hostname"], ["pathname", "protocol"], ["port", "search", "hash", "origin"], ALL, [], ["hostname", "param:id", "param:id2"]]) {
      await equalFold(engine, t, "url-parse", { column: "link", extract }, JSON.stringify(extract), { notes: true });
    }
    await equalFold(engine, t, "url-parse", { column: "link" }, "no components named (the step takes the hostname)", { notes: true });
  });

  it("gives the step's table for each plain URL alone, and every cell the fold refuses is one the step reads in a way of its own", async () => {
    const engine = await realEngine();
    let folded = 0;
    for (const cell of [...PLAIN.filter((c) => c !== null), ...REFUSED]) {
      const t = await foldTable(engine, columns, urls([cell, "https://example.com/"]));
      const r = await both(engine, t, "url-parse", { column: "link", extract: ALL });
      if (r.folded === null) {
        expect(REFUSED.includes(cell as string), `refused a plain URL: ${JSON.stringify(cell)}`).toBe(true);
        continue;
      }
      folded++;
      sameFrame(JSON.stringify(cell), r.sql!, r.js);
      expect(r.folded.notes, JSON.stringify(cell)).toEqual(r.jsNotes);
    }
    expect(folded).toBe(PLAIN.length - 1);
  });

  it("agrees with the parser on thousands of URLs made at random from pieces, and refuses the table when one is not plain", async () => {
    const engine = await realEngine();
    let seed = 20261211;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T,>(list: T[]): T => list[Math.floor(next() * list.length)];
    const labels = ["example", "a", "b1", "www", "my-site", "x--y", "Mixed", "UPPER", "a1b2", "0a", "co", "uk", "com", "org", "io", "z9"];
    const hosts = () => Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(labels)).join(".") + "." + pick(["com", "org", "io", "net", "dev"]);
    const segments = ["a", "b", "Item", "42", "x.y", "v1", "file.txt", "a-b", "a_b", "~u", "x,y", "k=v", "(p)", "q@r", "a:b", ""];
    const queryParts = ["id=1", "ref=home", "a=b", "b=", "c", "d=e=f", "id=2", "k-1=x", "Id=Z", "x=a/b", "y=1;2", "", "q=(1)*!"];
    const make = () => {
      const scheme = pick(["http", "https", "HTTP", "Https"]);
      const port = pick(["", "", "", ":80", ":443", ":8080", ":0080", ":65535", ":1", ":00443"]);
      const path = next() < 0.2 ? "" : "/" + Array.from({ length: Math.floor(next() * 4) }, () => pick(segments)).join("/");
      const query = next() < 0.5 ? "" : "?" + Array.from({ length: Math.floor(next() * 4) }, () => pick(queryParts)).join("&");
      const hash = next() < 0.3 ? "#" + pick(["", "top", "a/b", "x=y", "?q"]) : "";
      return `${scheme}://${hosts()}${port}${path}${query}${hash}`;
    };
    // characters no plain URL has, wherever they land: the whole table must stay in memory, and what the step makes of it is for the step
    const odd = [" ", "%41", "\u00e9", "|", "\"", "<", "{", "\\", "\t"];
    let tables = 0;
    let refusedTables = 0;
    for (let round = 0; round < 12; round++) {
      const cells = Array.from({ length: 250 }, make);
      const t = await foldTable(engine, columns, urls(cells));
      const r = await equalFold(engine, t, "url-parse", { column: "link", extract: ALL }, `random table ${round}`, { notes: true });
      expect(r.js.rowCount).toBe(250);
      tables++;
      const bad = cells.slice();
      bad[Math.floor(next() * bad.length)] += pick(odd);
      await staysInMemory(engine, await foldTable(engine, columns, urls(bad)), "url-parse", { column: "link", extract: ALL }, `random table ${round} with a cell that is not plain`);
      refusedTables++;
    }
    expect([tables, refusedTables]).toEqual([12, 12]);
  });

  it("stays in memory for a name, a column or a component it would not mean the same for", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, urls(["https://example.com/?id=1"]));
    await staysInMemory(engine, t, "url-parse", { column: "missing", extract: ["hostname"] }, "a column that is not there");
    await staysInMemory(engine, t, "url-parse", { column: "id", extract: ["hostname"] }, "a column of numbers");
    await staysInMemory(engine, t, "url-parse", { column: "link", extract: ["hostname", "hostname"] }, "a component twice");
    await staysInMemory(engine, t, "url-parse", { column: "link", extract: ["nothing"] }, "a component the step does not know");
    await staysInMemory(engine, t, "url-parse", { column: "link", extract: ["param:"] }, "a parameter with no name");
    await staysInMemory(engine, t, "url-parse", { column: "link", extract: ["param:a b"] }, "a parameter named with a space");
    await staysInMemory(engine, t, "url-parse", { column: "link", extract: ["param:a%20b"] }, "a parameter named with a percent");
    await staysInMemory(engine, t, "url-parse", { column: "link", extract: "hostname" }, "components not a list");
    const clash = await foldTable(engine, [...columns, { name: "link_hostname", sql: "VARCHAR", type: "string" as const }], [[1, "https://example.com/", "x"]]);
    await staysInMemory(engine, clash, "url-parse", { column: "link", extract: ["hostname"] }, "a column the new one would clash with");
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "VARCHAR", type: "string" as const }], [["https://example.com/"]]);
    await staysInMemory(engine, reserved, "url-parse", { column: "_rn", extract: ["hostname"] }, "a column called _rn");
  });
});
