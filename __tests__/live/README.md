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
| `optunaSampler.live.test.ts`      | `DLWAY_LIVE_OPTUNA=1`, `python` with `optuna==3.6.1` and `alembic==1.13.3` on `PYTHONPATH` (the versions the app installs into Pyodide; `pip install --target some_dir ...`) | the Python the Optuna sampler runs: settings stay in range, conditional settings only where they apply, the search learns, a seed repeats, earlier trials are replayed. The real in-browser path is checked by hand in a browser |

`prepflowPandasParity.live.test.ts` runs the generated PrepFlow Python runtime (`PYTHON_RUNTIME` in `lib/ml/preprocessing/pythonCodeGenerator.ts`) in a real Python and compares each step with the browser's own result, column names and rows, for the tools the Transform audit covered (Clean names, Merge columns, Unpivot, Promote header, Remove empty rows and columns, Extract text, Date parts, Fill forward and backward, Keep rows by position). It needs `DLWAY_LIVE_PYTHON=1` and `python` with pandas and numpy on the PATH (the existing `pandasParity.live.test.ts`, for the Transform window's code view, uses the same switch).

`optunaKernel.live.test.ts` is the same search through `lib/ml/tune/remoteKernelSession.ts`, with a persistent local Python process standing in for a connected Jupyter kernel (`__tests__/helpers/pythonKernel.ts`). It needs `DLWAY_LIVE_OPTUNA=1` and `python` with Optuna on `PYTHONPATH`; run it against the pinned 3.6.1 and a current Optuna (5.0.0 passes), since a real kernel is likely to have the newer one. It proves the calls are sent one at a time, values survive the round trip, and Python's errors come back. It was also run by hand against a real local Jupyter server (`jupyter_server` + `ipykernel`, direct transport) from the app's Tune tab.

Run all that you have servers for:

```
DLWAY_LIVE_POSTGRES_URL=... DLWAY_LIVE_MYSQL_URL=... DLWAY_LIVE_QDRANT_URL=... DLWAY_LIVE_HTTP=1 DLWAY_LIVE_DUCKDB=wasm npx vitest run __tests__/live
```

## Getting a throwaway server

- **Postgres, MySQL, Qdrant** (Windows): download the zip of binaries from the vendor (EnterpriseDB's "binaries" zip, MySQL's ZIP archive, Qdrant's GitHub release), unpack, initialise (`initdb -A trust`, `mysqld --initialize-insecure`), and start each **bound to 127.0.0.1** — these have no passwords. Docker works too: `docker run -p 127.0.0.1:5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres`.
- **SQL Server**: the free Developer edition (not for production) or Express, installed with TCP/IP enabled and mixed-mode login; or `docker run -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD=... -p 127.0.0.1:1433:1433 mcr.microsoft.com/mssql/server:2022-latest`. LocalDB won't do — it has no TCP port.
- **Not covered here**: Snowflake (a trial account, no local version), BigQuery (the free sandbox, or the emulator), Pinecone (cloud), Chroma (needs Python), a private Hugging Face dataset (needs a token). Their adapters are tested against fakes only.

One trap when using DuckDB-WASM from Node: its Node runtime writes any file it is told to `COPY ... TO` to the real working directory, and silently keeps an older file of the same name. `__tests__/helpers/duckdbWasmNodeEngine.ts` keeps those writes in memory; don't bypass it.

`pythonShapKernel.live.test.ts` is the Python `shap` library on a connected kernel (`lib/ml/explain/pythonShap.ts`), with the same persistent local Python process standing in for the kernel. It needs `DLWAY_LIVE_SHAP=1` and `DLWAY_PYTHON` set to a `python` that has `shap`, `scikit-learn`, `pandas` and `numpy` (a throwaway venv: `python -m venv env && env/Scripts/pip install shap scikit-learn pandas`). It proves the kernel's models and tables are found, that a random forest's, a logistic regression's and a linear regression's values add up to what the model itself gives each row (checked against `predict_proba` / `predict` asked of the same kernel), that a seed repeats, and that a missing column or a non-table comes back as a clear error.
