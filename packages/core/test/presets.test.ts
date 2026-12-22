import { describe, expect, it } from "vitest";
import { applyOps, applyPreset, layerBounds, parseScene, PRESET_NAMES, type Layer, type Scene } from "../src/index.js";

const scene = (layers: unknown[], duration = 2): Scene => parseScene({ keyform: 1, size: [200, 100], duration, layers });
const square = (extra: Record<string, unknown> = {}) => ({
  id: "sq",
  type: "shape",
  shapes: [{ type: "rect", center: [50, 40], size: [20, 20] }],
  fill: { color: "#000" },
  ...extra,
});
const line = { id: "ln", type: "shape", shapes: [{ type: "path", d: "M0 0 L10 10" }], stroke: { color: "#000", width: 2 } };
const layer = (s: Scene, id = "sq") => s.layers.find((l) => l.id === id) as Extract<Layer, { type: "shape" }>;

describe("layerBounds", () => {
  it("measures rects, ellipses and curved paths", () => {
    expect(layerBounds(layer(scene([square()])))).toEqual({ x: 40, y: 30, width: 20, height: 20 });
    const curve = scene([{ ...line, shapes: [{ type: "path", d: "M0 0 C0 10 10 10 10 0" }] }]);
    const b = layerBounds(layer(curve, "ln"))!;
    expect(b.height).toBeCloseTo(7.5, 1);
  });
});

describe("applyPreset", () => {
  it("pop-in scales from 0 around the layer's center without moving it", () => {
    const s = applyPreset(scene([square()]), { preset: "pop-in", layers: "sq" });
    const t = layer(s).transform!;
    expect(t.anchor).toEqual([50, 40]);
    expect(t.position).toEqual([50, 40]);
    expect(t.scale).toEqual([
      { t: 0, v: 0, ease: "out-back" },
      { t: 0.45, v: 100 },
    ]);
    expect(t.opacity).toEqual([
      { t: 0, v: 0, ease: "out-quad" },
      { t: 0.18, v: 100 },
    ]);
  });

  it("keeps the layer in place when moving an existing anchor", () => {
    const s = applyPreset(scene([square({ transform: { anchor: [0, 0], position: [10, 5], scale: 200 } })]), {
      preset: "spin",
      layers: "sq",
    });
    const t = layer(s).transform!;
    // Anchor moves to the center (50, 40); at 200% that point sat at 10 + 100, 5 + 80.
    expect(t.anchor).toEqual([50, 40]);
    expect(t.position).toEqual([110, 85]);
  });

  it("respects resting values", () => {
    const s = applyPreset(scene([square({ transform: { opacity: 60 } })]), { preset: "fade-in", layers: "sq", start: 0.5 });
    expect(layer(s).transform!.opacity).toEqual([
      { t: 0.5, v: 0, ease: "out-quad" },
      { t: 0.8, v: 60 },
    ]);
  });

  it("slides in from a direction", () => {
    const s = applyPreset(scene([square({ transform: { position: [5, 5] } })]), {
      preset: "slide-in",
      layers: "sq",
      direction: "left",
      distance: 30,
    });
    expect(layer(s).transform!.position).toEqual([
      { t: 0, v: [-25, 5], ease: "out-cubic" },
      { t: 0.5, v: [5, 5] },
    ]);
  });

  it("staggers several layers", () => {
    const s = applyPreset(scene([square(), square({ id: "b" }), square({ id: "c" })]), {
      preset: "fade-in",
      layers: ["sq", "b", "c"],
      start: 0.2,
      stagger: 0.1,
    });
    const starts = ["sq", "b", "c"].map((id) => (layer(s, id).transform!.opacity as { t: number }[])[0]!.t);
    expect(starts).toEqual([0.2, 0.3, 0.4]);
  });

  it("combines presets on the same property", () => {
    let s = applyPreset(scene([square()]), { preset: "pop-in", layers: "sq" });
    s = applyPreset(s, { preset: "pop-out", layers: "sq", start: 1.5 });
    const times = (layer(s).transform!.scale as { t: number }[]).map((k) => k.t);
    expect(times).toEqual([0, 0.45, 1.5, 1.8]);
  });

  it("brings a layer back after it left", () => {
    const back = (out: "fade-out" | "pop-out" | "slide-out", into: "fade-in" | "pop-in" | "slide-in") => {
      let s = applyPreset(scene([square({ transform: { position: [5, 5], opacity: 80 } })]), { preset: out, layers: "sq" });
      s = applyPreset(s, { preset: into, layers: "sq", start: 1, direction: "left" });
      return layer(s).transform as Record<string, { t: number; v: unknown; ease?: string }[]>;
    };
    expect(back("fade-out", "fade-in").opacity!.at(-1)!.v).toBe(80);
    expect(back("pop-out", "pop-in").scale!.at(-1)!.v).toBe(100);
    const slid = back("slide-out", "slide-in").position!;
    expect(slid.at(-1)!.v).toEqual([5, 5]);
    // It waits where it left, instead of drifting to where it comes back from.
    expect(slid.find((k) => k.t === 0.4)!.ease).toBe("hold");
  });

  it("can be applied again with another length", () => {
    let s = applyPreset(scene([square()]), { preset: "pop-in", layers: "sq" });
    s = applyPreset(s, { preset: "pop-in", layers: "sq", duration: 0.3 });
    expect((layer(s).transform!.scale as { v: number }[]).map((k) => k.v)).toEqual([0, 100, 100]);
  });

  it("fades in a layer that starts out invisible", () => {
    const s = applyPreset(scene([square({ transform: { opacity: 0 } })]), { preset: "fade-in", layers: "sq" });
    expect((layer(s).transform!.opacity as { v: number }[]).at(-1)!.v).toBe(100);
  });

  it("centers a group on where its children end up, not where they come from", () => {
    const group = [{ id: "g", type: "null" }, square({ parent: "g" })];
    let s = applyPreset(scene(group), { preset: "slide-in", layers: "sq", direction: "left", distance: 40 });
    s = applyPreset(s, { preset: "pop-in", layers: "g" });
    expect(s.layers[0]!.transform!.anchor).toEqual([50, 40]);
    s = applyPreset(scene(group), { preset: "pop-in", layers: "sq" });
    s = applyPreset(s, { preset: "pop-in", layers: "g" });
    expect(s.layers[0]!.transform!.anchor).toEqual([50, 40]);
  });

  it("redraws a stroke after erasing it, and respects a partial stroke", () => {
    let s = applyPreset(scene([line]), { preset: "draw-off", layers: "ln", duration: 0.5 });
    s = applyPreset(s, { preset: "draw-on", layers: "ln", start: 1, duration: 0.5 });
    expect(layer(s, "ln").trim!.start).toEqual([
      { t: 0, v: 0, ease: "in-out-cubic" },
      { t: 0.5, v: 100, ease: "hold" },
      { t: 1, v: 0 },
    ]);
    const partial = applyPreset(scene([{ ...line, trim: { start: 20, end: 70 } }]), { preset: "draw-on", layers: "ln" });
    expect((layer(partial, "ln").trim!.end as { v: number }[]).map((k) => k.v)).toEqual([20, 70]);
  });

  it("draws strokes on and off", () => {
    let s = applyPreset(scene([line]), { preset: "draw-on", layers: "ln", duration: 1 });
    s = applyPreset(s, { preset: "draw-off", layers: "ln", start: 1 });
    expect(layer(s, "ln").trim).toEqual({
      end: [
        { t: 0, v: 0, ease: "in-out-cubic" },
        { t: 1, v: 100 },
      ],
      start: [
        { t: 1, v: 0, ease: "in-out-cubic" },
        { t: 1.5, v: 100 },
      ],
    });
  });

  it("pulses and shakes back to rest", () => {
    const p = applyPreset(scene([square()]), { preset: "pulse", layers: "sq", count: 2 });
    const scale = layer(p).transform!.scale as { v: number }[];
    expect(scale.map((k) => k.v)).toEqual([100, 110, 100, 110, 100]);
    const sh = applyPreset(scene([square()]), { preset: "shake", layers: "sq", amount: 12, count: 1 });
    const rot = layer(sh).transform!.rotation as { v: number }[];
    expect(rot.map((k) => k.v)).toEqual([0, 6, 0]);
  });

  it("explains what went wrong", () => {
    const s = scene([square()], 1);
    expect(() => applyPreset(s, { preset: "draw-on", layers: "sq" })).toThrow(/needs a shape layer with a stroke/);
    expect(() => applyPreset(s, { preset: "spin", layers: "nope" })).toThrow(/no layer "nope"/);
    expect(() => applyPreset(s, { preset: "spin", layers: "sq", start: 0.5 })).toThrow(/after the scene ends/);
    expect(() => applyPreset(s, { preset: "wiggle" as "spin", layers: "sq" })).toThrow(/preset/);
  });

  it("every preset produces a valid scene", () => {
    for (const preset of PRESET_NAMES) {
      const layers = preset.startsWith("draw") ? [line] : [square()];
      const id = preset.startsWith("draw") ? "ln" : "sq";
      const r = applyOps(scene(layers), [{ op: "apply_preset", preset, layers: id }]);
      expect(r.ok, preset).toBe(true);
    }
  });
});

describe("apply_preset op", () => {
  it("reports preset errors with the op's path", () => {
    const r = applyOps(scene([square()]), [{ op: "update_scene", set: { name: "x" } }, { op: "apply_preset", preset: "draw-on", layers: "sq" }]);
    expect(r).toEqual({ ok: false, issues: [{ path: "ops[1]", message: expect.stringMatching(/needs a shape layer/) }] });
  });

  it("chains with other ops", () => {
    const r = applyOps(scene([square()]), [
      { op: "add_layer", layer: { ...line } },
      { op: "apply_preset", preset: "draw-on", layers: "ln" },
      { op: "update_layer", id: "ln", set: { stroke: { width: 4 } } },
    ]);
    expect(r.ok).toBe(true);
    expect(r.ok && layer(r.scene, "ln").trim?.end).toHaveLength(2);
  });
});
