import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreDatabaseBinding } from "@/lib/dataHub/model/databaseBinding";

const ref = { connectionId: "qa", engine: "postgres", table: "public.iris", mode: "live" as const, tableRef: { engine: "postgres" as const, kind: "table" as const, schema: "public", name: "iris" }, rowCountEstimate: 150 };
afterEach(() => vi.unstubAllGlobals());
describe("saved database bindings", () => {
  it("renews a live table's token with the current login and exact table reference", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ token: "fresh-token", binding: { serverDatasetId: "server-id" } }));
    vi.stubGlobal("fetch", fetcher);
    const binding = await restoreDatabaseBinding(ref, "ds", async () => "login-token");
    expect(binding).toMatchObject({ queryBacked: true, databaseToken: "fresh-token", serverDatasetId: "server-id", tableRef: ref.tableRef });
    expect(JSON.parse(fetcher.mock.calls[0][1].body).tableRef).toEqual(ref.tableRef);
  });
  it("retains live semantics if reconnection fails instead of presenting preview rows as the whole table", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const binding = await restoreDatabaseBinding(ref, "ds", async () => "login-token");
    expect(binding.queryBacked).toBe(true);
    expect(binding.databaseToken).toBeUndefined();
    expect(await restoreDatabaseBinding({ ...ref, mode: "snapshot" }, "ds", async () => "login-token")).toEqual({});
  });
  it("does not guess a legacy table reference or turn its preview into a full copy", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const binding = await restoreDatabaseBinding({ connectionId: "qa", engine: "postgres", table: "public.iris" }, "ds", async () => "login-token");
    expect(binding.queryBacked).toBe(true);
    expect(binding.tableRef).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
