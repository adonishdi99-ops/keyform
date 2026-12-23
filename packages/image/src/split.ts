import { toDataUri } from "@keyform/core";
import { loopArea, outlines, smoothPath } from "./outline.js";
import { colorAt, findPaint, type Paint, type Rgb } from "./paint.js";
import { shrink, type Pixels } from "./pixels.js";
import { toPng } from "./png.js";
import { findRegions, type Regions } from "./regions.js";
import { evenTextEdges } from "./subpixel.js";

export interface SplitOptions {
  /** Leave out a plain background. Default false. */
  removeBackground?: boolean;
  /** At most this many parts. The smallest join the ones next to them. Default 40. */
  parts?: number;
  /** See-through space on every side, in pixels, for motion. Default: 8% of the longer side, or none if there's a background. */
  margin?: number;
  /** Split it even if it looks like a photo. */
  force?: boolean;
}

export interface PicturePart {
  id: string;
  /** "shape" is redrawn as a vector. "picture" is cut out of the original, for shading too rich to redraw. */
  kind: "shape" | "picture";
  /** Its main color. */
  color: string;
  /** Where it is in the picture: x, y, width, height. */
  box: [number, number, number, number];
}

export interface SplitResult {
  /** SVG with one element for each part, inside <g id="image">, bottom to top. */
  svg: string;
  width: number;
  height: number;
  /** See-through space around the picture, included in the size. */
  margin: number;
  parts: PicturePart[];
  removedBackground: string | null;
}

const MAX_SIDE = 1000;
/** Drawings and graphics are at least 94% smooth color. Photos are 70 to 86%. */
const DESIGNED = 0.9;

/**
 * Take a picture apart into separate, movable parts. Plain colors and gradients
 * are redrawn as sharp vector shapes. Parts with richer shading (glass, photos)
 * are cut out of the picture itself, so they look exactly as they did.
 *
 * Returns null for photos: their pieces would be patches of light and texture, not
 * things. Those are better moved whole.
 */
export function splitPicture(picture: Pixels, opts: SplitOptions = {}): SplitResult | null {
  const src = shrink(evenTextEdges(picture), MAX_SIDE);
  const { width: w, height: h, data } = src;
  const total = w * h;
  const regions = findRegions(premultiplied(src), Math.max(8, total * 4e-5));
  if (!opts.force && smoothness(regions) < DESIGNED) return null;
  let areas = measure(regions, data);
  if (regions.rough) areas = joinPieces(regions, areas, data);
  areas = simplify(regions, areas, data, opts.parts ?? 40);
  if (regions.rough) {
    sharpenLines(regions, areas, data);
    redoEdges(regions, areas, data);
  }

  const shaded = isShaded(areas, total);
  if (!shaded) areas = findDots(regions, areas, data, (opts.parts ?? 40) - areas.length);
  const back = backgroundOf(areas);
  keepDetails(regions, areas, data, shaded ? back : undefined);
  // Among richly shaded parts, a plain gradient looks out of place, and a guess at what's
  // behind the others is better made from real pixels.
  if (shaded) for (const a of areas) if (a !== back && a.paint && a.paint.type !== "flat") a.paint = null;

  // See-through areas aren't parts.
  const clear = new Set(areas.filter((a) => a.alpha < 20).map((a) => a.id));
  let removed: string | null = null;
  if (back && !clear.has(back.id) && opts.removeBackground && back.paint?.type === "flat") {
    removed = hex(back.color);
    clear.add(back.id);
  }
  // The inside of an "o" shows what's behind the letter.
  if (back) openLetters(regions, areas, back, clear);

  const order = stack(regions, areas.filter((a) => !clear.has(a.id)), back);
  if (!order.length) throw new Error("No shapes found in that image. Try one with clearer shapes.");
  const rank = new Int32Array(Math.max(...areas.map((a) => a.id)) + 1).fill(-1);
  order.forEach((a, i) => (rank[a.id] = i));

  const names = new Map<string, number>();
  const parts: (PicturePart & { svg: string })[] = [];
  for (const area of order) {
    // The background of a solid picture fills the whole frame, also behind everything else.
    const whole = area === back && !areas.some((a) => a.alpha < 20);
    const cover: Coverage = whole ? { at: () => 1, box: [0, 0, w - 1, h - 1] } : coverage(regions, area, rank);
    const [x0, y0, x1, y1] = cover.box;
    const [ax0, ay0, ax1, ay1] = area.box;
    const box: PicturePart["box"] = [ax0, ay0, ax1 - ax0 + 1, ay1 - ay0 + 1];
    const name = area === back ? "background" : colorName(area.color);
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    const id = area === back ? name : `${name}-${n}`;
    if (area.paint) {
      const edge = regions.rough && thickness(area) > 12 ? evened(cover) : cover.at;
      const loops = outlines(edge, x0, y0, x1, y1).filter((l) => Math.abs(loopArea(l)) > 3);
      if (!loops.length) continue;
      const d = whole ? `M0 0H${w}V${h}H0Z` : loops.map((l) => smoothPath(l, regions.rough ? 0.55 : 0.45)).join("");
      const { fill, def } = fillOf(area.paint, `paint-${parts.length + 1}`);
      const opacity = area.alpha < 250 ? ` fill-opacity="${(area.alpha / 255).toFixed(3)}"` : "";
      parts.push({ id, kind: "shape", color: hex(area.color), box, svg: `${def}<path id="${id}" fill="${fill}"${opacity} d="${d}"/>` });
    } else {
      const image = toDataUri(toPng(cutOut(src, regions, area, whole ? cover : softened(cover, thickness(area)), rank, !whole)));
      parts.push({ id, kind: "picture", color: hex(area.color), box, svg: `<image id="${id}" x="${x0}" y="${y0}" width="${x1 - x0 + 1}" height="${y1 - y0 + 1}" href="${image}"/>` });
    }
  }
  const full = parts[0]?.id === "background";
  const m = Math.round(opts.margin ?? (full ? 0 : Math.max(w, h) * 0.08));
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-m} ${-m} ${w + 2 * m} ${h + 2 * m}"><g id="image">${parts.map((p) => p.svg).join("")}</g></svg>`,
    width: w + 2 * m,
    height: h + 2 * m,
    margin: m,
    parts: parts.map(({ svg: _svg, ...part }) => part),
    removedBackground: removed,
  };
}

/**
 * Place the edges of a compressed picture again. Now that each area's colors are
 * known, the smear JPEG leaves between two of them says where the real edge is.
 */
function redoEdges(r: Regions, areas: Area[], data: Uint8ClampedArray): void {
  const { width: w, height: h, label, other, share } = r;
  const paints = new Map(areas.map((a) => [a.id, a.paint]));
  const reach = 3;
  const before = label.slice();
  const level = levelRows(before, w, reach);
  for (let p = 0; p < label.length; p++) {
    const x = p % w;
    const y = (p / w) | 0;
    const mine = before[p]!;
    // Far from any edge, which is most of a picture.
    let inside = true;
    for (let v = Math.max(0, y - reach); inside && v <= Math.min(h - 1, y + reach); v++) inside = level[v * w + x] === 1 && before[v * w + x] === mine;
    if (inside) continue;
    let them = -1;
    let away = Infinity;
    let crowded = false;
    for (let v = Math.max(0, y - reach); v <= Math.min(h - 1, y + reach); v++) {
      for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u++) {
        const id = before[v * w + u]!;
        if (id === mine) continue;
        if (them >= 0 && id !== them) crowded = true;
        const d = (u - x) ** 2 + (v - y) ** 2;
        if (d < away) {
          away = d;
          them = id;
        }
      }
    }
    if (them < 0 || crowded) continue;
    const a = paints.get(mine);
    const b = paints.get(them);
    if (!a || !b) continue;
    const ca = colorAt(a, x + 0.5, y + 0.5);
    const cb = colorAt(b, x + 0.5, y + 0.5);
    // JPEG keeps brightness sharp but blurs colors, so brightness counts most.
    const from = toYcc(ca);
    const to = toYcc(cb);
    const here = toYcc([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]);
    let dot = 0;
    let len = 0;
    for (let c = 0; c < 3; c++) {
      dot += (here[c]! - from[c]!) * (to[c]! - from[c]!);
      len += (to[c]! - from[c]!) ** 2;
    }
    if (len < 200) continue;
    const t = Math.max(0, Math.min(1, dot / len));
    label[p] = t < 0.5 ? mine : them;
    other[p] = t < 0.5 ? them : mine;
    share[p] = t < 0.5 ? 1 - t : t;
  }
}

/** 1 for pixels whose row has only their own area within `reach` on both sides. */
function levelRows(label: Int32Array, w: number, reach: number): Uint8Array {
  const level = new Uint8Array(label.length);
  for (let row = 0; row < label.length; row += w) {
    for (let from = 0; from < w; ) {
      let to = from;
      while (to + 1 < w && label[row + to + 1] === label[row + from]) to++;
      const first = from === 0 ? 0 : from + reach;
      const last = to === w - 1 ? to : to - reach;
      if (first <= last) level.fill(1, row + first, row + last + 1);
      from = to + 1;
    }
  }
  return level;
}

/** Colors faded by their transparency, so a half-clear edge is halfway between both sides. */
function premultiplied(src: Pixels): Pixels {
  const data = src.data.slice();
  for (let i = 0; i < data.length; i += 4) if (data[i + 3]! < 255) for (let c = 0; c < 3; c++) data[i + c] = (data[i + c]! * data[i + 3]!) / 255;
  return { ...src, data };
}

/** Pixels that would look clearly different if their area was redrawn with its paint, by area. Edges don't count. */
function mismatches(r: Regions, areas: Area[], data: Uint8ClampedArray): Map<Area, number[]> {
  const byId = new Map(areas.map((a) => [a.id, a]));
  const lost = new Map<Area, number[]>();
  const visible = r.rough ? 45 : 25;
  for (let p = 0; p < r.label.length; p++) {
    const a = byId.get(r.label[p]!)!;
    if (!a.paint || a.alpha < 20) continue;
    const x = p % r.width;
    const y = (p / r.width) | 0;
    const c = colorAt(a.paint, x + 0.5, y + 0.5);
    if (Math.max(Math.abs(c[0] - data[p * 4]!), Math.abs(c[1] - data[p * 4 + 1]!), Math.abs(c[2] - data[p * 4 + 2]!)) < visible) continue;
    if (nearEdge(r, a.id, x, y, r.rough ? 7 : 4)) continue;
    const list = lost.get(a);
    if (list) list.push(p);
    else lost.set(a, [p]);
  }
  return lost;
}

/** Dots that got lost in JPEG noise, like small stars in a sky, become parts after all: at most `most`, biggest first. */
function findDots(r: Regions, areas: Area[], data: Uint8ClampedArray, most: number): Area[] {
  const { width: w, height: h, label, other, share, solid } = r;
  const dots: { on: Area; pixels: number[] }[] = [];
  for (const [on, all] of mismatches(r, areas, data)) {
    const left = new Set(all);
    for (const first of all) {
      if (!left.delete(first)) continue;
      const pixels = [first];
      for (const p of pixels) for (const q of [p - w - 1, p - w, p - w + 1, p - 1, p + 1, p + w - 1, p + w, p + w + 1]) if (left.delete(q)) pixels.push(q);
      const xs = pixels.map((p) => p % w), ys = pixels.map((p) => (p / w) | 0);
      const wide = Math.max(...xs) - Math.min(...xs) + 1, high = Math.max(...ys) - Math.min(...ys) + 1;
      // Compact and round-ish. Thin lines are better kept in the picture.
      if (Math.min(wide, high) >= 4 && Math.max(wide, high) < Math.min(wide, high) * 2 && pixels.length > wide * high * 0.65) dots.push({ on, pixels });
    }
  }
  if (!dots.length || most < 1) return areas;
  for (const { on, pixels } of dots.sort((a, b) => b.pixels.length - a.pixels.length).slice(0, most)) {
    const id = r.count++;
    const strongest = pixels.map((p) => ({ p, far: Math.hypot(...[0, 1, 2].map((c) => data[p * 4 + c]! - on.color[c]!)) })).sort((a, b) => b.far - a.far).slice(0, Math.ceil(pixels.length / 2));
    const color = [0, 1, 2].map((c) => strongest.reduce((n, { p }) => n + data[p * 4 + c]!, 0) / strongest.length) as Rgb;
    const to = toYcc(color);
    const near = new Set(pixels.flatMap((p) => [-2, -1, 0, 1, 2].flatMap((v) => [-2, -1, 0, 1, 2].filter((u) => (p % w) + u >= 0 && (p % w) + u < w).map((u) => p + v * w + u))));
    for (const p of near) {
      if (p < 0 || p >= w * h || label[p] !== on.id) continue;
      const from = toYcc(colorAt(on.paint!, (p % w) + 0.5, ((p / w) | 0) + 0.5));
      const here = toYcc([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]);
      const len = to.reduce((n, v, c) => n + (v - from[c]!) ** 2, 0);
      const t = Math.max(0, Math.min(1, to.reduce((n, v, c) => n + (here[c]! - from[c]!) * (v - from[c]!), 0) / (len || 1)));
      if (t < 0.1) continue;
      label[p] = t < 0.5 ? on.id : id;
      other[p] = t < 0.5 ? id : on.id;
      share[p] = Math.max(t, 1 - t);
      solid[p] = t > 0.9 ? 1 : 0;
    }
  }
  return measure(r, data);
}

/**
 * Details too small to be parts of their own (a thin smile, a texture) would vanish
 * if the area they're on was redrawn. Cut such areas out of the picture instead.
 */
function keepDetails(r: Regions, areas: Area[], data: Uint8ClampedArray, calm?: Area): void {
  for (const [area, pixels] of mismatches(r, areas, data)) {
    // Behind richly shaded parts, a few odd pixels are bits of their rims. They'd stay behind when the parts move.
    if (pixels.length > (area === calm ? Math.max(20, area.size * 0.001) : 20)) area.paint = null;
  }
}

/** Brightness, then the two color channels turned down to a third. */
function toYcc([r, g, b]: Rgb): Rgb {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [y, (b - y) * 0.19, (r - y) * 0.24];
}

/** The share of the picture that is smooth color, not edges or texture. */
function smoothness({ solid }: Regions): number {
  let n = 0;
  for (const s of solid) n += s;
  return n / solid.length;
}

interface Area {
  id: number;
  size: number;
  /** Its size with everything inside it. */
  filled: number;
  /** Pixels it surrounds completely. */
  holes: Set<number>;
  box: [number, number, number, number];
  color: Rgb;
  alpha: number;
  /** null: too rich for a color or gradient. */
  paint: Paint | null;
  /** Pixels that are only this area's color. */
  solid: number[];
  /** How much of the picture's border it covers, 0 to 1. */
  border: number;
  /** The rows of its convex hull: first and last x, from box y0 down. */
  hull: [number, number][];
}

function measure({ count, label, solid, share, width: w, height: h }: Regions, data: Uint8ClampedArray): Area[] {
  const areas: Area[] = Array.from({ length: count }, (_, id) => ({ id, size: 0, filled: 0, holes: new Set(), box: [w, h, 0, 0], color: [0, 0, 0], alpha: 255, paint: null, solid: [], border: 0, hull: [] }));
  const loose: number[][] = areas.map(() => []);
  for (let p = 0; p < w * h; p++) {
    const a = areas[label[p]!]!;
    const x = p % w;
    const y = (p / w) | 0;
    a.size++;
    const box = a.box;
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) a.border += 1 / (2 * (w + h) - 4);
    if (solid[p]) a.solid.push(p);
    else if (share[p] === 1) loose[a.id]!.push(p);
  }
  const live = areas.filter((a) => a.size > 0);
  for (const a of live) {
    if (!a.solid.length) a.solid = loose[a.id]!.length ? loose[a.id]! : [firstPixel(label, a.id)];
    a.alpha = a.solid.reduce((s, p) => s + data[p * 4 + 3]!, 0) / a.solid.length;
    a.paint = findPaint(a.solid, data, w);
    a.color = [0, 1, 2].map((c) => a.solid.reduce((s, p) => s + data[p * 4 + c]!, 0) / a.solid.length) as Rgb;
    surround(a, label, w);
    a.hull = hullRows(label, w, a);
  }
  return live;
}

const firstPixel = (label: Int32Array, id: number) => label.indexOf(id);

/** Find what an area surrounds, by filling in from outside its box. */
function surround(a: Area, label: Int32Array, w: number): void {
  const [x0, y0, x1, y1] = a.box;
  const cols = x1 - x0 + 3;
  const rows = y1 - y0 + 3;
  const outside = new Uint8Array(cols * rows);
  const queue = [0];
  outside[0] = 1;
  while (queue.length) {
    const i = queue.pop()!;
    const c = i % cols;
    const r = (i / cols) | 0;
    for (const [u, v] of [[c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]] as const) {
      if (u < 0 || v < 0 || u >= cols || v >= rows || outside[v * cols + u]) continue;
      const inBox = u > 0 && v > 0 && u < cols - 1 && v < rows - 1;
      if (inBox && label[(y0 + v - 1) * w + x0 + u - 1] === a.id) continue;
      outside[v * cols + u] = 1;
      queue.push(v * cols + u);
    }
  }
  a.holes = new Set();
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const p = (y0 + r - 1) * w + x0 + c - 1;
      if (!outside[r * cols + c] && label[p] !== a.id) a.holes.add(p);
    }
  }
  a.filled = a.size + a.holes.size;
}

/** Join the pieces JPEG breaks thin lines into: small touching areas of about the same color. */
function joinPieces(r: Regions, areas: Area[], data: Uint8ClampedArray): Area[] {
  const total = r.width * r.height;
  const near = neighbors(r, 2);
  const byId = new Map(areas.map((a) => [a.id, a]));
  const into = new Map<number, number>();
  const root = (id: number): number => (into.has(id) ? root(into.get(id)!) : id);
  const apart = (a: Area, b: Area) => {
    const [p, q] = [toYcc(a.color), toYcc(b.color)];
    return Math.hypot(p[0] - q[0], (p[1] - q[1]) * 3, (p[2] - q[2]) * 3);
  };
  const thin = (a: Area) => a.size < total * 0.004 && thickness(a) < 6;
  for (const a of areas.filter(thin)) {
    const around = [...near.get(a.id)!.keys()].map((id) => byId.get(id)!);
    // What the line is drawn on.
    const ground = around.filter((b) => !thin(b)).sort((x, y) => y.size - x.size)[0];
    if (!ground) continue;
    // A smudge: thin, and its color is a mix of the line and what's behind it.
    if (thickness(a) < 4 && root(a.id) !== root(ground.id) && around.some((b) => b !== ground && isMix(a, ground, b))) {
      into.set(root(a.id), root(ground.id));
      continue;
    }
    for (const b of around) {
      if (!thin(b) || root(a.id) === root(b.id)) continue;
      if (apart(a, b) < 0.5 * Math.max(apart(a, ground), apart(b, ground))) into.set(root(a.id), root(b.id));
    }
  }
  return into.size ? relabel(r, root, data) : areas;
}

/**
 * JPEG washes thin lines out unevenly. Give them one color: that of their strongest
 * pixels, the ones furthest from what they're drawn on.
 */
function sharpenLines(r: Regions, areas: Area[], data: Uint8ClampedArray): void {
  const near = neighbors(r);
  const total = r.width * r.height;
  for (const a of areas) {
    if (a.size > total * 0.02 || thickness(a) >= 8 || a.alpha < 250) continue;
    const ground = areas.filter((b) => b.size > a.size && near.get(a.id)?.has(b.id)).sort((x, y) => near.get(a.id)!.get(y.id)! - near.get(a.id)!.get(x.id)!)[0];
    if (!ground) continue;
    const from = toYcc(ground.color);
    const pixels: { p: number; color: Rgb; far: number }[] = [];
    for (let p = 0; p < total; p++) {
      if (r.label[p] !== a.id) continue;
      const color: Rgb = [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!];
      const c = toYcc(color);
      pixels.push({ p, color, far: Math.hypot(c[0] - from[0], c[1] - from[1], c[2] - from[2]) });
    }
    const strong = pixels.sort((x, y) => y.far - x.far).slice(0, Math.max(1, Math.round(pixels.length * 0.6)));
    a.color = [0, 1, 2].map((c) => strong.map((s) => s.color[c]!).sort((x, y) => x - y)[strong.length >> 1]!) as Rgb;
    a.paint = { type: "flat", color: a.color };
    // What's hardly different from the ground is a smear next to the line, not the line.
    const most = strong[strong.length >> 1]!.far;
    for (const { p, far } of pixels) {
      if (far > most * 0.3) continue;
      r.label[p] = ground.id;
      r.other[p] = -1;
      r.share[p] = 1;
    }
  }
}

/** Whether an area's color is somewhere between those of two others. */
function isMix(a: Area, from: Area, to: Area): boolean {
  const [p, q, c] = [toYcc(from.color), toYcc(to.color), toYcc(a.color)];
  let dot = 0;
  let len = 0;
  for (let i = 0; i < 3; i++) {
    dot += (c[i]! - p[i]!) * (q[i]! - p[i]!);
    len += (q[i]! - p[i]!) ** 2;
  }
  const t = dot / (len || 1);
  return t > 0.05 && t < 0.8 && Math.hypot(...c.map((v, i) => v - p[i]! - (q[i]! - p[i]!) * t)) < 14;
}

const isShaded = (areas: Area[], total: number) => areas.filter((a) => !a.paint && a.size > total * 0.01).reduce((n, a) => n + a.size, 0) > total * 0.2;

/** Join up slivers of richly shaded areas, and the smallest areas if there are too many. */
function simplify(r: Regions, areas: Area[], data: Uint8ClampedArray, most: number): Area[] {
  const total = r.width * r.height;
  for (let guard = 0; guard < 6; guard++) {
    const near = neighbors(r);
    const byId = new Map(areas.map((a) => [a.id, a]));
    const into = new Map<number, number>();
    const root = (id: number): number => (into.has(id) ? root(into.get(id)!) : id);
    let left = areas.length;
    // In a richly shaded picture, slivers are highlights and rims of what they're on.
    const shaded = isShaded(areas, total);
    for (const a of [...areas].sort((x, y) => x.size - y.size)) {
      const around = [...(near.get(a.id) ?? [])].sort((x, y) => y[1] - x[1]).map(([id]) => byId.get(id)!);
      const bigger = around.filter((b) => b.size > a.size);
      let target: Area | undefined;
      if (shaded && a.size < total * 0.006) {
        target = bigger.filter((b) => b.size > total * 0.006 && holds(b, a, r.width) > 0.7).sort((x, y) => x.filled - y.filled)[0] ?? bigger[0];
      } else if (left > most) target = bigger[0] ?? around[0];
      if (!target || root(target.id) === a.id) continue;
      into.set(a.id, target.id);
      left--;
    }
    if (!into.size) return areas;
    areas = relabel(r, root, data);
  }
  return areas;
}

/** Give every pixel the area that its own was joined to. */
function relabel(r: Regions, root: (id: number) => number, data: Uint8ClampedArray): Area[] {
  const { label, other, share } = r;
  for (let p = 0; p < label.length; p++) {
    label[p] = root(label[p]!);
    if (other[p]! < 0) continue;
    other[p] = root(other[p]!);
    if (other[p] !== label[p]) continue;
    other[p] = -1;
    share[p] = 1;
  }
  return measure(r, data);
}

/** How much of `b` is inside `a`'s outer shape, or right at its edge. */
function holds(a: Area, b: Area, w: number): number {
  const slack = 5;
  let inside = 0;
  for (const p of b.solid) {
    const x = p % w;
    const y = Math.floor(p / w) - a.box[1];
    const row = a.hull[Math.max(0, Math.min(a.hull.length - 1, y))]!;
    if (y > -slack && y < a.hull.length + slack && x > row[0] - slack && x < row[1] + slack) inside++;
  }
  return inside / b.solid.length;
}

/** How long a border each area shares with each other one. */
function neighbors({ label, width: w }: Regions, reach = 1): Map<number, Map<number, number>> {
  const near = new Map<number, Map<number, number>>();
  const meet = (a: number, b: number) => {
    const m = near.get(a) ?? new Map<number, number>();
    m.set(b, (m.get(b) ?? 0) + 1);
    near.set(a, m);
  };
  for (let p = 0; p < label.length; p++) {
    for (let k = 1; k <= reach; k++) {
      const [right, down] = [p + k, p + w * k];
      if (p % w < w - k && label[p] !== label[right]) {
        meet(label[p]!, label[right]!);
        meet(label[right]!, label[p]!);
      }
      if (down < label.length && label[p] !== label[down]) {
        meet(label[p]!, label[down]!);
        meet(label[down]!, label[p]!);
      }
    }
  }
  return near;
}

function backgroundOf(areas: Area[]): Area | undefined {
  return areas.find((a) => a.border >= 0.6);
}

/** Small spots of the background's color inside small shapes are holes in them. */
function openLetters(r: Regions, areas: Area[], back: Area, clear: Set<number>): void {
  if (back.paint?.type !== "flat") return;
  const total = r.width * r.height;
  for (const a of areas) {
    if (a === back || a.border > 0) continue;
    if (Math.max(...a.color.map((v, c) => Math.abs(v - back.color[c]!)), Math.abs(a.alpha - back.alpha)) > (r.rough ? 24 : 10)) continue;
    const holder = areas.filter((b) => b !== a && b.holes.has(a.solid[0]!)).sort((x, y) => x.filled - y.filled)[0];
    if (!holder || holder.filled > total * 0.04) continue;
    if (clear.has(back.id)) clear.add(a.id);
    for (const p of [...holder.holes]) if (r.label[p] === a.id) holder.holes.delete(p);
    back.solid.push(...a.solid.slice(0, 1));
    if (!clear.has(back.id)) {
      // Keep the background showing through it.
      for (let p = 0; p < r.label.length; p++) {
        if (r.label[p] === a.id) r.label[p] = back.id;
        if (r.other[p] === a.id) r.other[p] = back.id;
      }
      clear.add(a.id);
    }
  }
}

/** Order areas bottom to top. */
function stack({ label, width: w }: Regions, areas: Area[], back: Area | undefined): Area[] {
  const byId = new Map(areas.map((a) => [a.id, a]));
  // Something with a bite out of it is behind whatever fills the bite: `cuts` counts
  // the pixels of each other area inside this one's hull.
  const cuts = new Map(
    areas.map((a) => {
      const count = new Map<number, number>();
      a.hull.forEach(([from, to], i) => {
        for (let x = from; x <= to; x++) {
          const id = label[(a.box[1] + i) * w + x]!;
          if (id !== a.id && byId.has(id)) count.set(id, (count.get(id) ?? 0) + 1);
        }
      });
      return [a.id, count] as const;
    }),
  );
  const above = new Map<number, Set<number>>(areas.map((a) => [a.id, new Set()]));
  for (const a of areas) {
    for (const [id, n] of cuts.get(a.id)!) {
      const back2 = cuts.get(id)!.get(a.id) ?? 0;
      if (a !== back && byId.get(id) !== back && n > back2 * 2 && n > byId.get(id)!.size * 0.03) above.get(id)!.add(a.id);
    }
  }
  // Otherwise bigger ones go underneath, and the background under everything.
  const left = [...areas].sort((a, b) => Number(b === back) - Number(a === back) || b.filled - a.filled);
  const order: Area[] = [];
  const placed = new Set<number>();
  while (left.length) {
    // If two areas each seem to be behind the other, size decides.
    const i = Math.max(0, left.findIndex((a) => [...above.get(a.id)!].every((id) => placed.has(id))));
    const [next] = left.splice(i, 1);
    order.push(next!);
    placed.add(next!.id);
  }
  return order;
}

interface Coverage {
  /** How much of a pixel to paint, 0 to 1. */
  at: (x: number, y: number) => number;
  box: [number, number, number, number];
}

/**
 * Where to paint an area: its own pixels, everything on top of it that it surrounds,
 * and where it seems to carry on behind the areas on top. What's added is hidden
 * until those parts move.
 */
function coverage(r: Regions, area: Area, rank: Int32Array): Coverage {
  const { width: w, height: h, label, other, share } = r;
  const mine = rank[area.id]!;
  // Carry on a little under the parts on top, so no gaps show between them.
  const pad = r.rough || !area.paint ? 2 : 1;
  const [bx0, by0, bx1, by1] = area.box;
  const x0 = Math.max(0, bx0 - pad), y0 = Math.max(0, by0 - pad), x1 = Math.min(w - 1, bx1 + pad), y1 = Math.min(h - 1, by1 + pad);
  const cols = x1 - x0 + 1;
  const rows = y1 - y0 + 1;
  const under = new Uint8Array(cols * rows);
  const near = [...Array(pad * 2 + 1).keys()].map((k) => k - pad);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = y * w + x;
      if (area.holes.has(p)) under[(y - y0) * cols + x - x0] = 1;
      if (label[p] !== area.id) continue;
      for (const v of near) for (const u of near) if (y + v >= y0 && y + v <= y1 && x + u >= x0 && x + u <= x1) under[(y + v - y0) * cols + x + u - x0] = 1;
    }
  }
  // A line or an open curve doesn't carry on across the space it bends around.
  const hullSize = area.hull.reduce((n, [from, to]) => n + Math.max(0, to - from + 1), 0);
  if (area.filled > hullSize * 0.45) area.hull.forEach(([from, to], i) => under.fill(1, (by0 + i - y0) * cols + from - x0, (by0 + i - y0) * cols + to - x0 + 1));

  const above = (id: number) => id >= 0 && rank[id]! > mine;
  const at = (x: number, y: number) => {
    const p = y * w + x;
    const hidden = under[(y - y0) * cols + x - x0]!;
    const own = label[p] === area.id ? 1 : hidden && above(label[p]!) ? 1 : 0;
    const rest = other[p]! < 0 ? own : other[p] === area.id ? 1 : hidden && above(other[p]!) ? 1 : 0;
    return own * share[p]! + rest * (1 - share[p]!);
  };
  return { at, box: [x0, y0, x1, y1] };
}

/** Roughly how thick an area is: 2 × size ÷ edge length. */
function thickness(area: Area): number {
  const counted = new Uint8Array(area.solid.reduce((most, p) => Math.max(most, p), 0) + 1);
  let solid = 0;
  for (const p of area.solid) if (!counted[p]) solid += counted[p] = 1;
  const [x0, y0, x1, y1] = area.box;
  // Solid pixels stop short of the edge, so thin lines have hardly any.
  const share = solid / area.size;
  return share < 0.25 ? 1 : Math.min(area.size / Math.hypot(x1 - x0 + 1, y1 - y0 + 1), 100);
}

/** Coverage averaged with the pixels around it, to calm JPEG's ragged edges. */
function evened({ at, box: [x0, y0, x1, y1] }: Coverage): Coverage["at"] {
  const get = (x: number, y: number) => at(Math.max(x0, Math.min(x1, x)), Math.max(y0, Math.min(y1, y)));
  return (x, y) => {
    let sum = 0;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) sum += get(x + u, y + v) * (2 - Math.abs(u)) * (2 - Math.abs(v));
    return sum / 16;
  };
}

/** A smooth edge for a cutout, just outside the real one: blurred, then sharpened again. */
function softened({ at, box }: Coverage, thick: number): Coverage {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const reach = thick > 12 ? 3 : 1;
  let v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) v[y * w + x] = at(x + x0, y + y0);
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 0], [0, 1]] as const) {
    const next = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let k = -reach; k <= reach; k++) sum += v[Math.max(0, Math.min(h - 1, y + dy * k)) * w + Math.max(0, Math.min(w - 1, x + dx * k))]!;
        next[y * w + x] = sum / (reach * 2 + 1);
      }
    }
    v = next;
  }
  return { at: (x, y) => Math.max(0, Math.min(1, (v[(y - y0) * w + x - x0]! - 0.3) * (reach + 1) * 1.5 + 0.5)), box };
}

function hullRows(label: Int32Array, w: number, area: Area): [number, number][] {
  const [x0, y0, x1, y1] = area.box;
  const points: [number, number][] = [];
  for (let y = y0; y <= y1; y++) {
    let first = -1;
    let last = -1;
    for (let x = x0; x <= x1; x++) {
      if (label[y * w + x] !== area.id) continue;
      if (first < 0) first = x;
      last = x;
    }
    if (first >= 0) points.push([first, y], [last, y]);
  }
  const side = (dir: 1 | -1) => {
    const chain: [number, number][] = [];
    for (const p of points.filter((_, i) => i % 2 === (dir === 1 ? 0 : 1))) {
      while (chain.length > 1) {
        const [a, b] = [chain.at(-2)!, chain.at(-1)!];
        if (((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) * dir < 0) break;
        chain.pop();
      }
      chain.push(p);
    }
    return chain;
  };
  const left = side(1);
  const right = side(-1);
  const xAt = (chain: [number, number][], y: number) => {
    const k = Math.max(1, chain.findIndex((p) => p[1] >= y));
    const a = chain[k - 1]!;
    const b = chain[k] ?? a;
    return b[1] === a[1] ? a[0] : a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
  };
  return Array.from({ length: y1 - y0 + 1 }, (_, i) => [Math.ceil(xAt(left, y0 + i)), Math.floor(xAt(right, y0 + i))]);
}

/** Cut a part out of the picture. Where other parts cover it, its own colors carry on. */
function cutOut(src: Pixels, r: Regions, area: Area, cover: Coverage, rank: Int32Array, fades: boolean): Pixels {
  const [x0, y0, x1, y1] = cover.box;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const color = new Float32Array(width * height * 3);
  const known = new Uint8Array(width * height);
  const out = new Uint8ClampedArray(width * height * 4);
  // Nobody knows what's far behind another part, so fade out there instead of ending in a line.
  const far = distances(r, area, cover.box);
  const inside = depths(cover);
  const solidTo = 10;
  const fade = Math.max(12, Math.min(width, height) * 0.2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y + y0) * r.width + x + x0;
      const i = y * width + x;
      out[i * 4 + 3] = cover.at(x + x0, y + y0) * 255;
      if (fades && far[i]! > 2) {
        const reach = far[i]! <= solidTo ? 1 : Math.max(0, 1 - (far[i]! - solidTo) / fade);
        // The hidden end is a guess too: let it run out softly, except right next to what shows.
        out[i * 4 + 3]! *= reach * Math.max(1 - (far[i]! - 2) / solidTo, Math.min(1, inside[i]! / fade));
      }
      // The rim carries on a little over what's underneath, so keep its real colors there.
      if (r.label[p] !== area.id && rank[r.label[p]!]! > rank[area.id]!) continue;
      // Next to a part on top, the colors are partly that part's glow or shadow.
      if (r.label[p] === area.id && nearHigher(r, rank, area.id, x + x0, y + y0)) continue;
      known[i] = r.label[p] !== area.id || nearEdge(r, area.id, x + x0, y + y0) ? 2 : 1;
      for (let c = 0; c < 3; c++) color[i * 3 + c] = src.data[p * 4 + c]!;
      out[i * 4 + 3] = (out[i * 4 + 3]! * src.data[p * 4 + 3]!) / 255;
    }
  }
  // Colors right at an edge are partly its neighbor's. Don't spread those.
  const seeds = known.map((k) => Number(k === 1));
  const filled = color.slice();
  spread(filled, seeds.some(Boolean) ? seeds : known, width, height);
  for (let i = 0; i < known.length; i++) if (!known[i]) for (let c = 0; c < 3; c++) color[i * 3 + c] = filled[i * 3 + c]!;
  for (let i = 0; i < width * height; i++) if (out[i * 4 + 3]) for (let c = 0; c < 3; c++) out[i * 4 + c] = color[i * 3 + c]!;
  return { width, height, data: out };
}

function nearHigher({ label, width: w, height: h }: Regions, rank: Int32Array, id: number, x: number, y: number): boolean {
  const reach = 3;
  for (let v = Math.max(0, y - reach); v <= Math.min(h - 1, y + reach); v++) {
    for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u++) if (rank[label[v * w + u]!]! > rank[id]!) return true;
  }
  return false;
}

/** How far inside the part each pixel is, across and down. */
function depths({ at, box: [x0, y0, x1, y1] }: Coverage): Float32Array {
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = at(x + x0, y + y0) < 0.5 ? 0 : Math.min(x ? d[y * w + x - 1]! : 0, y ? d[(y - 1) * w + x]! : 0) + 1;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) d[y * w + x] = Math.min(d[y * w + x]!, (x < w - 1 ? d[y * w + x + 1]! : 0) + 1, (y < h - 1 ? d[(y + 1) * w + x]! : 0) + 1);
  return d;
}

/** How far each pixel in a box is from what shows of an area. What it surrounds counts as showing. */
function distances(r: Regions, area: Area, [x0, y0, x1, y1]: Coverage["box"]): Float32Array {
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const d = new Float32Array(w * h).fill(1e6);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y + y0) * r.width + x + x0;
      if (r.label[p] === area.id || area.border >= 0.6 || area.holes.has(p)) d[y * w + x] = 0;
    }
  }
  const relax = (i: number, x: number, y: number, side: 1 | -1) => {
    if (!d[i]) return;
    const row = y + side >= 0 && y + side < h;
    const [before, after] = [x + side >= 0 && x + side < w, x - side >= 0 && x - side < w];
    if (before) d[i] = Math.min(d[i]!, d[i + side]! + 1);
    if (!row) return;
    d[i] = Math.min(d[i]!, d[i + side * w]! + 1);
    if (before) d[i] = Math.min(d[i]!, d[i + side * w + side]! + 1.414);
    if (after) d[i] = Math.min(d[i]!, d[i + side * w - side]! + 1.414);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) relax(y * w + x, x, y, -1);
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) relax(y * w + x, x, y, 1);
  return d;
}

/** Where `nearEdge` looks, for each reach: x and y steps, one after the other. */
const LOOK = new Map<number, number[]>();

function nearEdge({ label, width: w, height: h }: Regions, id: number, x: number, y: number, reach = 10): boolean {
  let steps = LOOK.get(reach);
  if (!steps) {
    const ways = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const;
    steps = ways.flatMap(([dx, dy]) => [reach / 2, reach].flatMap((k) => [Math.round(dx * k), Math.round(dy * k)]));
    LOOK.set(reach, steps);
  }
  for (let i = 0; i < steps.length; i += 2) {
    const u = x + steps[i]!;
    const v = y + steps[i + 1]!;
    if (u >= 0 && v >= 0 && u < w && v < h && label[v * w + u] !== id) return true;
  }
  return false;
}

/** Fill unknown pixels smoothly from the known ones: average down to a tiny picture, then back up. */
function spread(color: Float32Array, known: Uint8Array, w: number, h: number): void {
  if (w <= 1 && h <= 1) return;
  const cw = Math.ceil(w / 2);
  const ch = Math.ceil(h / 2);
  const small = new Float32Array(cw * ch * 3);
  const count = new Float32Array(cw * ch);
  let missing = false;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!known[i]) {
        missing = true;
        continue;
      }
      const j = (y >> 1) * cw + (x >> 1);
      count[j]! += 1;
      for (let c = 0; c < 3; c++) small[j * 3 + c]! += color[i * 3 + c]!;
    }
  }
  if (!missing) return;
  const has = new Uint8Array(cw * ch);
  for (let j = 0; j < cw * ch; j++) {
    if (!count[j]) continue;
    has[j] = 1;
    for (let c = 0; c < 3; c++) small[j * 3 + c]! /= count[j]!;
  }
  if (!has.some(Boolean)) return;
  spread(small, has, cw, ch);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (known[i]) continue;
      // Blend the four nearest small pixels.
      const fx = Math.max(0, Math.min(cw - 1, (x + 0.5) / 2 - 0.5));
      const fy = Math.max(0, Math.min(ch - 1, (y + 0.5) / 2 - 0.5));
      const u = Math.floor(fx), v = Math.floor(fy);
      const u1 = Math.min(cw - 1, u + 1), v1 = Math.min(ch - 1, v + 1);
      const a = fx - u, b = fy - v;
      for (let c = 0; c < 3; c++) {
        color[i * 3 + c] =
          (small[(v * cw + u) * 3 + c]! * (1 - a) + small[(v * cw + u1) * 3 + c]! * a) * (1 - b) +
          (small[(v1 * cw + u) * 3 + c]! * (1 - a) + small[(v1 * cw + u1) * 3 + c]! * a) * b;
      }
    }
  }
}

function fillOf(paint: Paint, id: string): { fill: string; def: string } {
  if (paint.type === "flat") return { fill: hex(paint.color), def: "" };
  const n = (v: number) => String(Math.round(v * 100) / 100);
  const stops = paint.stops.map((s) => `<stop offset="${n(s.at)}" stop-color="${hex(s.color)}"/>`).join("");
  const def =
    paint.type === "linear"
      ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(paint.from[0])}" y1="${n(paint.from[1])}" x2="${n(paint.to[0])}" y2="${n(paint.to[1])}">${stops}</linearGradient>`
      : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n(paint.center[0])}" cy="${n(paint.center[1])}" r="${n(paint.radius)}">${stops}</radialGradient>`;
  return { fill: `url(#${id})`, def };
}

/** A plain word for a color, for naming parts. */
function colorName([r, g, b]: Rgb): string {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const light = (max + min) / 510;
  const chroma = max - min;
  if (chroma < 28) return light > 0.92 ? "white" : light < 0.13 ? "black" : light > 0.7 ? "light-gray" : light < 0.35 ? "dark-gray" : "gray";
  const hue = (60 * (max === r ? (g - b) / chroma + 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4)) % 360;
  const [, name] = ([[15, "red"], [42, "orange"], [68, "yellow"], [165, "green"], [195, "teal"], [250, "blue"], [290, "purple"], [340, "pink"], [361, "red"]] as const).find(([to]) => hue < to)!;
  if (name === "orange" && light < 0.4) return "brown";
  return light < 0.25 ? `dark-${name}` : light > 0.78 ? `light-${name}` : name;
}

function hex(c: readonly number[]): string {
  return "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}
