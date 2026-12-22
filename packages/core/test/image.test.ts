import { describe, expect, it } from "vitest";
import { applyOps, embedImages, fromDataUri, imageInfo, imageProblem, layerBounds, parseScene, shortenImages, toDataUri, validateScene } from "../src/index.js";

// A 1x1 PNG.
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const bytes = fromDataUri(PIXEL);
const box = (extra: Record<string, unknown> = {}) => ({ id: "box", type: "shape", shapes: [{ type: "rect", center: [5, 5], size: [4, 4] }], fill: { color: "#000" }, ...extra });
const picture = (extra: Record<string, unknown> = {}) => ({ id: "pic", type: "image", src: "cat.png", size: [10, 20], ...extra });
const scene = (layers: unknown[]) => ({ keyform: 1, size: [100, 100], duration: 1, layers });
const issues = (layers: unknown[]) => validateScene(scene(layers)).issues.map((i) => `${i.path}: ${i.message}`);

describe("image layers", () => {
  it("accept files and embedded pictures, and nothing else", () => {
    for (const src of ["cat.png", "../img/Cat.JPG", PIXEL]) expect(imageProblem(src)).toBeUndefined();
    expect(imageProblem("https://example.com/cat.png")).toMatch(/web addresses/);
    expect(imageProblem("cat.webp")).toMatch(/must be a \.png or \.jpg/);
    expect(imageProblem("data:image/svg+xml;base64,AAAA")).toMatch(/PNG or JPEG/);
    expect(imageProblem("data:image/jpeg;base64,iVBORw0KGgo")).toMatch(/isn't a JPEG/);
    expect(issues([picture({ src: "cat.gif" })])[0]).toMatch(/^layers\[0\]\.src/);
  });

  it("start at the layer's origin", () => {
    expect(layerBounds(parseScene(scene([picture()])).layers[0]!)).toEqual({ x: 0, y: 0, width: 10, height: 20 });
  });

  it("read and write pictures as data URIs", () => {
    expect(imageInfo(bytes)).toEqual({ format: "png", width: 1, height: 1, orientation: 1 });
    expect(toDataUri(bytes)).toBe(PIXEL);
    expect(imageInfo(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(imageInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xe1]))).toBeUndefined();
  });

  it("embed each file once", async () => {
    const loads: string[] = [];
    const out = await embedImages(parseScene(scene([picture(), picture({ id: "again" }), box()])), async (src) => (loads.push(src), bytes));
    expect(loads).toEqual(["cat.png"]);
    expect(out.layers.map((l) => l.type === "image" && l.src)).toEqual([PIXEL, PIXEL, false]);
    await expect(embedImages(parseScene(scene([picture()])), async () => new Uint8Array(9))).rejects.toThrow(/"cat\.png" is not a PNG or JPEG/);
  });

  it("can be shown without their data, and put back", () => {
    const full = scene([picture({ src: PIXEL }), box()]);
    const { scene: short, restore } = shortenImages(full);
    expect(JSON.stringify(short)).toMatch(/"embedded-picture-\w+ \(0 KB\)"/);
    expect(restore(short)).toEqual(full);
  });
});

describe("gradients and dashes", () => {
  const gradient = { type: "linear", from: [0, 0], to: [10, 0], stops: [{ at: 0, color: "#fff" }, { at: 100, color: "#000" }] };

  it("take the place of a color", () => {
    expect(issues([box({ fill: { gradient } })])).toEqual([]);
    expect(issues([box({ fill: { gradient, color: "#fff" } })])[0]).toMatch(/^layers\[0\]\.fill/);
    expect(issues([box({ fill: {} })])[0]).toMatch(/^layers\[0\]\.fill/);
    expect(issues([box({ fill: { gradient: { ...gradient, stops: gradient.stops.toReversed() } } })])[0]).toMatch(/stops/);
  });

  it("need dashes that draw something", () => {
    const stroke = { color: "#000", width: 2 };
    expect(issues([box({ stroke: { ...stroke, dash: [4, 2], dashOffset: [{ t: 0, v: 0 }, { t: 1, v: 6 }] } })])).toEqual([]);
    expect(issues([box({ stroke: { ...stroke, dash: [0, 0] } })])[0]).toMatch(/dash/);
  });
});

describe("masks", () => {
  it("must name another drawing layer", () => {
    expect(issues([box({ id: "m" }), box({ mask: { layer: "m" } })])).toEqual([]);
    expect(issues([box({ mask: { layer: "gone" } })])[0]).toMatch(/mask\.layer: no layer/);
    expect(issues([box({ mask: { layer: "box" } })])[0]).toMatch(/^layers\[0\]\.mask/);
    expect(issues([{ id: "n", type: "null" }, box({ mask: { layer: "n" } })])[0]).toMatch(/^layers\[1\]\.mask/);
  });

  it("follow a renamed layer, and keep it from being removed", () => {
    const s = scene([box({ id: "m" }), box({ mask: { layer: "m" } })]);
    const renamed = applyOps(s, [{ op: "update_layer", id: "m", set: { id: "hole" } }]);
    expect(renamed.ok && renamed.scene.layers[1]).toMatchObject({ mask: { layer: "hole" } });
    expect(applyOps(s, [{ op: "remove_layer", id: "m" }])).toMatchObject({ ok: false });
  });
});
