// The simplex solver, branch and bound and the search methods, held to the golden Solver problem (GOLD-38) and to scipy's HiGHS for the others.
import { describe, expect, it } from "vitest";
import { bfgs, differentialEvolution, nelderMead, solveLinearProgram } from "../../lib/stats/optimize";

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol);

describe("linear programming", () => {
  const gold = {
    objective: [60, 13, 200],
    constraints: [
      { coefficients: [2, 0.5, 5], sense: "<=" as const, rhs: 100 },
      { coefficients: [4, 1, 12], sense: "<=" as const, rhs: 220 },
    ],
    upper: [Infinity, Infinity, 10],
  };

  it("GOLD-38: x = 25, y = 0, z = 10, objective 3500, with the shadow prices of Solver's sensitivity report", () => {
    const r = solveLinearProgram(gold);
    expect(r.status).toBe("optimal");
    near(r.objective, 3500);
    r.values.forEach((v, i) => near(v, [25, 0, 10][i]));
    // the solution is degenerate (both constraints and the bound on z are tight), so the shadow prices are not unique: scipy reports (30, 0), this solver (0, 15). Both are
    // non-negative duals that add up to the objective, which is what makes them shadow prices.
    expect(r.shadowPrices.every((v) => v >= -1e-9)).toBe(true);
    expect(r.binding).toEqual([true, true]);
    expect(r.reducedCosts[1]).toBeLessThan(0);
    near(r.shadowPrices[0] * 100 + r.shadowPrices[1] * 220 + 10 * (60 * 0 + 200 - (5 * r.shadowPrices[0] + 12 * r.shadowPrices[1])), 3500, 1e-6);
  });

  it("the same with whole numbers", () => {
    const r = solveLinearProgram({ ...gold, integer: [0, 1, 2] });
    near(r.objective, 3500);
    expect(r.values).toEqual([25, 0, 10]);
  });

  it("a minimization with ≥ constraints (diet): optimum 13 at (2, 3), shadow prices 1.4 and 0.2", () => {
    const r = solveLinearProgram({ objective: [2, 3], maximize: false, constraints: [{ coefficients: [1, 2], sense: ">=", rhs: 8 }, { coefficients: [3, 1], sense: ">=", rhs: 9 }] });
    near(r.objective, 13);
    near(r.values[0], 2);
    near(r.values[1], 3);
    near(r.shadowPrices[0], 1.4);
    near(r.shadowPrices[1], 0.2);
  });

  it("an equality constraint", () => {
    const r = solveLinearProgram({ objective: [3, 2, 4], constraints: [{ coefficients: [1, 1, 2], sense: "<=", rhs: 8 }, { coefficients: [1, -1, 0], sense: "=", rhs: 1 }] });
    near(r.objective, 20.5);
    near(r.values[0], 4.5);
    near(r.values[1], 3.5);
  });

  it("says when there is no solution, and when there is no best one", () => {
    expect(solveLinearProgram({ objective: [1, 1], constraints: [{ coefficients: [1, 1], sense: "<=", rhs: 1 }, { coefficients: [1, 1], sense: ">=", rhs: 3 }] }).status).toBe("infeasible");
    expect(solveLinearProgram({ objective: [1, 1], constraints: [{ coefficients: [1, -1], sense: "<=", rhs: 1 }] }).status).toBe("unbounded");
  });

  it("binary variables: the knapsack optimum is 41", () => {
    const r = solveLinearProgram({
      objective: [10, 13, 18, 31, 7, 15],
      constraints: [{ coefficients: [11, 15, 20, 35, 10, 33], sense: "<=", rhs: 47 }],
      upper: [1, 1, 1, 1, 1, 1],
      integer: [0, 1, 2, 3, 4, 5],
    });
    near(r.objective, 41);
    expect(r.values).toEqual([1, 1, 1, 0, 0, 0]);
  });

  it("a variable with a lower bound above 0", () => {
    const r = solveLinearProgram({ objective: [1, 1], maximize: false, constraints: [{ coefficients: [1, 1], sense: ">=", rhs: 5 }], lower: [3, 0] });
    near(r.objective, 5);
    expect(r.values[0]).toBeGreaterThanOrEqual(3 - 1e-9);
  });
});

describe("search methods", () => {
  const rosenbrock = ([x, y]: number[]) => 100 * (y - x * x) ** 2 + (1 - x) ** 2;
  it("Nelder–Mead finds the minimum of the Rosenbrock function", () => {
    const r = nelderMead(rosenbrock, [-1.2, 1], { maxIterations: 2000 });
    near(r.x[0], 1, 1e-3);
    near(r.x[1], 1, 1e-3);
  });
  it("BFGS finds it too", () => {
    const r = bfgs(rosenbrock, [-1.2, 1], { maxIterations: 500 });
    near(r.x[0], 1, 1e-4);
    near(r.x[1], 1, 1e-4);
  });
  it("respects bounds and a constraint (maximize xy with x + y ≤ 10 gives 5, 5)", () => {
    const r = nelderMead(([x, y]) => -x * y, [1, 1], { lower: [0, 0], upper: [10, 10], penalties: [([x, y]) => x + y - 10], maxIterations: 4000 });
    near(r.x[0], 5, 1e-2);
    near(r.x[1], 5, 1e-2);
  });
  it("differential evolution finds a non-smooth minimum, and repeats with the same seed", () => {
    const f = ([x, y]: number[]) => Math.abs(x - 2) + Math.abs(y + 1) + (Math.floor(x) % 2 === 0 ? 0.1 : 0);
    const a = differentialEvolution(f, [-5, -5], [5, 5], { seed: 7 });
    const b = differentialEvolution(f, [-5, -5], [5, 5], { seed: 7 });
    expect(a.x).toEqual(b.x);
    near(a.x[1], -1, 0.05);
  });
});
