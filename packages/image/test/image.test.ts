import { describe, expect, it } from "vitest";
import { imageInfo } from "@keyform/core";
import { cutBackground, hasTransparency, pictureScene, shrink, splitPicture, upright, type Pixels } from "../src/index.js";
import { decodeImage, encodeJpeg, encodePng, preparePicture } from "../src/node.js";
import { loopArea } from "../src/outline.js";
import { evenTextEdges } from "../src/subpixel.js";

type Rgba = [number, number, number, number];
function draw(width: number, height: number, color: (x: number, y: number) => Rgba): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(color(x, y), (y * width + x) * 4);
  return { width, height, data };
}
const at = (p: Pixels, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
const WHITE: Rgba = [255, 255, 255, 255];
const BLUE: Rgba = [0, 80, 255, 255];
/** A blue ring on white, with white inside it. */
const ring = draw(60, 60, (x, y) => {
  const r = Math.hypot(x - 30, y - 30);
  return r < 20 && r > 10 ? BLUE : WHITE;
});
/** Mark a JPEG as turned, as phones do. */
function withOrientation(jpeg: Uint8Array, orientation: number): Uint8Array {
  const exif = Buffer.from("ffe1002245786966000049492a0008000000010012010300010000000000000000000000", "hex");
  exif[4 + 6 + 8 + 2 + 8] = orientation;
  return Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
}

describe("pixels", () => {
  it("scales down without darkening see-through edges", () => {
    const half = shrink(draw(4, 2, (x) => (x % 2 ? [0, 0, 0, 0] : [255, 0, 0, 255])), 2);
    expect([half.width, half.height]).toEqual([2, 1]);
    expect(at(half, 0, 0)).toEqual([255, 0, 0, 128]);
  });

  it("turns pictures upright", () => {
    const src = draw(3, 2, (x, y) => [x * 10, y * 10, 0, 255]);
    const turned = upright(src, 6); // stored on its side: the top is on the left
    expect([turned.width, turned.height]).toEqual([2, 3]);
    expect(at(turned, 1, 0)).toEqual(at(src, 0, 0));
    expect(at(turned, 0, 2)).toEqual(at(src, 2, 1));
  });

  it("cuts out a plain background, but not the same color inside", () => {
    const { pixels, removed } = cutBackground(ring);
    expect(removed).toBe("#ffffff");
    expect(at(pixels, 0, 0)[3]).toBe(0);
    expect(at(pixels, 30, 30)).toEqual(WHITE);
    expect(hasTransparency(pixels)).toBe(true);
  });

  it("leaves a busy background alone", () => {
    const busy = draw(40, 40, (x, y) => [x * 6, y * 6, 99, 255]);
    expect(cutBackground(busy)).toEqual({ pixels: busy, removed: null });
  });
});

describe("preparePicture", () => {
  it("keeps a file that's fine as it is", () => {
    const png = encodePng(ring);
    expect(preparePicture(png)).toMatchObject({ bytes: png, changed: false, ext: "png", width: 60, height: 60 });
    const jpeg = encodeJpeg(ring);
    expect(preparePicture(jpeg)).toMatchObject({ bytes: jpeg, changed: false, ext: "jpg" });
  });

  it("turns sideways photos upright", () => {
    const sideways = withOrientation(encodeJpeg(draw(40, 20, () => BLUE)), 6);
    expect(imageInfo(sideways)).toMatchObject({ width: 40, height: 20, orientation: 6 });
    const r = preparePicture(sideways);
    expect(r).toMatchObject({ changed: true, width: 20, height: 40, ext: "jpg" });
    expect(imageInfo(r.bytes)).toMatchObject({ width: 20, height: 40, orientation: 1 });
  });

  it("scales big pictures down, and saves photos as JPEG", () => {
    let seed = 1;
    const noise = () => (seed = (seed * 16807) % 2147483647) % 40;
    const r = preparePicture(encodePng(draw(1600, 400, (x, y) => [x / 8 + noise(), y / 2 + noise(), 90 + noise(), 255])));
    expect(r).toMatchObject({ width: 1280, height: 320, ext: "jpg", changed: true });
  });

  it("uses PNG once the background is gone", () => {
    const r = preparePicture(encodeJpeg(ring, 100), { removeBackground: true });
    expect(r).toMatchObject({ ext: "png", changed: true });
    expect(at(decodeImage(r.bytes), 0, 0)[3]).toBe(0);
  });

  it("explains files it can't use", () => {
    expect(() => preparePicture(Buffer.from("GIF89a"))).toThrow(/not a PNG or JPEG/);
    expect(() => preparePicture(encodePng(ring).subarray(0, 60))).toThrow(/damaged/);
    const huge = Buffer.from(encodePng(ring));
    huge.writeUInt32BE(100_000, 16);
    huge.writeUInt32BE(100_000, 20);
    expect(() => preparePicture(huge)).toThrow(/too big \(100000×100000\)/);
  });
});

describe("pictureScene", () => {
  it("shows the picture at a sensible size", () => {
    const picture = (o: object) => pictureScene({ src: "a.png", width: 100, height: 50, ...o }).layers[0];
    expect(picture({ width: 1280, height: 960 })).toMatchObject({ id: "picture", type: "image", size: [640, 480] });
    expect(picture({})).toMatchObject({ size: [100, 50] });
    expect(picture({ drawWidth: 300 })).toMatchObject({ size: [300, 150] });
  });

  it("leaves space around it, unless told not to", () => {
    expect(pictureScene({ src: "a.png", width: 100, height: 50 })).toMatchObject({ size: [116, 66], layers: [{ transform: { position: [8, 8] } }] });
    expect(pictureScene({ src: "a.png", width: 100, height: 50, margin: 20 })).toMatchObject({ size: [140, 90], layers: [{ transform: { position: [20, 20] } }] });
    const filled = pictureScene({ src: "a.png", width: 100, height: 50, margin: 0 });
    expect(filled.size).toEqual([100, 50]);
    expect(filled.layers[0]!.transform).toBeUndefined();
  });
});

describe("evenTextEdges", () => {
  const INK = [23, 21, 43];
  /** Letter-like strokes: a stem, a slanted one, and a ring, as how much of a spot they cover. */
  const strokes = (x: number, y: number) =>
    y > 12 && y < 68 && ((x > 14.3 && x < 22.6) || Math.abs(x - 40 - (y - 40) * 0.3) < 4.2 || Math.abs(Math.hypot(x - 78, y - 40) - 17) < 4.4) ? 1 : 0;
  /** Draw strokes as Windows does: red, green and blue each a third of a pixel apart, and smoothed. `order` -1 is a BGR screen, 0 plain smoothing. */
  const text = (order: number, size = 1) =>
    draw(110 * size, 80 * size, (x, y) => {
      const spot = (c: number) => {
        let sum = 0;
        for (let i = 0; i < 20; i++) for (let j = 0; j < 4; j++) sum += strokes((x + 0.5 + ((c - 1) * order) / 3 + ((i + 0.5) / 20 - 0.5) * (order ? 1.67 : 1)) / size, (y + (j + 0.5) / 4) / size);
        return sum / 80;
      };
      return [0, 1, 2].map((c) => 255 + (INK[c]! - 255) * spot(c)).concat(255) as Rgba;
    });
  /** The most any pixel strays from a mix of white and ink. */
  const stray = ({ data }: Pixels) => {
    let most = 0;
    for (let i = 0; i < data.length; i += 4) {
      const t = [0, 1, 2].map((c) => (255 - data[i + c]!) / (255 - INK[c]!));
      most = Math.max(most, Math.max(...t) - Math.min(...t));
    }
    return most;
  };

  it.each([1, -1])("takes the colored lines off Windows text (stripe order %i)", (order) => {
    expect(stray(text(order))).toBeGreaterThan(0.4);
    expect(stray(evenTextEdges(text(order)))).toBeLessThan(0.2);
  });

  it.each([1, -1])("so each letter is one part, not a letter and its slivers (stripe order %i)", (order) => {
    const { parts } = splitPicture(text(order, 4))!;
    expect(parts.map((p) => p.id)).toEqual(splitPicture(text(0, 4))!.parts.map((p) => p.id));
    expect(parts).toHaveLength(5);
  });

  it("leaves other pictures exactly as they are", () => {
    const outlined = draw(120, 60, (x) => (x % 20 < 8 ? WHITE : x % 20 < 10 ? [230, 120, 20, 255] : x % 20 < 18 ? [10, 10, 10, 255] : [230, 120, 20, 255]));
    // Black and white meet with a blue line in between, always on the same side.
    const oneSided = draw(120, 60, (x) => (x % 40 < 20 ? WHITE : x % 40 < 22 ? [40, 120, 240, 255] : [10, 10, 10, 255]));
    for (const p of [ring, text(0), outlined, oneSided]) expect(evenTextEdges(p)).toBe(p);
  });
});

describe("splitPicture", () => {
  it("copes with pictures of a pixel or two", () => {
    for (const [width, height] of [[1, 1], [2, 1], [1, 2], [3, 2]] as const) {
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      expect(() => splitPicture({ width, height, data }, { force: true }), `${width}×${height}`).not.toThrow();
    }
  });

  /** Draw with soft edges, as real pictures have. */
  const soft = (w: number, h: number, back: Rgba, shapes: { inside: (x: number, y: number) => boolean; color: (x: number, y: number) => Rgba }[]) =>
    draw(w, h, (x, y) => {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < 16; i++) {
        const [u, v] = [x + ((i % 4) + 0.5) / 4, y + ((i >> 2) + 0.5) / 4];
        const c = shapes.findLast((s) => s.inside(u, v))?.color(u, v) ?? back;
        c.forEach((n, k) => (sum[k]! += n / 16));
      }
      return sum as Rgba;
    });
  const circle = (cx: number, cy: number, r: number) => (x: number, y: number) => Math.hypot(x - cx, y - cy) < r;
  const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x > x0 && x < x1 && y > y0 && y < y1;
  const flat = (...c: number[]) => () => [...c, 255] as Rgba;
  const badge = soft(200, 160, WHITE, [
    { inside: box(20, 20, 140, 140), color: flat(0, 80, 255) },
    { inside: circle(80, 80, 30), color: flat(255, 200, 0) },
    { inside: circle(170, 80, 14), color: flat(220, 30, 60) },
  ]);

  it("makes one clean shape for each thing in the picture", () => {
    const r = splitPicture(badge)!;
    expect(r.parts.map((p) => [p.id, p.kind])).toEqual([["background", "shape"], ["blue-1", "shape"], ["yellow-1", "shape"], ["red-1", "shape"]]);
    expect(r).toMatchObject({ width: 200, height: 160, margin: 0, removedBackground: null });
    // Circles are circles, and squares have four straight sides.
    expect(r.svg).toMatch(/id="yellow-1" fill="#ffc800" d="M110 80A30 30 0 1 0 50 80A30 30/);
    expect(r.svg.match(/id="blue-1"[^>]* d="([^"]+)"/)![1]).toMatch(/^M[\d. ]+(L[\d. ]+){4}Z$/);
  });

  it("draws round corners and pills with true arcs", () => {
    const rounded = (x0: number, y0: number, x1: number, y1: number, r: number) => (x: number, y: number) =>
      Math.hypot(Math.max(x0 + r - x, 0, x - x1 + r), Math.max(y0 + r - y, 0, y - y1 + r)) < r;
    const r = splitPicture(soft(300, 220, WHITE, [
      { inside: rounded(20, 20, 280, 130, 30), color: flat(0, 80, 255) },
      { inside: rounded(60, 160, 240, 200, 20), color: flat(230, 40, 60) },
    ]))!;
    for (const [id, arcs, radius] of [["blue-1", 4, 30], ["red-1", 2, 20]] as const) {
      const d = r.svg.match(new RegExp(`id="${id}"[^>]* d="([^"]+)"`))![1]!;
      expect(d).not.toContain("C");
      const radii = [...d.matchAll(/A([\d.]+)/g)].map((m) => Number(m[1]));
      expect(radii).toHaveLength(arcs);
      for (const n of radii) expect(Math.abs(n - radius)).toBeLessThan(1);
    }
  });

  it("finds the same parts in a JPEG", () => {
    const jpeg = decodeImage(encodeJpeg(badge, 70));
    expect(splitPicture(jpeg)!.parts.map((p) => p.id)).toEqual(["background", "blue-1", "yellow-1", "red-1"]);
  });

  it("leaves out a plain background when asked, with room to move", () => {
    const r = splitPicture(badge, { removeBackground: true })!;
    expect(r.removedBackground).toBe("#ffffff");
    expect(r.parts.map((p) => p.id)).toEqual(["blue-1", "yellow-1", "red-1"]);
    expect(r.margin).toBe(16);
    expect(r.svg).toContain('viewBox="-16 -16 232 192"');
  });

  it("keeps small dots in a JPEG, as parts", () => {
    const sky = soft(400, 300, [30, 40, 120, 255], [
      { inside: circle(280, 150, 60), color: flat(250, 220, 140) },
      ...[[60, 60, 4], [120, 200, 3.5], [170, 90, 5]].map(([x, y, r]) => ({ inside: circle(x!, y!, r!), color: flat(255, 255, 255) })),
    ]);
    const r = splitPicture(decodeImage(encodeJpeg(sky, 70)))!;
    expect(r.parts.every((p) => p.kind === "shape")).toBe(true);
    expect(r.parts.filter((p) => p.id.startsWith("white")).length).toBe(3);
  });

  it("keeps the hole in a letter open", () => {
    const o = soft(300, 200, WHITE, [
      { inside: (x, y) => circle(150, 100, 20)(x, y) && !circle(150, 100, 9)(x, y), color: flat(20, 30, 60) },
    ]);
    const r = splitPicture(o, { removeBackground: true })!;
    expect(r.parts).toHaveLength(1);
    expect(r.svg.match(/A/g)!.length).toBe(4); // an outer and an inner circle
    // Drawn in opposite directions. In the same one, the hole would be filled in.
    const ways = [...r.svg.matchAll(/A[\d.]+ [\d.]+ 0 1 ([01])/g)].map((m) => m[1]);
    expect(ways[0]).toBe(ways[1]);
    expect(ways[2]).toBe(ways[3]);
    expect(ways[0]).not.toBe(ways[2]);
  });

  it("keeps a hole open when only the hole or only the outside is round", () => {
    // Which way around a shape is drawn: arcs say so themselves, for the rest the corners do.
    const way = (d: string) => {
      const arc = d.match(/A[\d.]+ [\d.]+ 0 1 ([01])/);
      if (arc) return arc[1] === "1";
      return loopArea([...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])) > 0;
    };
    const square = (r: number) => box(150 - r, 100 - r, 150 + r, 100 + r);
    for (const [outside, hole] of [[circle(150, 100, 20), square(8)], [square(20), circle(150, 100, 9)]] as const) {
      const r = splitPicture(soft(300, 200, WHITE, [{ inside: (x, y) => outside(x, y) && !hole(x, y), color: flat(20, 30, 60) }]), { removeBackground: true })!;
      const loops = r.svg.match(/M[^MZ]*Z/g)!;
      expect(loops).toHaveLength(2);
      expect(way(loops[0]!)).not.toBe(way(loops[1]!));
    }
  });

  it.each([
    ["round", 52, 52, 16, 16],
    ["oval", 80, 52, 30, 16],
  ])("keeps the hole in a ring, %s", (_, rx, ry, holeX, holeY) => {
    const oval = (a: number, b: number) => (x: number, y: number) => Math.hypot((x - 500) / a, (y - 500) / b) < 1;
    const cream: Rgba = [250, 243, 224, 255];
    const picture = soft(1000, 1000, cream, [{ inside: (x, y) => oval(rx, ry)(x, y) && !oval(holeX, holeY)(x, y), color: flat(20, 30, 60) }]);
    const r = splitPicture(decodeImage(encodePng(picture)))!;
    expect(r.parts).toHaveLength(2);
    expect(r.svg).not.toContain("fill-rule"); // so loops wound the same way would fill the hole
    const d = r.svg.match(new RegExp(`id="${r.parts[1]!.id}"[^>]* d="([^"]+)"`))![1]!;
    // Two loops, each two halves of an ellipse: the outside counter-clockwise, like all outsides, the hole the other way.
    const loops = d.match(/M[^Z]+Z/g)!.map((loop) => [...loop.matchAll(/A([\d.]+) ([\d.]+) 0 1 ([01])/g)].map((m) => m.slice(1).map(Number)));
    const sizes = [[rx, ry, 0], [holeX, holeY, 1]] as const;
    expect(loops).toHaveLength(2);
    loops.sort((a, b) => b[0]![0]! - a[0]![0]!).forEach((halves, i) => {
      expect(halves).toHaveLength(2);
      for (const [a, b, sweep] of halves) {
        expect(Math.abs(a! - sizes[i]![0])).toBeLessThan(0.5);
        expect(Math.abs(b! - sizes[i]![1])).toBeLessThan(0.5);
        expect(sweep).toBe(sizes[i]![2]);
      }
    });
  });

  describe("keeps the ends of letter strokes sharp, also in a JPEG", () => {
    const INK = flat(13, 24, 41);
    const one = (inside: (x: number, y: number) => boolean) => {
      const jpeg = decodeImage(encodeJpeg(soft(160, 160, WHITE, [{ inside, color: INK }]), 82));
      const d = splitPicture(jpeg)!.svg.match(/<path id="[^"]*-1"[^>]* d="([^"]+)"/)![1]!;
      return { d, points: [...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const) };
    };
    const near = (points: (readonly [number, number])[], x: number, y: number) => Math.min(...points.map((p) => Math.hypot(p[0] - x, p[1] - y)));

    it("a thin bar is a rectangle, not an oval", () => {
      const { d, points } = one(box(77, 30, 83, 130));
      expect(d).not.toMatch(/[AC]/);
      expect(points.length).toBeLessThanOrEqual(5);
      for (const [x, y] of [[77, 30], [83, 30], [83, 130], [77, 130]] as const) expect(near(points, x, y)).toBeLessThan(0.5);
    });

    it("a letter with slanted strokes has only straight sides", () => {
      // An "A" without its bar: two legs, cut off flat.
      const leg = (x: number, y: number, dir: number) => Math.abs(x - (80 + (dir * (y - 30)) / 3)) < 4;
      const { d, points } = one((x, y) => y > 30 && y < 130 && (leg(x, y, 1) || leg(x, y, -1)));
      expect(d).not.toMatch(/[AC]/);
      for (const x of [80 - 100 / 3 - 4, 80 - 100 / 3 + 4, 80 + 100 / 3 - 4, 80 + 100 / 3 + 4]) expect(near(points, x, 130)).toBeLessThan(0.8);
    });

    it("thin strokes never end in a spike, wherever they fall on the pixels", () => {
      // Where each piece of the outline starts and ends, curves and arcs included.
      const reached = (d: string) => [...d.matchAll(/([-\d.]+) ([-\d.]+)(?=[A-Z])/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
      for (const [w, o] of [[3, 0.75], [3.5, 0.75], [4, 0.25], [4.5, 0.25]] as const) {
        const bar = one(box(77 + o, 30 + o, 77 + o + w, 130 + o)).d;
        for (const x of [77 + o, 77 + o + w]) for (const y of [30 + o, 130 + o]) expect(near(reached(bar), x, y), `bar ${w} at ${o}`).toBeLessThan(2);

        const top = box(30 + o, 40 + o, 130 + o, 40 + o + w);
        const stem = box(80 + o - w / 2, 42, 80 + o + w / 2, 140 + o);
        const tee = one((x, y) => top(x, y) || stem(x, y)).d;
        for (const x of [30 + o, 130 + o]) for (const y of [40 + o, 40 + o + w]) expect(near(reached(tee), x, y), `T ${w} at ${o}`).toBeLessThan(2);
      }
    });

    it("a thin line with round ends keeps its width", () => {
      const line = (x: number, y: number) => {
        const t = Math.max(0, Math.min(1, ((x - 30) * 100 + (y - 40) * 70) / (100 * 100 + 70 * 70)));
        return Math.hypot(x - 30 - 100 * t, y - 40 - 70 * t) < 3;
      };
      const { d } = one(line);
      const radii = [...d.matchAll(/A([\d.]+)/g)].map((m) => Number(m[1]));
      expect(radii).toHaveLength(2);
      for (const r of radii) expect(Math.abs(r - 3)).toBeLessThan(0.3);
    });
  });

  it("redraws gradients as gradients", () => {
    const r = splitPicture(soft(200, 200, WHITE, [{ inside: box(30, 30, 170, 170), color: (x) => [255 - x, 60, x, 255] }]))!;
    expect(r.parts.map((p) => p.kind)).toEqual(["shape", "shape"]);
    expect(r.svg).toMatch(/<linearGradient[^>]*><stop/);
  });

  it("handles see-through pictures", () => {
    const r = splitPicture(soft(120, 120, [0, 0, 0, 0], [{ inside: circle(60, 60, 40), color: flat(0, 160, 80) }]))!;
    expect(r.parts).toMatchObject([{ kind: "shape", color: "#00a050" }]);
  });

  it("cuts out areas whose details can't be redrawn", () => {
    const line = (x: number, y: number) => Math.abs(y - 100 - 12 * Math.sin(x / 9)) < 0.8 && x > 60 && x < 140;
    const r = splitPicture(soft(200, 200, WHITE, [{ inside: circle(100, 100, 80), color: flat(240, 200, 170) }, { inside: line, color: flat(60, 30, 20) }]), { parts: 2 })!;
    expect(r.parts.map((p) => p.kind)).toEqual(["shape", "picture"]);
    expect(r.svg).toContain("data:image/png;base64,");
  });

  it("leaves no holes in a background, also far behind other parts", () => {
    // Soft light that no gradient matches, so the background is a picture.
    const back = (x: number, y: number) => 150 + 40 * Math.sin(x / 45) * Math.cos(y / 38) + 25 * Math.sin((x + y) / 60);
    const pic = draw(240, 200, (x, y) => (circle(120, 100, 80)(x, y) ? [20, 60, 200, 255] : [back(x, y), back(x, y) * 0.9, 120, 255]));
    const r = splitPicture(pic, { force: true })!;
    expect(r.parts[0]).toMatchObject({ id: "background", kind: "picture" });
    const png = r.svg.match(/id="background"[^>]*href="data:image\/png;base64,([^"]+)"/)![1]!;
    const { data, width, height } = decodeImage(Buffer.from(png, "base64"));
    expect([width, height]).toEqual([240, 200]);
    expect(data.filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
  });

  it("leaves photos whole", () => {
    // Light and texture at every size, as in a photo.
    const rand = (x: number, y: number, k: number) => (Math.abs(Math.sin(x * 12.9898 + y * 78.233 + k) * 43758.5453) % 1) - 0.5;
    const blobs = (x: number, y: number, size: number) => {
      const [i, j, u, v] = [Math.floor(x / size), Math.floor(y / size), (x % size) / size, (y % size) / size];
      return (rand(i, j, size) * (1 - u) + rand(i + 1, j, size) * u) * (1 - v) + (rand(i, j + 1, size) * (1 - u) + rand(i + 1, j + 1, size) * u) * v;
    };
    const photo = draw(160, 120, (x, y) => {
      const light = [40, 17, 8, 4].reduce((sum, size) => sum + blobs(x, y, size) * 110, 120);
      return [light, light * 0.9 + 10, light * 0.7 + 20, 255];
    });
    expect(splitPicture(photo)).toBeNull();
    expect(splitPicture(photo, { force: true })).not.toBeNull();
  });
});
