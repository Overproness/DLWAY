// Generalized linear models against R's glm(): the Poisson example and the Gamma (clotting time) example from its own documentation, then the properties the quasi families and an offset must have.
import { describe, expect, it } from "vitest";
import { glm, predictGlm } from "../../lib/stats/glm";
import { seededRandom } from "../../lib/stats/optimize";

const close = (got: number, want: number, tol: number, what = ""): void => expect(Math.abs(got - want), `${what}: ${got} vs ${want}`).toBeLessThanOrEqual(tol);

describe("Poisson regression (R: glm(counts ~ outcome + treatment, family = poisson()))", () => {
  const counts = [18, 17, 15, 20, 10, 20, 25, 13, 12];
  const x = [0, 1, 2, 0, 1, 2, 0, 1, 2].map((o, i) => [o === 1 ? 1 : 0, o === 2 ? 1 : 0, Math.floor(i / 3) === 1 ? 1 : 0, Math.floor(i / 3) === 2 ? 1 : 0]);
  const fit = glm(x, counts, { family: "poisson", names: ["outcome2", "outcome3", "treatment2", "treatment3"] });

  it("gives R's coefficients, standard errors and z", () => {
    close(fit.coefficients[0], 3.045, 5e-4, "intercept");
    close(fit.coefficients[1], -0.4543, 5e-5, "outcome2");
    close(fit.coefficients[2], -0.2930, 5e-5, "outcome3");
    close(fit.coefficients[3], 0, 1e-8, "treatment2");
    close(fit.standardErrors[0], 0.1709, 5e-5);
    close(fit.standardErrors[1], 0.2022, 5e-5);
    close(fit.standardErrors[2], 0.1927, 5e-5);
    close(fit.standardErrors[3], 0.2, 5e-5);
    close(fit.statistics[0], 17.815, 5e-3);
    close(fit.statistics[1], -2.247, 5e-3);
    close(fit.pValues[1], 0.0246, 5e-4);
    close(fit.pValues[2], 0.1285, 5e-4);
    expect(fit.statisticKind).toBe("z");
  });

  it("gives R's deviances, degrees of freedom and AIC", () => {
    close(fit.nullDeviance, 10.5814, 5e-4);
    close(fit.deviance, 5.1291, 5e-4);
    expect(fit.dfNull).toBe(8);
    expect(fit.dfResidual).toBe(4);
    close(fit.aic as number, 56.76, 5e-3);
    expect(fit.dispersion).toBe(1);
    expect(fit.converged).toBe(true);
    expect(fit.names).toEqual(["Intercept", "outcome2", "outcome3", "treatment2", "treatment3"]);
  });

  it("fitted means add up to the counts (Poisson with a log link and an intercept) and predict the same for the same rows", () => {
    close(fit.fitted.reduce((a, b) => a + b, 0), counts.reduce((a, b) => a + b, 0), 1e-6);
    predictGlm(fit, x).forEach((v, i) => close(v, fit.fitted[i], 1e-9));
  });
});

describe("Gamma regression (R: glm(lot1 ~ log(u), family = Gamma))", () => {
  const u = [5, 10, 15, 20, 30, 40, 60, 80, 100];
  const lot1 = [118, 58, 42, 35, 27, 25, 21, 19, 18];
  const fit = glm(u.map((v) => [Math.log(v)]), lot1, { family: "gamma", names: ["log(u)"] });

  it("matches R's coefficients, dispersion, deviances and AIC", () => {
    close(fit.coefficients[0], -0.01655438, 1e-7, "intercept");
    close(fit.coefficients[1], 0.01534311, 1e-7, "log(u)");
    close(fit.standardErrors[0], 0.0009275, 5e-7);
    close(fit.standardErrors[1], 0.0004150, 5e-7);
    close(fit.dispersion, 0.002446059, 1e-7);
    close(fit.nullDeviance, 3.51283, 5e-5);
    close(fit.deviance, 0.01673, 5e-6);
    expect(fit.dfResidual).toBe(7);
    close(fit.aic as number, 37.99, 5e-3);
    expect(fit.statisticKind).toBe("t");
  });

  it("the log link gives another model of the same data, with its own coefficients", () => {
    const logged = glm(u.map((v) => [Math.log(v)]), lot1, { family: "gamma", link: "log" });
    expect(logged.coefficients[1]).toBeLessThan(0);
    expect(logged.link).toBe("log");
    expect(logged.deviance).not.toBeCloseTo(fit.deviance, 6);
  });
});

describe("quasi families, offsets and refusals", () => {
  const rand = seededRandom(5);
  const uniform = (): number => rand();

  it("quasi-binomial has the binomial's coefficients and a dispersion that widens the intervals", () => {
    const x = Array.from({ length: 300 }, () => [uniform() * 4 - 2]);
    // An outcome that is a share with extra spread (a beta-binomial-ish draw), kept between 0 and 1.
    const y = x.map((r) => Math.min(0.999, Math.max(0.001, 1 / (1 + Math.exp(-(0.3 + 0.8 * r[0]))) + (uniform() - 0.5) * 0.4)));
    const a = glm(x, y, { family: "binomial" });
    const b = glm(x, y, { family: "quasibinomial" });
    close(b.coefficients[1], a.coefficients[1], 1e-9);
    expect(a.dispersion).toBe(1);
    expect(b.dispersion).not.toBe(1);
    close(b.standardErrors[1] / a.standardErrors[1], Math.sqrt(b.dispersion), 1e-9);
    expect(b.aic).toBeNull();
    expect(b.statisticKind).toBe("t");
  });

  it("quasi-Poisson has the Poisson's coefficients and widens the intervals for over-dispersed counts", () => {
    const x = Array.from({ length: 400 }, () => [uniform()]);
    const y = x.map((r) => {
      // Negative-binomial-like counts: a gamma-mixed Poisson mean.
      const mean = Math.exp(1 + 1.2 * r[0]) * (0.2 + uniform() * 1.8);
      let k = 0;
      let p = Math.exp(-mean);
      let s = p;
      const u = uniform();
      while (u > s && k < 500) s += p *= mean / ++k;
      return k;
    });
    const a = glm(x, y, { family: "poisson" });
    const b = glm(x, y, { family: "quasipoisson" });
    close(b.coefficients[1], a.coefficients[1], 1e-9);
    expect(b.dispersion).toBeGreaterThan(1.3);
    expect(b.pValues[1]).toBeGreaterThan(a.pValues[1]);
  });

  it("an offset turns counts into rates: the exposure is not a coefficient, and the rate is recovered", () => {
    const n = 500;
    const x = Array.from({ length: n }, () => [uniform()]);
    const exposure = Array.from({ length: n }, () => 1 + Math.floor(uniform() * 20));
    const y = x.map((r, i) => {
      const mean = exposure[i] * Math.exp(-1 + 0.7 * r[0]);
      let k = 0;
      let p = Math.exp(-mean);
      let s = p;
      const u = uniform();
      while (u > s && k < 500) s += p *= mean / ++k;
      return k;
    });
    const fit = glm(x, y, { family: "poisson", offset: exposure.map(Math.log) });
    close(fit.coefficients[0], -1, 0.15);
    close(fit.coefficients[1], 0.7, 0.2);
    expect(fit.names).toHaveLength(2);
    // Predicting a rate for one unit of exposure.
    close(predictGlm(fit, [[0.5]], [0])[0], Math.exp(fit.coefficients[0] + fit.coefficients[1] * 0.5), 1e-9);
  });

  it("refuses an outcome the family cannot hold and a link it does not use", () => {
    expect(() => glm([[1], [2], [3], [4]], [1, -2, 3, 4], { family: "poisson" })).toThrow(/counts of 0 or more/);
    expect(() => glm([[1], [2], [3], [4]], [1, 0, 3, 4], { family: "gamma" })).toThrow(/above 0/);
    expect(() => glm([[1], [2], [3], [4]], [1, 2, 3, 4], { family: "poisson", link: "logit" })).toThrow(/does not use the logit link/);
    expect(() => glm([[1], [2]], [1, 2], { family: "gaussian" })).toThrow(/more rows/);
  });

  it("the normal family with the identity link is ordinary least squares", () => {
    const x = Array.from({ length: 50 }, (_, i) => [i / 10]);
    const y = x.map((r, i) => 2 + 3 * r[0] + Math.sin(i));
    const fit = glm(x, y, { family: "gaussian" });
    const n = x.length;
    const mx = x.reduce((s, r) => s + r[0], 0) / n;
    const my = y.reduce((s, v) => s + v, 0) / n;
    const slope = x.reduce((s, r, i) => s + (r[0] - mx) * (y[i] - my), 0) / x.reduce((s, r) => s + (r[0] - mx) ** 2, 0);
    close(fit.coefficients[1], slope, 1e-9);
    close(fit.coefficients[0], my - slope * mx, 1e-9);
  });
});
