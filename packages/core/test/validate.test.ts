import { describe, expect, it } from "vitest";
import { parseColor, resolveEasing, validateScene } from "../src/index.js";
import checkmark from "../../../examples/checkmark.keyform.json";

const minimal = (layers: unknown[]) => ({ keyform: 1, size: [100, 100], duration: 1, layers });
const box = (extra: Record<string, unknown> = {}) => ({
  id: "box",
  type: "shape",
  shapes: [{ type: "rect", center: [50, 50], size: [20, 20] }],
  fill: { color: "#000" },
  ...extra,
});

describe("validateScene", () => {
  it("accepts the checkmark example", () => {
    const r = validateScene(checkmark);
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("defaults fps to 60", () => {
    const r = validateScene(minimal([box()]));
    expect(r.ok && r.scene.fps).toBe(60);
  });

  it("reports schema errors with a path", () => {
    const r = validateScene(minimal([box({ fill: { color: "green" } })]));
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.path).toBe("layers[0].fill.color");
  });

  it("explains wrong values instead of saying 'Invalid input'", () => {
    const issues = (layer: Record<string, unknown>) => validateScene(minimal([box(layer)])).issues;
    expect(issues({ stroke: { color: "#fff", width: "thick" } })).toEqual([
      { path: "layers[0].stroke.width", message: "expected number, received string" },
    ]);
    expect(issues({ shapes: [{ type: "rect", center: [50, 50], size: [20] }] })[0]?.path).toBe("layers[0].shapes[0].size");
    expect(issues({ transform: { rotation: [{ t: 0, v: 0 }, { t: "late", v: 90 }] } })).toEqual([
      { path: "layers[0].transform.rotation[1].t", message: "expected number, received string" },
    ]);
  });

  it("reports misspelled fields instead of dropping them", () => {
    const r = validateScene(minimal([box({ fil: { color: "#fff" }, transform: { rotate: 45 } })]));
    expect(r.issues.map((i) => i.path)).toEqual(["layers[0].transform.rotate", "layers[0].fil"]);
    expect(r.issues[0]!.message).toMatch(/unknown field/);
  });

  it("rejects values no player can draw", () => {
    const paths = (layer: Record<string, unknown>) => validateScene(minimal([box(layer)])).issues.map((i) => i.path);
    expect(paths({ transform: { opacity: 150 } })).toEqual(["layers[0].transform.opacity"]);
    expect(paths({ stroke: { color: "#fff", width: -1 } })).toEqual(["layers[0].stroke.width"]);
    expect(paths({ shapes: [{ type: "ellipse", center: [0, 0], size: [10, -5] }] })).toEqual(["layers[0].shapes[0].size[1]"]);
    // Time can't run backwards: x of a bezier stays in 0-1. y may overshoot.
    const ease = (e: unknown) => paths({ transform: { rotation: [{ t: 0, v: 0, ease: e }, { t: 1, v: 9 }] } });
    expect(ease([2, 0, 0.5, 1])).toEqual(["layers[0].transform.rotation[0].ease[0]"]);
    expect(ease([0.3, -0.5, 0.5, 1.6])).toEqual([]);
  });

  it("checks path data, so a saved scene always renders", () => {
    const issue = (d: string) => validateScene(minimal([box({ shapes: [{ type: "path", d }] })])).issues[0];
    expect(issue("M0 0 L10 10")).toBeUndefined();
    expect(issue("M5 5")).toEqual({ path: "layers[0].shapes[0].d", message: 'Path "M5 5" draws nothing' });
    expect(issue("M0 0 L5 5 X 3")?.message).toMatch(/can't be read: bad command X/);
  });

  it("rejects duplicate ids", () => {
    const r = validateScene(minimal([box(), box()]));
    expect(r.issues).toContainEqual({ path: "layers[1].id", message: expect.stringContaining("duplicate") });
  });

  it("rejects unknown and looping parents", () => {
    expect(validateScene(minimal([box({ parent: "nope" })])).issues[0]?.path).toBe("layers[0].parent");
    const loop = validateScene(
      minimal([box({ id: "a", parent: "b" }), box({ id: "b", parent: "a" })]),
    );
    expect(loop.issues.map((i) => i.message)).toContain("parent chain loops back to this layer");
  });

  it("rejects keyframes out of order or past the end", () => {
    const r = validateScene(
      minimal([
        box({
          transform: {
            rotation: [
              { t: 0.5, v: 0 },
              { t: 0.2, v: 90 },
              { t: 2, v: 180 },
            ],
          },
        }),
      ]),
    );
    expect(r.issues.map((i) => i.path)).toEqual(["layers[0].transform.rotation[1].t", "layers[0].transform.rotation[2].t"]);
  });

  it("rejects a layer that ends before it starts", () => {
    expect(validateScene(minimal([box({ in: 0.5, out: 0.2 })])).issues[0]?.path).toBe("layers[0].out");
  });
});

describe("helpers", () => {
  it("parses colors", () => {
    expect(parseColor("#fff")).toEqual([1, 1, 1, 1]);
    expect(parseColor("#22c55e80")[3]).toBeCloseTo(0.502, 3);
    expect(() => parseColor("red")).toThrow();
  });

  it("resolves easings", () => {
    expect(resolveEasing("linear")).toEqual([0, 0, 1, 1]);
    expect(resolveEasing(undefined)).toEqual([0.42, 0, 0.58, 1]);
    expect(resolveEasing("hold")).toBe("hold");
    expect(resolveEasing([0.1, 0.2, 0.3, 0.4])).toEqual([0.1, 0.2, 0.3, 0.4]);
  });
});
