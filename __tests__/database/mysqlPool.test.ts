// How the MySQL pool is opened. Two options matter to what arrives in the browser, and both were found wrong against a real MySQL 8.4: dates came
// back shifted by the server's UTC offset (a DATE a day early), and an integer past 2^53 was rounded.

import { describe, it, expect, vi } from "vitest";

describe("getMysqlPool", () => {
  it("asks the driver for dates as written and for big integers that aren't rounded", async () => {
    vi.resetModules();
    const createPool = vi.fn(() => ({ execute: vi.fn() }));
    vi.doMock("mysql2/promise", () => ({ createPool }));
    vi.doMock("@/lib/database/security", () => ({ assertConnectionHostAllowed: async () => {} }));
    const { getMysqlPool } = await import("../../lib/database/pool");
    await getMysqlPool({
      connection: { id: "m1", config: { host: "db.example.test", port: 3306, database: "shop", username: "u" }, secrets: { password: "p" } },
    } as never);
    expect(createPool).toHaveBeenCalledTimes(1);
    const options = (createPool.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(options).toMatchObject({ host: "db.example.test", port: 3306, database: "shop", user: "u", dateStrings: true, supportBigNumbers: true });
    vi.doUnmock("mysql2/promise");
    vi.doUnmock("@/lib/database/security");
  });
});
