import { atRest, sceneBounds, type Bounds, type Scene } from "@keyform/core";
import { compileToLottie, type LottieJSON } from "@keyform/lottie";
import { importSvg, type FontSet } from "@keyform/svg";

type Json = Record<string, unknown>;

const CELL = [150, 112] as const;
const COLUMNS = 7;
const LABEL = 20;
const GAP = 8;
/** More than this and nobody can read it. The biggest are kept. */
const MOST_PARTS = 48;
export const PARTS_BACKDROP = "#8a8f98";

export interface PartsSheet {
  lottie: LottieJSON;
  width: number;
  /** Layers in the picture, bottom to top. */
  shown: string[];
  /** Layers that are too small to be among them. */
  left: string[];
}

/**
 * A picture of every part up close, with its id under it and the rest faded, so that
 * "the needle" can be matched to "dark-blue-14". Parts are drawn where they land,
 * whatever the animation does. Pictures must be embedded already.
 */
export function partsSheet(moving: Scene, fonts: FontSet): PartsSheet {
  const scene = atRest(moving);
  const masks = new Set(scene.layers.flatMap((l) => (l.type !== "null" && l.mask ? [l.mask.layer] : [])));
  const all = scene.layers.flatMap((layer) => {
    const box = layer.type === "null" || layer.hidden || masks.has(layer.id) ? undefined : sceneBounds(layer, scene);
    return box ? [{ id: layer.id, box }] : [];
  });
  if (!all.length) throw new Error("There are no layers to show yet.");
  const area = (p: (typeof all)[number]) => p.box.width * p.box.height;
  const kept = new Set([...all].sort((a, b) => area(b) - area(a)).slice(0, MOST_PARTS));
  const parts = all.filter((p) => kept.has(p));

  const [w, h] = scene.size;
  const [cw, ch] = CELL;
  const columns = Math.min(COLUMNS, parts.length + 1);
  const width = columns * (cw + GAP) + GAP;
  const height = Math.ceil((parts.length + 1) / columns) * (ch + LABEL + GAP) + GAP;

  const assets: Json[] = [];
  const pictures = new Map<unknown, string>();
  /** Keep a scene as something to draw several times. Each picture in it is stored once. */
  const keep = (id: string, source: Scene): string => {
    const { layers, assets: own } = compileToLottie(source) as unknown as { layers: Json[]; assets: Json[] };
    const renamed = new Map<unknown, string>();
    for (const asset of own) {
      let name = pictures.get(asset.p);
      if (!name) {
        name = `picture_${pictures.size}`;
        pictures.set(asset.p, name);
        assets.push({ ...asset, id: name });
      }
      renamed.set(asset.id, name);
    }
    assets.push({ id, layers: layers.filter((l) => !l.hd).map((l) => (l.refId === undefined ? l : { ...l, refId: renamed.get(l.refId) })) });
    return id;
  };

  // Each part once, then put together from those: a drawing can have thousands of points.
  const parents = new Set(scene.layers.map((l) => l.parent));
  const helpers = new Set(scene.layers.filter((l) => l.type === "null" || masks.has(l.id) || parents.has(l.id)).map((l) => l.id));
  all.forEach(({ id }, i) => {
    const layers = scene.layers.filter((l) => l.id === id || helpers.has(l.id)).map((l) => (l.id === id || l.type === "null" || masks.has(l.id) ? l : { ...l, hidden: true }));
    keep(`part_${i}`, { ...scene, layers });
  });
  /** The parts that touch this area, as they are together. */
  const around = (id: string, area: Bounds): string => {
    const near = all.flatMap(({ box: b }, i) => (b.x < area.x + area.width && b.x + b.width > area.x && b.y < area.y + area.height && b.y + b.height > area.y ? [i] : []));
    assets.push({ id, layers: near.reverse().map((i, n) => draw(n + 1, `part_${i}`, [w, h], [0, 0], 100, 100)) });
    return id;
  };
  const names: string[] = [];
  const cells: Json[] = [];
  const cell = (name: string, crop: Bounds, content: [string, number][]) => {
    const i = cells.length;
    const x = GAP + (i % columns) * (cw + GAP);
    const y = GAP + Math.floor(i / columns) * (ch + LABEL + GAP);
    const k = Math.min(cw / crop.width, ch / crop.height);
    const at = [(cw - crop.width * k) / 2 - crop.x * k, (ch - crop.height * k) / 2 - crop.y * k];
    // The first layer is drawn on top.
    assets.push({ id: `cell_${i}`, layers: content.map(([ref, opacity], n) => draw(n + 1, ref, [w, h], at, k * 100, opacity)) });
    cells.push(draw(i + 1, `cell_${i}`, [cw, ch], [x, y], 100, 100));
    // Long names get smaller letters, so they still fit.
    const size = Math.min(13, (cw - 4) / (name.length * 0.62));
    names.push(`<text x="${x + 2}" y="${y + ch + 14}" font-size="${size.toFixed(2)}" font-family="Inter" fill="#ffffff">${name}</text>`);
  };

  const canvas = { x: 0, y: 0, width: w, height: h };
  cell("(everything)", canvas, [[around("whole", canvas), 100]]);
  parts.forEach((part, i) => {
    const { id, box } = part;
    // Some of what's around it, to see where it belongs. Tiny parts get more.
    const room = Math.max(box.width, box.height, Math.max(w, h) * 0.08) * 0.35;
    const crop = { x: box.x - room, y: box.y - room, width: box.width + room * 2, height: box.height + room * 2 };
    // The cell is often wider or taller than the crop, and shows more.
    const k = Math.min(cw / crop.width, ch / crop.height);
    const [extraX, extraY] = [(cw / k - crop.width) / 2, (ch / k - crop.height) / 2];
    const seen = { x: crop.x - extraX, y: crop.y - extraY, width: cw / k, height: ch / k };
    cell(id, crop, [
      [`part_${all.indexOf(part)}`, 100],
      [around(`around_${i}`, seen), 22],
    ]);
  });

  const labels = compileToLottie(importSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${names.join("")}</svg>`, { fonts }).scene) as unknown as { layers: Json[] };
  assets.push({ id: "labels", layers: labels.layers });
  const lottie = {
    v: "5.7.0",
    nm: "Parts",
    fr: 60,
    ip: 0,
    op: 60,
    w: width,
    h: height,
    ddd: 0,
    assets,
    markers: [],
    layers: [draw(cells.length + 1, "labels", [width, height], [0, 0], 100, 100), ...cells],
  } as unknown as LottieJSON;
  return { lottie, width, shown: parts.map((p) => p.id), left: all.filter((p) => !kept.has(p)).map((p) => p.id) };
}

/** A layer that draws something kept under `refId`, cut off at its own edges. */
function draw(ind: number, refId: string, [w, h]: readonly [number, number], [x, y]: number[], scale: number, opacity: number): Json {
  const still = (k: unknown) => ({ a: 0, k });
  return {
    ty: 0,
    ind,
    nm: refId,
    refId,
    w,
    h,
    ddd: 0,
    sr: 1,
    st: 0,
    ip: 0,
    op: 60,
    bm: 0,
    ao: 0,
    ks: { a: still([0, 0, 0]), p: still([x, y, 0]), s: still([scale, scale, 100]), r: still(0), o: still(opacity) },
  };
}
