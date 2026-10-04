# Live tests

These check DLWAY against **real** servers and a real public API. Each is **skipped** unless its environment variable is set, so `npx vitest run` never touches a network or a database by accident. Everything the fake-engine unit tests can't tell you — that a statement is valid for an engine, that a value survives the round trip, that an adapter's guess about a driver was right — is here.

**Point them at throwaway servers.** The database tests DROP and re-create their own schema/database (`dlway_live`, `dlway_write`, `dlway_route`), and the Qdrant test drops collections named `dlway_live_*`.

| Test file                         | Needs                                                                                                              | What it proves                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `keyOrderPostgres.live.test.ts`   | `DLWAY_LIVE_POSTGRES_URL=postgres://postgres@127.0.0.1:54321/postgres`                                             | key-ordered and incremental reads, writes between pages                                                        |
| `keyOrderMysql.live.test.ts`      | `DLWAY_LIVE_MYSQL_URL=mysql://root@127.0.0.1:33061`                                                                | the same on MySQL, plus dates and big integers                                                                 |
| `keyOrderMongo.live.test.ts`      | `DLWAY_LIVE_MONGO_URL=mongodb://127.0.0.1:27017` (use a throwaway mongod — never the one the app itself runs on)   | `_id` paging                                                                                                   |
| `keyOrderMssql.live.test.ts`      | `DLWAY_LIVE_MSSQL_URL=mssql://sa:Password@127.0.0.1:1433` (**never run yet**)                                      | the same on SQL Server                                                                                         |
| `databaseWrite.live.test.ts`      | any of the three database URLs above                                                                               | pipeline **writes**: values, upserts, composite and unique keys, replace, atomicity, dry run, replay, refusals |
| `databaseWriteRoute.live.test.ts` | `DLWAY_LIVE_POSTGRES_URL`                                                                                          | the write routes: validation, policy, status codes (auth, connection lookup and log stood in)                  |
| `vectorQdrant.live.test.ts`       | `DLWAY_LIVE_QDRANT_URL=http://127.0.0.1:6333` and, if the server has one, `DLWAY_LIVE_QDRANT_KEY`                  | the vector adapter on Qdrant: listing, paging, API key, payload flattening, the page-depth limit               |
| `httpPublic.live.test.ts`         | `DLWAY_LIVE_HTTP=1` (calls jsonplaceholder.typicode.com)                                                           | the REST adapter against a real API: paging, errors                                                            |
| `duckdb*.live.test.ts`            | `DLWAY_LIVE_DUCKDB=wasm` (the browser's DuckDB, already in node_modules) or the path to `@duckdb/node-api`'s index | the large-table SQL twins equal the JavaScript steps on random inputs; Parquet publishing                      |
| `duckdbWasmLimits.live.test.ts`   | `DLWAY_LIVE_DUCKDB=wasm`, `DLWAY_LIVE_ROWS=5000000`, optionally `DLWAY_LIVE_LOG=some.log`                          | how far the SQL goes on DuckDB-WASM before it runs out of memory (one size per process)                        |

Run all that you have servers for:

```
DLWAY_LIVE_POSTGRES_URL=... DLWAY_LIVE_MYSQL_URL=... DLWAY_LIVE_QDRANT_URL=... DLWAY_LIVE_HTTP=1 DLWAY_LIVE_DUCKDB=wasm npx vitest run __tests__/live
```

## Getting a throwaway server

- **Postgres, MySQL, Qdrant** (Windows): download the zip of binaries from the vendor (EnterpriseDB's "binaries" zip, MySQL's ZIP archive, Qdrant's GitHub release), unpack, initialise (`initdb -A trust`, `mysqld --initialize-insecure`), and start each **bound to 127.0.0.1** — these have no passwords. Docker works too: `docker run -p 127.0.0.1:5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres`.
- **SQL Server**: the free Developer edition (not for production) or Express, installed with TCP/IP enabled and mixed-mode login; or `docker run -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD=... -p 127.0.0.1:1433:1433 mcr.microsoft.com/mssql/server:2022-latest`. LocalDB won't do — it has no TCP port.
- **Not covered here**: Snowflake (a trial account, no local version), BigQuery (the free sandbox, or the emulator), Pinecone (cloud), Chroma (needs Python), a private Hugging Face dataset (needs a token). Their adapters are tested against fakes only.

One trap when using DuckDB-WASM from Node: its Node runtime writes any file it is told to `COPY ... TO` to the real working directory, and silently keeps an older file of the same name. `__tests__/helpers/duckdbWasmNodeEngine.ts` keeps those writes in memory; don't bypass it.
