import { describe, expect, it } from "vitest";
import { chapterPresentation, flightDuration, followStage } from "../../components/marketing/landing/sceneMotion";

describe("landing camera follow", () => {
  it("bounds the speed of a full-page native jump at different frame rates", () => {
    for (const fps of [12, 30, 60, 120]) {
      let stage = 0;
      for (let frame = 0; frame < fps; frame++) {
        const next = followStage(stage, 5, 1 / fps);
        expect(next - stage).toBeLessThanOrEqual(1.35 / fps + 1e-10);
        stage = next;
      }
      expect(stage).toBeCloseTo(1.35, 8);
    }
  });

  it("settles at the destination without overshooting", () => {
    let stage = 0;
    for (let i = 0; i < 600; i++) {
      stage = followStage(stage, 5, 1 / 60);
      expect(stage).toBeLessThanOrEqual(5);
    }
    expect(stage).toBe(5);
  });

  it("redirects from the current presentation when the destination changes", () => {
    const stage = followStage(2, 5, 1 / 60);
    const reversed = followStage(stage, 0, 1 / 60);
    expect(reversed).toBeLessThan(stage);
    expect(stage - reversed).toBeLessThanOrEqual(1.35 / 60 + 1e-10);
  });

  it("gives long flights enough time to visit intermediate chapters", () => {
    expect(flightDuration(5)).toBeGreaterThanOrEqual(flightDuration(1) * 4);
    expect(flightDuration(2.5)).toBeGreaterThan(flightDuration(2));
  });
});

describe("original chapter cross-fades", () => {
  it("only the current chapter is fully visible at a stop", () => {
    for (let active = 0; active < 6; active++) {
      for (let chapter = 0; chapter < 6; chapter++) {
        expect(chapterPresentation(active, chapter).opacity).toBe(chapter === active ? 1 : 0);
      }
      expect(chapterPresentation(active, active).shift).toBe(0);
    }
  });

  it("clears copy during flight and reverses its travel consistently", () => {
    expect(chapterPresentation(2.5, 2).opacity).toBe(0);
    expect(chapterPresentation(2.5, 3).opacity).toBe(0);
    const outgoing = chapterPresentation(2.2, 2);
    const incoming = chapterPresentation(1.8, 2);
    expect(outgoing.opacity).toBe(incoming.opacity);
    expect(outgoing.shift).toBeLessThan(0);
    expect(incoming.shift).toBeGreaterThan(0);
  });

});
