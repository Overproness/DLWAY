import { describe, it, expect } from "vitest";
import { aggregateCells } from "../../lib/formula/values";
import { booleanCategoryOrder, booleanWordsOf } from "../../lib/ml/preprocessing/booleanWords";
import { AGG_OPTIONS, BOOLEAN_AGG_OPTIONS, aggName, aggOptionsFor, defaultAggFor } from "../../components/studio/dashboard/aggFns";

describe("counting a true/false column", () => {
  const churn = ["Yes", "No", "No", "Yes", "No", null, "", "maybe", "No"];

  it("counts the Yes, the No and the share that is Yes, leaving empty and unreadable cells out", () => {
    expect(aggregateCells(churn, "countYes")).toBe(2);
    expect(aggregateCells(churn, "countNo")).toBe(4);
    expect(aggregateCells(churn, "percentYes")).toBeCloseTo((2 / 6) * 100, 10);
    expect(aggregateCells([], "percentYes")).toBe(0);
    expect(aggregateCells([null, ""], "countYes")).toBe(0);
  });

  it("reads every spelling of true and false", () => {
    expect(aggregateCells([true, false, true, "y", "N", "on", "off", "T", "f", 1, 0], "countYes")).toBe(6);
    expect(aggregateCells([true, false, true, "y", "N", "on", "off", "T", "f", 1, 0], "countNo")).toBe(5);
  });

  it("works on the rows of a group, so Churn as a share of customers is the share of Yes in each", () => {
    const rows = [
      { plan: "a", churn: "Yes" },
      { plan: "a", churn: "No" },
      { plan: "b", churn: "No" },
      { plan: "b", churn: "No" },
    ];
    const share = (plan: string) => aggregateCells(rows.filter((r) => r.plan === plan).map((r) => r.churn), "percentYes");
    expect(share("a")).toBe(50);
    expect(share("b")).toBe(0);
  });
});

describe("the words a true/false column is written with", () => {
  it("keeps what the data says, capitalised", () => {
    expect(booleanWordsOf(["yes", "no", "yes"])).toEqual(["Yes", "No"]);
    expect(booleanWordsOf(["Y", "N"])).toEqual(["Y", "N"]);
    expect(booleanWordsOf([true, false])).toEqual(["True", "False"]);
    expect(booleanWordsOf(["TRUE", "FALSE"])).toEqual(["True", "False"]);
    expect(booleanWordsOf(["on", "off"])).toEqual(["On", "Off"]);
  });

  it("gives the other word of the pair when only one occurs", () => {
    expect(booleanWordsOf(["Yes", "Yes"])).toEqual(["Yes", "No"]);
    expect(booleanWordsOf(["N", "N"])).toEqual(["Y", "N"]);
    expect(booleanWordsOf([false])).toEqual(["True", "False"]);
  });

  it("is nothing for a column that is not true/false", () => {
    expect(booleanWordsOf(["a", "b"])).toBeNull();
    expect(booleanWordsOf([0, 1, 1])).toBeNull();
    expect(booleanWordsOf([])).toBeNull();
  });

  it("lists the two categories No first, as the cells spell them", () => {
    expect(booleanCategoryOrder(["Yes", "No", "Yes"])).toEqual(["No", "Yes"]);
    expect(booleanCategoryOrder([true, false])).toEqual(["false", "true"]);
    expect(booleanCategoryOrder(["Yes", "Yes"])).toEqual(["Yes"]);
    expect(booleanCategoryOrder(["x", null])).toEqual([]);
  });
});

describe("what the Values well offers a true/false field", () => {
  const field = { booleanWords: ["Yes", "No"] as [string, string] };

  it("counts Yes by default, and offers the share and the No", () => {
    expect(defaultAggFor(field)).toBe("countYes");
    expect(aggOptionsFor(field)).toEqual(BOOLEAN_AGG_OPTIONS);
    expect(aggName("countYes", field)).toBe("Count of Yes");
    expect(aggName("percentYes", field)).toBe("% Yes");
    expect(aggName("countNo", field)).toBe("Count of No");
  });

  it("uses the words of the data", () => {
    expect(aggName("countYes", { booleanWords: ["True", "False"] })).toBe("Count of True");
    expect(aggName("countNo", { booleanWords: ["Y", "N"] })).toBe("Count of N");
  });

  it("leaves every other field as it was", () => {
    expect(defaultAggFor({})).toBe("count");
    expect(defaultAggFor({ agg: "avg" })).toBe("avg");
    expect(aggOptionsFor({})).toEqual(AGG_OPTIONS);
    expect(aggName("avg")).toBe("Average");
  });
});
