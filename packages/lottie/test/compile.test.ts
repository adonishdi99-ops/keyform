import { describe, expect, it } from "vitest";
import { compileToLottie, svgPathToBeziers } from "../src/index.js";
import checkmark from "../../../examples/checkmark.keyform.json";

describe("compileToLottie", () => {
  const lottie = compileToLottie(checkmark);

  it("writes the composition header", () => {
    expect(lottie).toMatchObject({ fr: 60, ip: 0, op: 72, w: 200, h: 200, nm: "Success checkmark" });
  });

  it("puts the first Keyform layer at the bottom", () => {
    expect(lottie.layers.map((l) => l.nm)).toEqual(["check", "circle"]);
  });

  it("links parents by index", () => {
    const check = lottie.layers[0]!;
    const circle = lottie.layers[1]!;
    expect(check.parent).toBe(circle.ind);
  });

  it("converts keyframes to frames with bezier easing", () => {
    const scale = (lottie.layers[1]!.ks as any).s;
    expect(scale.a).toBe(1);
    expect(scale.k[0]).toEqual({
      t: 0,
      s: [0, 0, 100],
      o: { x: [0.175, 0.175, 0.175], y: [0.885, 0.885, 0.885] },
      i: { x: [0.32, 0.32, 0.32], y: [1.275, 1.275, 1.275] },
    });
    expect(scale.k[1]).toMatchObject({ t: 27, h: 1 });
    expect(scale.k.at(-1)).toEqual({ t: 66, s: [100, 100, 100] });
  });

  it("orders group items as shapes, trim, stroke, fill, transform", () => {
    const group = (lottie.layers[0]!.shapes as any)[0];
    expect(group.it.map((i: any) => i.ty)).toEqual(["sh", "tm", "st", "tr"]);
    const stroke = group.it[2];
    expect(stroke.c.k).toEqual([1, 1, 1, 1]);
    expect(stroke).toMatchObject({ lc: 2, lj: 2, w: { a: 0, k: 14 } });
  });

  it("turns a constant color alpha into opacity", () => {
    const out = compileToLottie({
      keyform: 1,
      size: [10, 10],
      duration: 1,
      layers: [{ id: "a", type: "shape", shapes: [{ type: "ellipse", center: [5, 5], size: [4, 4] }], fill: { color: "#00000080" } }],
    });
    const fill = (out.layers[0]!.shapes as any)[0].it[1];
    expect(fill.o.k).toBeCloseTo(50.2, 1);
  });

  const dot = { type: "shape", shapes: [{ type: "ellipse", center: [5, 5], size: [4, 4] }], fill: { color: "#000" } };
  const compile = (layers: unknown[], size = [10, 10]) => compileToLottie({ keyform: 1, size, duration: 1, layers });
  const fillOpacity = (fill: unknown) => (compile([{ ...dot, id: "a", fill }]).layers[0]!.shapes as any)[0].it[1].o;

  it("combines color alpha with opacity, also when animated", () => {
    expect(fillOpacity({ color: "#00000080", opacity: 50 }).k).toBeCloseTo(25.1, 1);
    const faded = fillOpacity({ color: [{ t: 0, v: "#ff000000" }, { t: 1, v: "#ff0000" }] });
    expect(faded.k.map((k: any) => k.s)).toEqual([[0], [100]]);
    expect(fillOpacity({ color: [{ t: 0, v: "#f00" }, { t: 1, v: "#00f" }] })).toEqual({ a: 0, k: 100 });
  });

  it("applies a group's opacity and hidden to the layers inside, since Lottie parents don't", () => {
    const fade = [{ t: 0, v: 0, ease: "linear" }, { t: 1, v: 100 }];
    const out = compile([
      { id: "outer", type: "null", transform: { opacity: 50 } },
      { id: "inner", type: "null", parent: "outer", transform: { opacity: fade } },
      { ...dot, id: "a", parent: "inner" },
      { ...dot, id: "b" },
      { id: "off", type: "null", hidden: true },
      { ...dot, id: "c", parent: "off" },
      { ...dot, id: "d", parent: "a", transform: { opacity: 80 } },
    ]);
    const by = Object.fromEntries(out.layers.map((l) => [l.nm, l])) as Record<string, any>;
    expect(by.a.ks.o.k.map((k: any) => k.s)).toEqual([[0], [50]]);
    expect(by.b.ks.o).toEqual({ a: 0, k: 100 });
    expect(by.c.hd).toBe(true);
    expect(by.b.hd).toBeUndefined();
    // Through a shape parent, the groups further up still count.
    expect(by.d.ks.o.k.map((k: any) => k.s)).toEqual([[0], [40]]);
  });

  it("writes whole-number sizes", () => {
    expect(compile([], [33.5, 0.2])).toMatchObject({ w: 34, h: 1 });
  });

  it("throws on invalid scenes", () => {
    expect(() => compileToLottie({ keyform: 1 })).toThrow(/Invalid scene/);
  });
});

describe("svgPathToBeziers", () => {
  it("converts lines", () => {
    expect(svgPathToBeziers("M0 0 L10 0 L10 10")).toEqual([
      { v: [[0, 0], [10, 0], [10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: false },
    ]);
  });

  it("closes paths and merges a duplicate end point", () => {
    const [b] = svgPathToBeziers("M0 0 H10 V10 H0 Z");
    expect(b!.c).toBe(true);
    expect(b!.v).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    const [b2] = svgPathToBeziers("M0 0 L10 0 L10 10 L0 0 Z");
    expect(b2!.v).toHaveLength(3);
  });

  it("keeps cubic tangents relative to vertices", () => {
    const [b] = svgPathToBeziers("M0 0 C0 10 10 10 10 0");
    expect(b!.o[0]).toEqual([0, 10]);
    expect(b!.i[1]).toEqual([0, 10]);
  });

  it("splits subpaths and handles relative commands and arcs", () => {
    const parts = svgPathToBeziers("m0 0 l5 5 M20 20 a5 5 0 1 0 10 0");
    expect(parts).toHaveLength(2);
    expect(parts[1]!.v[0]).toEqual([20, 20]);
    expect(parts[1]!.v.at(-1)).toEqual([30, 20]);
  });

  it("throws on a path that draws nothing", () => {
    expect(() => svgPathToBeziers("M5 5")).toThrow(/draws nothing/);
  });
});

describe("gradients, dashes, pictures and masks", () => {
  const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const shape = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "shape", shapes: [{ type: "rect", center: [5, 5], size: [4, 4] }], fill: { color: "#000" }, ...extra });
  const compile = (...layers: unknown[]) => compileToLottie({ keyform: 1, size: [10, 10], duration: 1, layers });
  const items = (l: ReturnType<typeof compileToLottie>, i = 0) => (l.layers[i]!.shapes as any)[0].it as any[];

  it("writes gradients with their see-through parts", () => {
    const gradient = { type: "linear", from: [0, 0], to: [10, 0], stops: [{ at: 0, color: "#ff0000" }, { at: 100, color: "#0000ff00" }] };
    const fill = items(compile(shape("a", { fill: { gradient } }))).find((i) => i.ty === "gf");
    expect(fill).toMatchObject({ t: 1, s: { k: [0, 0] }, e: { k: [10, 0] }, g: { p: 2, k: { k: [0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0] } } });
  });

  it("names every dash differently, or lottie-web fails", () => {
    const stroke = items(compile(shape("a", { stroke: { color: "#000", width: 1, dash: [1, 2, 3, 4], dashOffset: 5 } }))).find((i) => i.ty === "st");
    expect(stroke.d.map((d: any) => [d.n, d.v.k])).toEqual([["d", 1], ["g", 2], ["d", 3], ["g", 4], ["o", 5]]);
    expect(new Set(stroke.d.map((d: any) => d.nm)).size).toBe(5);
  });

  it("embeds a picture once, however often it's used", () => {
    const pic = (id: string) => ({ id, type: "image", src: PIXEL, size: [8, 8] });
    const l = compile(pic("a"), pic("b")) as any;
    expect(l.assets).toMatchObject([{ w: 8, h: 8, p: PIXEL, e: 1 }]);
    expect(l.layers.map((x: any) => [x.ty, x.refId])).toEqual([[2, l.assets[0].id], [2, l.assets[0].id]]);
    expect(() => compile({ id: "a", type: "image", src: "cat.png", size: [8, 8] })).toThrow(/cat\.png/);
  });

  it("stretches a picture with its scale, since some players would fit it", () => {
    const l = compile({ id: "a", type: "image", src: PIXEL, size: [8, 4], transform: { rotation: 45 } }) as any;
    expect(l.assets[0]).toMatchObject({ w: 8, h: 8 });
    const [picture, carrier] = [l.layers.find((x: any) => x.ty === 2), l.layers.find((x: any) => x.ty === 3)];
    expect(picture.parent).toBe(carrier.ind);
    expect(picture.ks.s.k.slice(0, 2)).toEqual([100, 50]);
    expect(carrier.ks.r.k).toBe(45);
  });

  it("puts a copy of the mask right above each layer that uses it", () => {
    const l = compile(shape("m"), shape("a", { mask: { layer: "m" } }), shape("b", { mask: { layer: "m", inverted: true } })).layers as any[];
    expect(l.map((x) => [x.nm, x.td ?? 0, x.tt ?? 0])).toEqual([["m", 1, 0], ["b", 0, 2], ["m", 1, 0], ["a", 0, 1]]);
    expect(l[1].tp).toBe(l[0].ind);
    expect(l[3].tp).toBe(l[2].ind);
    expect(new Set(l.map((x) => x.ind)).size).toBe(4);
  });
});
