import { describe, expect, it } from "vitest";
import { multiplyPercents, sampleTrack, type Keyframe } from "../src/index.js";

const ramp = (from: number, to: number, t0 = 0, t1 = 1, ease: Keyframe<number>["ease"] = "linear"): Keyframe<number>[] => [
  { t: t0, v: from, ease },
  { t: t1, v: to },
];

describe("sampleTrack", () => {
  it("eases between keyframes and holds outside them", () => {
    expect(sampleTrack(40, 3)).toBe(40);
    const t = ramp(0, 100, 1, 2);
    expect([0, 1, 1.25, 2, 9].map((s) => Math.round(sampleTrack(t, s)))).toEqual([0, 0, 25, 100, 100]);
    expect(sampleTrack(ramp(0, 100, 0, 1, "in-out"), 0.5)).toBeCloseTo(50, 3);
    expect(sampleTrack(ramp(0, 100, 0, 1, "in-out"), 0.2)).toBeLessThan(20);
    expect(sampleTrack(ramp(0, 100, 0, 1, "hold"), 0.99)).toBe(0);
  });
});

describe("multiplyPercents", () => {
  it("multiplies constants", () => {
    expect(multiplyPercents([50, 50])).toBe(25);
    expect(multiplyPercents([])).toBe(100);
  });

  it("keeps a single track's keyframes and easing", () => {
    expect(multiplyPercents([ramp(0, 100, 0, 1, "out-quad"), 50])).toEqual([
      { t: 0, v: 0, ease: "out-quad" },
      { t: 1, v: 50 },
    ]);
  });

  it("stays exact when tracks move at different times", () => {
    expect(multiplyPercents([ramp(0, 100, 0, 1, "out-quad"), ramp(100, 0, 2, 3, "in-quad")])).toEqual([
      { t: 0, v: 0, ease: "out-quad" },
      { t: 1, v: 100, ease: "hold" },
      { t: 2, v: 100, ease: "in-quad" },
      { t: 3, v: 0 },
    ]);
  });

  it("matches the true product when tracks overlap, or one jumps", () => {
    const check = (a: Keyframe<number>[], b: Keyframe<number>[], tolerance: number) => {
      const product = multiplyPercents([a, b]);
      for (let t = 0; t <= 1.5; t += 0.013) {
        expect(Math.abs(sampleTrack(product, t) - (sampleTrack(a, t) * sampleTrack(b, t)) / 100)).toBeLessThan(tolerance);
      }
    };
    check(ramp(0, 100, 0, 1, "out-cubic"), ramp(100, 20, 0.4, 1.4, "in-out"), 0.5);
    // The last sample before a jump is held, so it may lag by one frame of movement.
    check(ramp(0, 100, 0, 1), ramp(100, 30, 0.25, 0.5, "hold"), 100 / 60 + 0.01);
  });
});
