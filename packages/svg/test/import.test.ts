import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyPreset, layerBounds, toDataUri, type Layer } from "@keyform/core";
import { encodePng } from "@keyform/image/node";
import { loadFonts } from "../src/node.js";
import { importSvg } from "../src/index.js";

const svg = (body: string, attrs = 'viewBox="0 0 100 100"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const shape = (l: Layer) => l as Extract<Layer, { type: "shape" }>;
const one = (body: string, opts = {}) => shape(importSvg(svg(body), opts).scene.layers[0]!);

describe("importSvg", () => {
  it("sizes the scene from the viewBox, or from width and height", () => {
    expect(importSvg(svg('<rect width="10" height="10"/>', 'viewBox="0 0 200 50"')).scene.size).toEqual([200, 50]);
    expect(importSvg(svg('<rect width="10" height="10"/>', 'width="64px" height="32"')).scene.size).toEqual([64, 32]);
    expect(importSvg(svg('<rect width="10" height="10"/>', 'viewBox="0 0 200 50"'), { width: 400 }).scene.size).toEqual([400, 100]);
  });

  it("scales and offsets geometry into scene pixels", () => {
    const { scene } = importSvg(svg('<rect x="10" y="10" width="20" height="20"/>', 'viewBox="10 10 50 50"'), { width: 100 });
    expect(layerBounds(scene.layers[0]!)).toEqual({ x: 0, y: 0, width: 40, height: 40 });
  });

  it("converts every basic shape", () => {
    const { scene } = importSvg(
      svg(`
        <rect x="0" y="0" width="20" height="10" rx="3"/>
        <circle cx="50" cy="50" r="10"/>
        <ellipse cx="50" cy="50" rx="10" ry="5"/>
        <polygon points="0,0 10,0 5,8"/>
        <polyline points="0 0 10 10 20 0" stroke="#000"/>
        <line x1="0" y1="0" x2="10" y2="10" stroke="#000"/>
        <path d="M0 0 Q 5 10 10 0"/>`),
    );
    expect(scene.layers.map((l) => l.id)).toEqual(["rect-1", "circle-1", "ellipse-1", "polygon-1", "polyline-1", "line-1", "path-1"]);
    expect(layerBounds(scene.layers[1]!)).toEqual({ x: 40, y: 40, width: 20, height: 20 });
    // Lines and polylines are never filled.
    expect(shape(scene.layers[4]!).fill).toBeUndefined();
    expect(shape(scene.layers[5]!).stroke?.color).toBe("#000000");
  });

  it("bakes transforms into geometry and scales stroke widths", () => {
    const l = one('<g transform="translate(10 0) scale(2)"><rect width="10" height="10" stroke="red" stroke-width="3"/></g>');
    expect(layerBounds(l)).toEqual({ x: 10, y: 0, width: 20, height: 20 });
    expect(l.stroke?.width).toBe(6);
    expect(l.transform).toBeUndefined();
  });

  it("turns groups with an id into parent layers", () => {
    const { scene } = importSvg(svg('<g id="logo"><g id="inner"><circle r="5" cx="5" cy="5"/></g><rect width="5" height="5"/></g><g><rect width="1" height="1"/></g>'));
    expect(scene.layers.map((l) => [l.id, l.type, l.parent])).toEqual([
      ["logo", "null", undefined],
      ["inner", "null", "logo"],
      ["circle-1", "shape", "inner"],
      ["rect-1", "shape", "logo"],
      ["rect-2", "shape", undefined],
    ]);
  });

  it("drops groups with nothing visible", () => {
    const { scene } = importSvg(svg('<g id="empty"><rect width="0" height="5"/></g><rect width="5" height="5"/>'));
    expect(scene.layers.map((l) => l.id)).toEqual(["rect-1"]);
  });

  it("applies styles: attributes < classes < inline, inherited from groups", () => {
    const { scene } = importSvg(
      svg(`<style>.a { fill: #ff0000; stroke: blue } .b { stroke-width: 4 }</style>
        <g fill="#00ff00" stroke-linecap="round">
          <rect id="plain" width="5" height="5"/>
          <rect id="classy" class="a b" width="5" height="5" fill="#000"/>
          <rect id="inline" class="a" style="fill: rgb(0, 0, 255); stroke: none" width="5" height="5"/>
        </g>`),
    );
    const [plain, classy, inline] = scene.layers.map(shape);
    expect(plain!.fill?.color).toBe("#00ff00");
    expect(classy!.fill?.color).toBe("#ff0000");
    expect(classy!.stroke).toMatchObject({ color: "#0000ff", width: 4, cap: "round" });
    expect(inline!.fill?.color).toBe("#0000ff");
    expect(inline!.stroke).toBeUndefined();
  });

  it("understands color formats and opacity", () => {
    expect(one('<rect width="5" height="5" fill="hsl(120, 100%, 50%)"/>').fill?.color).toBe("#00ff00");
    expect(one('<rect width="5" height="5" fill="rebeccapurple"/>').fill?.color).toBe("#663399");
    expect(one('<rect width="5" height="5" fill="#abc"/>').fill?.color).toBe("#aabbcc");
    expect(one('<rect width="5" height="5" fill="currentColor"/>', { currentColor: "#123456" }).fill?.color).toBe("#123456");
    expect(one('<g opacity="0.5"><rect width="5" height="5" fill-opacity="0.5"/></g>').fill?.opacity).toBe(25);
    expect(one('<rect width="5" height="5" fill="none" stroke="#000"/>').fill).toBeUndefined();
  });

  it("keeps evenodd fills", () => {
    expect(one('<path d="M0 0H10V10H0Z" fill-rule="evenodd"/>').fill?.rule).toBe("evenodd");
  });

  it("warns about what it can't import, and skips hidden shapes", () => {
    const { scene, warnings } = importSvg(
      svg(`<defs><pattern id="p"/></defs>
        <rect width="5" height="5" fill="url(#p) #ff00ff"/>
        <rect width="5" height="5" fill="url(#nope)" stroke="#000"/>
        <text>Hi</text><image href="x.png"/><foreignObject/><use href="#gone"/>
        <rect width="5" height="5" display="none"/>`),
    );
    expect(scene.layers).toHaveLength(2);
    expect(shape(scene.layers[0]!).fill?.color).toBe("#ff00ff");
    expect(shape(scene.layers[1]!).fill).toBeUndefined();
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/pattern fills/),
        expect.stringMatching(/no gradient "nope"/),
        expect.stringMatching(/text was skipped, because no fonts/),
        expect.stringMatching(/isn't an embedded PNG or JPEG/),
        "<foreignObject> is not supported yet and was skipped",
        expect.stringMatching(/<use> that points at nothing/),
      ]),
    );
  });

  it("keeps transparency written into colors", () => {
    expect(one('<rect width="5" height="5" fill="rgba(255, 0, 0, 0.5)"/>').fill).toEqual({ color: "#ff0000", opacity: 50 });
    expect(one('<rect width="5" height="5" fill="rgb(255 0 0 / 50%)" fill-opacity="0.5"/>').fill?.opacity).toBe(25);
    expect(one('<rect width="5" height="5" fill="none" stroke="#0000ff80"/>').stroke).toMatchObject({ color: "#0000ff", opacity: 50.196 });
    expect(one('<rect width="5" height="5" fill="hsl(-120deg, 100%, 50%)"/>').fill?.color).toBe("#0000ff");
  });

  it("resolves percentages, units and currentColor", () => {
    expect(layerBounds(one('<rect width="100%" height="50%"/>'))).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(importSvg(svg('<rect width="5" height="5"/>', 'width="1in" height="72pt"')).scene.size).toEqual([96, 96]);
    expect(one('<g color="#ff0000"><rect width="5" height="5" fill="currentColor"/></g>').fill?.color).toBe("#ff0000");
  });

  it("reads CSS comments, CDATA and !important", () => {
    const l = one('<style><![CDATA[ /* brand */ .a { fill: red !important } ]]></style><rect class="a" width="5" height="5"/>');
    expect(l.fill?.color).toBe("#ff0000");
  });

  it("places nested svg elements", () => {
    const at = (attrs: string) => layerBounds(one(`<svg x="50" y="50" width="40" height="20" ${attrs}><rect width="10" height="10"/></svg>`));
    expect(at("")).toEqual({ x: 50, y: 50, width: 10, height: 10 });
    // Scaled to fit, and centered.
    expect(at('viewBox="0 0 10 10"')).toEqual({ x: 60, y: 50, width: 20, height: 20 });
    expect(at('viewBox="0 0 10 10" preserveAspectRatio="none"')).toEqual({ x: 50, y: 50, width: 40, height: 20 });
  });

  it("reads tightly packed points, and fills a polyline that asks for it", () => {
    expect(layerBounds(one('<polygon points="10,0 20-5 30,10"/>'))).toEqual({ x: 10, y: -5, width: 20, height: 15 });
    expect(one('<polyline points="0,0 10,0 10,10" fill="red"/>').fill?.color).toBe("#ff0000");
  });

  it("skips paths that draw nothing and warns about broken ones", () => {
    const { scene, warnings } = importSvg(svg('<path d="M5 5Z"/><path d="M0 0L10 10L oops" stroke="#000"/><rect width="5" height="5"/>'));
    expect(scene.layers.map((l) => l.id)).toEqual(["path-1", "rect-1"]);
    expect(warnings).toEqual([expect.stringMatching(/<path> has path data that could not be read/)]);
  });

  it("lets a child of a hidden group be visible, but not of an undisplayed one", () => {
    const rect = '<rect id="v" visibility="visible" width="5" height="5"/>';
    const ids = (g: string) => importSvg(svg(`<g ${g}>${rect}<rect width="1" height="1"/></g><rect id="z" width="1" height="1"/>`)).scene.layers.map((l) => l.id);
    expect(ids('visibility="hidden"')).toEqual(["v", "z"]);
    expect(ids('display="none"')).toEqual(["z"]);
  });

  it("makes safe, unique ids", () => {
    const { scene } = importSvg(svg('<rect id="1 big box" width="5" height="5"/><rect id="1 big box" width="5" height="5"/>'));
    expect(scene.layers.map((l) => l.id)).toEqual(["l-1-big-box", "l-1-big-box-2"]);
  });

  it("explains unusable input", () => {
    expect(() => importSvg("<html></html>")).toThrow(/No <svg>/);
    expect(() => importSvg(svg("<text>only text</text>"))).toThrow(/no shapes/);
    expect(() => importSvg(svg('<rect width="5" height="5"/>', ""))).toThrow(/viewBox/);
  });

  it("imports the example logo, ready for presets", () => {
    const { scene, warnings } = importSvg(readFileSync(new URL("../../../examples/logo.svg", import.meta.url), "utf8"));
    expect(warnings).toEqual(["text was skipped, because no fonts were given to draw it with"]);
    expect(scene.layers.map((l) => l.id)).toEqual(["mark", "rect-1", "k-stem", "k-arms", "dot", "wordmark", "bar1", "bar2"]);
    // A group pops in around the center of its children: the mark is the 80x80 square at (20, 20).
    const popped = applyPreset(scene, { preset: "pop-in", layers: "mark" });
    expect(popped.layers[0]!.transform?.anchor).toEqual([60, 60]);
  });
});

describe("gradients", () => {
  const stops = '<stop offset="0" stop-color="red"/><stop offset="100%" stop-color="blue" stop-opacity="0.5"/>';
  const gradient = (def: string, target = '<rect x="10" y="20" width="40" height="20" fill="url(#g)"/>') => one(`<defs>${def}</defs>${target}`).fill;

  it("measures them in the shape's box", () => {
    expect(gradient(`<linearGradient id="g">${stops}</linearGradient>`)).toEqual({
      gradient: { type: "linear", from: [10, 20], to: [50, 20], stops: [{ at: 0, color: "#ff0000" }, { at: 100, color: "#0000ff80" }] },
    });
  });

  it("keeps the bands of color parallel when the box stretches them", () => {
    // Corner to corner of a 2:1 box. The bands run along the other diagonal, so the line can't.
    const g = gradient(`<linearGradient id="g" x2="1" y2="1">${stops}</linearGradient>`)!.gradient!;
    expect(g.from).toEqual([10, 20]);
    expect(g.to).toEqual([26, 52]);
  });

  it("reads user units, transforms, and stops from another gradient", () => {
    const defs = `<linearGradient id="a">${stops}</linearGradient>
      <radialGradient id="g" href="#a" gradientUnits="userSpaceOnUse" cx="5" cy="5" r="10" gradientTransform="translate(10 0) scale(2)"/>`;
    expect(gradient(defs)!.gradient).toMatchObject({ type: "radial", from: [20, 10], to: [40, 10], stops: [{ at: 0 }, { at: 100 }] });
  });

  it("uses a plain color where a gradient can't be drawn", () => {
    expect(gradient('<linearGradient id="g"><stop stop-color="red"/></linearGradient>')).toEqual({ color: "#ff0000" });
    expect(gradient(`<linearGradient id="g" x2="0">${stops}</linearGradient>`)).toEqual({ color: "#0000ff", opacity: 50 });
    expect(gradient('<linearGradient id="g"/>', '<rect width="9" height="9" fill="url(#g)" stroke="red"/>')).toBeUndefined();
  });
});

describe("dashes", () => {
  it("scales them with the shape", () => {
    const l = one('<g transform="scale(2)" stroke="red" stroke-dasharray="3, 1" stroke-dashoffset="2"><path d="M0 0H20"/></g>');
    expect(l.stroke).toMatchObject({ dash: [6, 2], dashOffset: 4 });
    expect(one('<path d="M0 0H20" stroke="red" stroke-dasharray="none"/>').stroke).not.toHaveProperty("dash");
  });
});

describe("clip paths and masks", () => {
  const layers = (body: string) => importSvg(svg(body)).scene.layers;
  const circle = '<clipPath id="c"><circle cx="50" cy="50" r="20"/></clipPath>';

  it("cuts a group with one mask layer that stays put", () => {
    const [mask, a, b] = layers(`${circle}<g clip-path="url(#c)"><rect id="a" width="50" height="50"/><rect id="b" width="90" height="90"/></g>`);
    expect(mask).toMatchObject({ id: "c", type: "shape" });
    expect(mask).not.toHaveProperty("parent");
    expect([a, b]).toMatchObject([{ id: "a", mask: { layer: "c" } }, { id: "b", mask: { layer: "c" } }]);
  });

  it("moves a shape's own clip path along with it", () => {
    expect(layers(`${circle}<rect id="a" width="50" height="50" clip-path="url(#c)"/>`)).toMatchObject([
      { id: "c", parent: "a" },
      { id: "a", mask: { layer: "c" } },
    ]);
  });

  it("leaves out clip paths that cut nothing, as design tools add", () => {
    const l = layers('<clipPath id="c"><rect width="100" height="100"/></clipPath><g clip-path="url(#c)"><circle id="a" cx="50" cy="50" r="9"/></g>');
    expect(l.map((x) => x.id)).toEqual(["a"]);
    expect(l[0]).not.toHaveProperty("mask");
  });

  it("turns a mask's brightness into opacity", () => {
    const [mask] = layers('<mask id="m"><rect width="50" height="50" fill="#808080"/></mask><rect width="100" height="100" mask="url(#m)"/>');
    expect(shape(mask!).fill).toEqual({ color: "#ffffff", opacity: 50.2 });
  });

  it("cuts dark shapes out of a light mask", () => {
    const [mask] = layers('<mask id="m"><rect width="99" height="99" fill="#fff"/><circle cx="50" cy="50" r="9"/></mask><rect width="100" height="100" mask="url(#m)"/>');
    expect(shape(mask!).fill).toEqual({ color: "#ffffff", rule: "evenodd" });
  });

  it("hides what a clip path or mask hides completely", () => {
    const l = layers('<clipPath id="c"/><mask id="m"><rect width="9" height="9"/></mask><rect clip-path="url(#c)" width="9" height="9"/><rect mask="url(#m)" width="9" height="9"/><rect id="z" width="1" height="1"/>');
    expect(l.map((x) => x.id)).toEqual(["z"]);
  });
});

describe("use and symbol", () => {
  const layers = (body: string) => importSvg(svg(body)).scene.layers;

  it("draws a copy where it's used, in its style", () => {
    const l = layers('<defs><rect id="r" width="10" height="10"/></defs><use href="#r" x="20" y="5" fill="red"/><use xlink:href="#r" transform="scale(2)"/>');
    expect(l.map(layerBounds)).toEqual([{ x: 20, y: 5, width: 10, height: 10 }, { x: 0, y: 0, width: 20, height: 20 }]);
    expect(shape(l[0]!).fill?.color).toBe("#ff0000");
  });

  it("fits a symbol into the size the use gives it", () => {
    const l = layers('<symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol><use href="#s" x="10" y="10" width="40" height="20"/>');
    expect(layerBounds(l[0]!)).toEqual({ x: 20, y: 10, width: 20, height: 20 });
  });

  it("survives loops and explosions", () => {
    const r = importSvg(svg('<g id="a"><rect width="1" height="1"/><use href="#a"/></g>'));
    expect(r.warnings).toContainEqual(expect.stringMatching(/contains itself/));
    const doubled = Array.from({ length: 15 }, (_, i) => `<g id="g${i + 1}"><use href="#g${i}"/><use href="#g${i}"/></g>`).join("");
    expect(() => importSvg(svg(`<defs><rect id="g0" width="1" height="1"/>${doubled}</defs><use href="#g15"/>`))).toThrow(/too many to animate/);
  });
});

describe("text", () => {
  const fonts = loadFonts();
  const text = (body: string) => importSvg(svg(body), { fonts });
  const box = (body: string) => layerBounds(text(body).scene.layers[0]!)!;

  it("becomes shapes, one layer for each look", () => {
    const { scene, warnings } = text('<text id="t" x="10" y="50" font-family="Inter">Hello <tspan fill="red">you</tspan></text>');
    expect(warnings).toEqual([]);
    expect(scene.layers).toMatchObject([
      { id: "t", name: "Hello", fill: { color: "#000000" } },
      { id: "t-2", name: "you", fill: { color: "#ff0000" } },
    ]);
  });

  it("aligns and sizes it", () => {
    const start = box('<text x="50" y="50" font-family="Inter" font-size="10">Hi</text>');
    const middle = box('<text x="50" y="50" font-family="Inter" font-size="10" text-anchor="middle">Hi</text>');
    const end = box('<text x="50" y="50" font-family="Inter" font-size="10" text-anchor="end">Hi</text>');
    expect(middle.x + middle.width / 2).toBeCloseTo(50, 0);
    expect(end.x + end.width).toBeLessThan(50.01);
    expect(start.x).toBeGreaterThan(50);
    expect(box('<text y="50" font-family="Inter" font-size="20">Hi</text>').height).toBeCloseTo(start.height * 2, 1);
  });

  it("says when it had to use another font or skip a character", () => {
    expect(text('<text y="9" font-family="Comic Sans MS">Hi</text>').warnings).toEqual([expect.stringMatching(/"Comic Sans MS" was drawn in Inter/)]);
    expect(text('<text y="9">Hi 漢</text>').warnings).toEqual([expect.stringMatching(/"漢" isn't in any available font/)]);
  });
});

describe("pictures", () => {
  const src = toDataUri(encodePng({ width: 20, height: 10, data: new Uint8ClampedArray(800).fill(255) }));

  it("become image layers, fitted, moved and turned", () => {
    const { scene } = importSvg(svg(`<g transform="translate(50 0) rotate(90)"><image href="${src}" width="40" height="40"/></g>`));
    expect(scene.layers).toMatchObject([{ id: "picture-1", type: "image", src, size: [40, 20], transform: { position: [40, 0], rotation: 90 } }]);
  });
});
