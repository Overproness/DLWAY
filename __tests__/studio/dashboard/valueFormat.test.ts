import { describe, it, expect } from "vitest";
import { applyValueFormat, buildValueFormatSnippet, isValueFormatActive, legacyValueFormat, resolveValueFormat } from "../../../components/studio/dashboard/chartGenerators/shared/valueFormat";
import { fmtSnippet } from "../../../components/studio/dashboard/chartGenerators/shared/theme";
import { buildFmtSnippet } from "../../../components/studio/dashboard/chartGenerators/shared/format";
import { formatCellValue, resolveFormatSpec, type ColumnFormatSpec } from "../../../lib/ml/preprocessing/columnFormat";
import { buildCardCode } from "../../../components/studio/dashboard/chartGenerators/card/render";

/** The `fmt` a chart's frame would define, as a function we can call here. */
const chartFormatter = (spec: ColumnFormatSpec): ((v: unknown) => string) => new Function(`${buildValueFormatSnippet(spec)}\nreturn fmt;`)() as (v: unknown) => string;

describe("the chart formatter agrees with the grid formatter", () => {
  const values: unknown[] = [0, 1, -1, 0.5, 0.4267, 12, 1234.5, -1234.567, 999999, 1e6, 2.5e6, -3.2e9, 0.004, -0.004, 42, "42", "x", true, null, ""];
  const specs: ColumnFormatSpec[] = [
    { kind: "number", decimalPlaces: 0 },
    { kind: "number", decimalPlaces: 2 },
    { kind: "number", decimalPlaces: 1, thousandsSeparator: false },
    { kind: "number", decimalPlaces: 1, units: "auto" },
    { kind: "number", decimalPlaces: 2, units: "K" },
    { kind: "number", decimalPlaces: 1, units: "M", prefix: "~", suffix: " units" },
    { kind: "number", decimalPlaces: 1, negativeStyle: "parentheses" },
    { kind: "currency", decimalPlaces: 2 },
    { kind: "currency", decimalPlaces: 0, currencySymbol: "€", currencyPosition: "after" },
    { kind: "currency", decimalPlaces: 1, currencySymbol: "Rs", units: "auto", negativeStyle: "parentheses" },
    { kind: "percentage", decimalPlaces: 1, percentageStored: "fraction" },
    { kind: "percentage", decimalPlaces: 0, percentageStored: "percent" },
    { kind: "percentage", decimalPlaces: 2, percentageStored: "fraction", negativeStyle: "parentheses", suffix: " pts" },
    { kind: "scientific", decimalPlaces: 2 },
  ];

  it("writes every value the same way the grid does", () => {
    for (const spec of specs) {
      const chart = chartFormatter(spec);
      for (const value of values) {
        // The grid leaves an empty cell empty and does not touch text; the chart does the same.
        expect(chart(value), `${JSON.stringify(spec)} ${JSON.stringify(value)}`).toBe(formatCellValue(value as never, spec));
      }
    }
  });

  it("settles a percentage's storage from the numbers drawn", () => {
    const fractions = [{ name: "a", rate: 0.25 }, { name: "b", rate: 0.5 }];
    const percents = [{ name: "a", rate: 24.85 }, { name: "b", rate: 24.44 }];
    const spec: ColumnFormatSpec = { kind: "percentage", decimalPlaces: 1, percentageStored: "auto" };
    expect(chartFormatter(resolveValueFormat(spec, fractions, ["rate"]))(0.25)).toBe("25.0%");
    expect(chartFormatter(resolveValueFormat(spec, percents, ["rate"]))(24.85)).toBe("24.9%");
    expect(resolveValueFormat(spec, percents, ["rate"])).toEqual(resolveFormatSpec(spec, [24.85, 24.44]));
    expect(resolveValueFormat({ kind: "number" }, percents, ["rate"])).toEqual({ kind: "number" });
  });
});

describe("chart defaults when decimals are not set", () => {
  it("keeps whole numbers whole, gives other numbers two decimals, scaled numbers one", () => {
    const number = chartFormatter({ kind: "number" });
    expect(number(1200)).toBe("1,200");
    expect(number(12.5)).toBe("12.50");
    expect(chartFormatter({ kind: "number", units: "auto" })(1250000)).toBe("1.3M");
    expect(chartFormatter({ kind: "currency" })(1234.5)).toBe("$1,234.50");
    expect(chartFormatter({ kind: "currency", units: "K" })(15000)).toBe("$15.0K");
    expect(chartFormatter({ kind: "percentage", percentageStored: "fraction" })(0.2467)).toBe("24.7%");
  });
});

describe("putting a format into a chart's code", () => {
  const code = (fmt: string) => `${fmt}\nconst data = [];\nrender(fmt);`;

  it("replaces the shared formatter definition", () => {
    const result = applyValueFormat(code(fmtSnippet), { kind: "percentage", decimalPlaces: 1, percentageStored: "fraction" });
    expect(result).not.toContain(fmtSnippet);
    expect(result).toContain('"percentage"');
    expect(result.endsWith("render(fmt);")).toBe(true);
    expect(result.match(/const fmt =/g)).toHaveLength(1);
  });

  it("replaces the formatter a cartesian chart builds from the older Units and Currency choices", () => {
    const old = buildFmtSnippet("M", "currency");
    const result = applyValueFormat(code(old), { kind: "number", decimalPlaces: 0 }, { displayUnit: "M", numberFormat: "currency" });
    expect(result).not.toContain(old);
    expect(result).toContain('"number"');
  });

  it("leaves the code alone with no format, a format that changes nothing, or a chart with its own formatter", () => {
    const own = "const fmt = v => 'x' + v;\nrender(fmt);";
    expect(applyValueFormat(code(fmtSnippet), null)).toBe(code(fmtSnippet));
    expect(applyValueFormat(code(fmtSnippet), { kind: "text" })).toBe(code(fmtSnippet));
    expect(applyValueFormat(own, { kind: "number" })).toBe(own);
    expect(isValueFormatActive({ kind: "date" })).toBe(false);
    expect(isValueFormatActive({ kind: "percentage" })).toBe(true);
  });

  it("turns the older Units and Currency choices into the same format", () => {
    expect(legacyValueFormat(undefined, undefined)).toBeNull();
    expect(legacyValueFormat("auto", "number")).toBeNull();
    expect(legacyValueFormat("M", "number")).toEqual({ kind: "number", units: "M" });
    expect(legacyValueFormat("auto", "currency")).toEqual({ kind: "currency", units: "auto", currencySymbol: "$" });
  });
});

describe("the card", () => {
  const data = [{ name: "Total", __calc_rate: 24.67 }];
  const run = (spec?: ColumnFormatSpec, labels?: Record<string, string>) => {
    const raw = buildCardCode(data as never, { measureKeys: ["__calc_rate"], measureLabels: labels } as never);
    return spec ? applyValueFormat(raw, spec) : raw;
  };

  it("names the measure instead of the internal key and no longer says '1 categories'", () => {
    const code = run(undefined, { __calc_rate: "Churn Rate %" });
    expect(code).toContain('const caption = "Churn Rate %"');
    expect(code).not.toContain("categories");
    expect(run()).toContain('const caption = "__calc_rate"');
  });

  it("is written in the chosen format", () => {
    const code = run({ kind: "percentage", decimalPlaces: 1, percentageStored: "percent" });
    expect(code).toContain("const fmt = (function ()");
    expect(code).toContain("valueEl.textContent = fmt(total)");
    const fmt = chartFormatter({ kind: "percentage", decimalPlaces: 1, percentageStored: "percent" });
    expect(fmt(24.67)).toBe("24.7%");
  });
});
