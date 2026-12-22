import { describe, expect, it } from "vitest";
import { applyOps, assemble, isKeyframes, parseScene, sceneBounds, type Scene } from "../src/index.js";

const rect = (id: string, x: number, y: number, w: number, h: number, extra = {}) => ({
  id,
  type: "shape",
  shapes: [{ type: "rect", center: [x + w / 2, y + h / 2], size: [w, h] }],
  fill: { color: "#000" },
  ...extra,
});
const make = (layers: unknown[], duration = 1): Scene => parseScene({ keyform: 1, size: [400, 300], duration, layers });
const start = (s: Scene, id: string) => {
  const o = s.layers.find((l) => l.id === id)!.transform?.opacity;
  return isKeyframes(o) ? o[0]!.t : undefined;
};
const moves = (s: Scene, id: string) => Object.entries(s.layers.find((l) => l.id === id)!.transform ?? {}).flatMap(([k, v]) => (isKeyframes(v as never) ? [k] : []));

describe("assemble", () => {
  const logo = make([
    { id: "all", type: "null" },
    rect("back", 0, 0, 400, 300, { parent: "all" }),
    rect("card", 120, 60, 160, 120, { parent: "all" }),
    rect("dot", 190, 110, 20, 20, { parent: "all" }),
    ...[0, 1, 2, 3].map((i) => rect(`l${i}`, 130 + i * 35, 210, 25, 30, { parent: "all" })),
  ]);

  it("starts with the big shapes, then rows one after another, then what's on top", () => {
    const s = assemble(logo);
    expect(moves(s, "back")).toEqual([]);
    expect(start(s, "card")).toBe(0);
    const row = [0, 1, 2, 3].map((i) => start(s, `l${i}`)!);
    expect(row[0]).toBeGreaterThan(0);
    expect(row).toEqual([...row].sort((a, b) => a - b));
    expect(new Set(row).size).toBe(4);
    expect(start(s, "dot")).toBeGreaterThan(row[0]!);
  });

  it("ends on the drawing as it was, and leaves time to see it", () => {
    const s = assemble(logo, { duration: 1.5 });
    expect(s.duration).toBeCloseTo(2.7);
    for (const l of logo.layers.filter((l) => l.type !== "null")) {
      const [was, is] = [sceneBounds(l, logo)!, sceneBounds(s.layers.find((x) => x.id === l.id)!, s)!];
      for (const k of ["x", "y", "width", "height"] as const) expect(is[k]).toBeCloseTo(was[k], 1);
      for (const track of Object.values(s.layers.find((x) => x.id === l.id)!.transform ?? {})) {
        if (isKeyframes(track as never)) expect((track as { t: number }[]).at(-1)!.t).toBeLessThanOrEqual(1.501);
      }
    }
  });

  it("grows bars from their base", () => {
    const s = assemble(make([40, 90, 60].map((h, i) => rect(`b${i}`, 50 + i * 40, 200 - h, 12, h))));
    const bar = s.layers[1]!.transform!;
    expect(bar.anchor).toEqual([96, 200]);
    expect((bar.scale as { v: unknown }[])[0]!.v).toEqual([100, 0]);
  });

  it("moves groups as one", () => {
    const s = assemble(make([{ id: "g", type: "null" }, rect("a", 20, 20, 60, 60, { parent: "g" }), rect("b", 40, 40, 20, 20, { parent: "g" }), rect("c", 250, 100, 80, 80)]));
    expect(moves(s, "g")).toContain("opacity");
    expect(moves(s, "a")).toEqual([]);
  });

  it("works as an edit, on chosen layers", () => {
    const r = applyOps(logo, [{ op: "assemble", layers: ["card", "dot"], start: 0.5 }]);
    expect(r.ok && start(r.scene, "card")).toBe(0.5);
    expect(r.ok && moves(r.scene, "l0")).toEqual([]);
    expect(applyOps(logo, [{ op: "assemble", layers: ["nope"] }])).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/no layer "nope"/) }] });
    expect(applyOps(make([]), [{ op: "assemble" }])).toMatchObject({ ok: false });
  });
});
