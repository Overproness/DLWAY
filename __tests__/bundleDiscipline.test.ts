import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { findViolations, isAllowed, HEAVY_PACKAGES, ALLOWED_DIRS } from "../scripts/check-bundle-discipline.mjs";

describe("check-bundle-discipline", () => {
  it("passes on the real repo", () => {
    expect(findViolations()).toEqual([]);
  });

  it("guards apache-arrow and duckdb-wasm", () => {
    expect(HEAVY_PACKAGES).toContain("apache-arrow");
    expect(HEAVY_PACKAGES).toContain("@duckdb/duckdb-wasm");
  });

  it("allows lib/dataHub/engine as a static-import location", () => {
    expect(isAllowed("lib/dataHub/engine/duckdb.ts")).toBe(true);
    expect(isAllowed("lib\\dataHub\\engine\\duckdb.ts")).toBe(true);
    expect(ALLOWED_DIRS).toContain("lib/dataHub/engine");
  });

  describe("violation detection against a scratch fixture root", () => {
    let root: string;

    afterEach(() => {
      if (root) rmSync(root, { recursive: true, force: true });
    });

    function writeFixture(relPath: string, contents: string) {
      const full = join(root, relPath);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, contents, "utf-8");
    }

    it("catches `import x from \"pkg\"`", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("components/Bad.tsx", `import xlsx from "xlsx";\nexport const x = xlsx;\n`);
      const violations = findViolations(root);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toMatch(/xlsx/);
    });

    it("catches bare side-effect `import \"pkg\"`", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("lib/bad.ts", `import "xlsx";\n`);
      const violations = findViolations(root);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toMatch(/xlsx/);
    });

    it("catches `export ... from \"pkg\"`", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("lib/bad.ts", `export { read } from "xlsx";\n`);
      const violations = findViolations(root);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toMatch(/xlsx/);
    });

    it("catches `require(\"pkg\")`", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("lib/bad.ts", `const xlsx = require("xlsx");\nmodule.exports = xlsx;\n`);
      const violations = findViolations(root);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toMatch(/xlsx/);
    });

    it("allows a static import inside lib/dataHub/parse", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("lib/dataHub/parse/xlsx.ts", `import xlsx from "xlsx";\nexport const x = xlsx;\n`);
      expect(findViolations(root)).toEqual([]);
    });

    it("allows a static import inside lib/dataHub/engine", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture(
        "lib/dataHub/engine/duckdb.ts",
        `import * as arrow from "apache-arrow";\nexport const a = arrow;\n`,
      );
      expect(findViolations(root)).toEqual([]);
    });

    it("allows a static import inside app/api", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("app/api/foo/route.ts", `import xlsx from "xlsx";\nexport const x = xlsx;\n`);
      expect(findViolations(root)).toEqual([]);
    });

    it("ignores unrelated packages", () => {
      root = mkdtempSync(join(tmpdir(), "bundle-disc-"));
      writeFixture("components/Fine.tsx", `import { useState } from "react";\nexport const x = useState;\n`);
      expect(findViolations(root)).toEqual([]);
    });
  });
});
