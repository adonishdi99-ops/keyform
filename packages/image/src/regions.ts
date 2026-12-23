import { asWords, isPlain, type Pixels } from "./pixels.js";

/**
 * A picture split into areas that each have one color, or colors that change smoothly.
 * Every pixel belongs to one region; pixels on an edge can belong to two.
 */
export interface Regions {
  width: number;
  height: number;
  count: number;
  /** The region each pixel mostly belongs to. */
  label: Int32Array;
  /** For pixels on an edge, the other region it's mixed with, or -1. */
  other: Int32Array;
  /** How much of the pixel is `label`'s: 0.5 to 1. The rest is `other`'s. */
  share: Float32Array;
  /** 1 for pixels well inside their region, whose color isn't mixed with anything. */
  solid: Uint8Array;
  /** The picture has JPEG's rough edges. */
  rough: boolean;
}

/** Neighboring pixels this close (per channel) are one smooth area. */
const SMOOTH = 7;
/** How far a pixel's color may be from a mix of the areas around it before it's something else. */
const UNMIXED = 30;
/** How far to look for the areas around an edge pixel. */
const REACH = 3;

/**
 * Even out JPEG noise and film grain without blurring edges: average each pixel
 * with the neighbors that are close to it.
 */
function denoise(src: Pixels, limit = 14): Pixels {
  const { width: w, height: h, data: d } = src;
  const words = asWords(src);
  const out = new Uint8ClampedArray(d.length);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (x > 0 && y > 0 && x < w - 1 && y < h - 1 && isPlain(words, y * w + x, w)) {
        out[i] = d[i]!;
        out[i + 1] = d[i + 1]!;
        out[i + 2] = d[i + 2]!;
        out[i + 3] = d[i + 3]!;
        continue;
      }
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let v = y0; v <= y1; v++) {
        for (let u = x0; u <= x1; u++) {
          const j = (v * w + u) * 4;
          if (gap(d, i, j) > limit) continue;
          r += d[j]!;
          g += d[j + 1]!;
          b += d[j + 2]!;
          a += d[j + 3]!;
          n++;
        }
      }
      out[i] = r / n;
      out[i + 1] = g / n;
      out[i + 2] = b / n;
      out[i + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}

/** The biggest difference between two pixels in any channel. `i` and `j` index their red bytes. */
function gap(d: Uint8ClampedArray, i: number, j: number): number {
  return Math.max(Math.abs(d[i]! - d[j]!), Math.abs(d[i + 1]! - d[j + 1]!), Math.abs(d[i + 2]! - d[j + 2]!), Math.abs(d[i + 3]! - d[j + 3]!));
}

/**
 * JPEG compression leaves faint ripples around edges, where colors go up and down
 * from pixel to pixel. Clean pictures are flat there, or change steadily.
 */
function looksCompressed({ width: w, height: h, data: d }: Pixels): boolean {
  let near = 0;
  let ripples = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 8; x < w - 8; x++) {
      const luma = (u: number) => {
        const i = (y * w + u) * 4;
        return d[i]! * 0.3 + d[i + 1]! * 0.59 + d[i + 2]! * 0.11;
      };
      const here = luma(x);
      // Calm here, with an edge a few pixels to the left or right.
      const before = here - luma(x - 1);
      const after = luma(x + 1) - here;
      if (Math.abs(before) > 6 || Math.abs(after) > 6) continue;
      if (Math.abs(luma(x - 5) - here) < 24 && Math.abs(luma(x + 5) - here) < 24) continue;
      near++;
      if (before * after < -0.25) ripples++;
    }
  }
  return near > 50 && ripples / near > 0.12;
}

/**
 * For comparing colors in a compressed picture: brightness, and color at a lower
 * weight, because JPEG keeps brightness sharp but smears color over its neighbors.
 */
function forgiveColor(src: Pixels): Pixels {
  const data = new Uint8ClampedArray(src.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [src.data[i]!, src.data[i + 1]!, src.data[i + 2]!];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    data[i] = y;
    data[i + 1] = 128 + (b - y) * 0.3;
    data[i + 2] = 128 + (r - y) * 0.38;
    data[i + 3] = src.data[i + 3]!;
  }
  return { width: src.width, height: src.height, data };
}

/** Split a picture into its areas. Those under `minArea` pixels join the ones around them. */
export function findRegions(picture: Pixels, minArea: number): Regions {
  const careful = split(denoise(denoise(picture, 14), 14), minArea);
  if (!looksCompressed(picture)) return careful;
  // Compressed pictures need more tolerance, or their edges crumble into specks.
  // But that can also join two areas that are only softly different.
  const tolerant = split(forgiveColor(denoise(denoise(picture, 24), 24)), minArea);
  return { ...(bigAreas(tolerant) < bigAreas(careful) ? careful : tolerant), rough: true };
}

function bigAreas({ count, label }: Regions): number {
  const area = new Float64Array(count);
  for (const l of label) area[l]! += 1;
  return area.filter((a) => a > label.length * 0.01).length;
}

function split(picture: Pixels, minArea: number): Regions {
  const { width: w, height: h, data: d } = picture;
  const total = w * h;
  const parent = new Int32Array(total);
  for (let p = 0; p < total; p++) parent[p] = p;
  const find = (p: number): number => {
    while (parent[p] !== p) p = parent[p] = parent[parent[p]!]!;
    return p;
  };
  const join = (p: number, q: number) => {
    const a = find(p);
    const b = find(q);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  };

  // Smooth areas: pixels that hardly differ from any neighbor, joined up.
  const words = asWords(picture);
  const solid = new Uint8Array(total);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (x > 0 && y > 0 && x < w - 1 && y < h - 1 && isPlain(words, p, w)) {
        solid[p] = 1;
        continue;
      }
      let smooth = true;
      for (let v = Math.max(0, y - 1); smooth && v <= Math.min(h - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          if (gap(d, p * 4, (v * w + u) * 4) > SMOOTH) {
            smooth = false;
            break;
          }
        }
      }
      if (smooth) solid[p] = 1;
    }
  }
  for (let p = 0; p < total; p++) {
    if (!solid[p]) continue;
    if (p % w < w - 1 && solid[p + 1]) join(p, p + 1);
    if (p + w < total && solid[p + w]) join(p, p + w);
  }

  // Number them. Specks aren't areas of their own.
  const label = new Int32Array(total).fill(-1);
  const number = (min: number) => {
    const size = new Int32Array(total);
    for (let p = 0; p < total; p++) if (solid[p] && label[p]! < 0) size[find(p)]! += 1;
    const ids = new Map<number, number>();
    for (let p = 0; p < total; p++) {
      if (!solid[p] || label[p]! >= 0) continue;
      const root = find(p);
      if (size[root]! < min) {
        solid[p] = 0;
        continue;
      }
      let id = ids.get(root);
      if (id === undefined) ids.set(root, (id = count++));
      label[p] = id;
    }
  };
  let count = 0;
  number(Math.min(12, minArea));

  // Edges and thin details. A pixel that's a mix of the areas next to it is an
  // edge. One that isn't belongs to something too thin to have a smooth middle.
  const other = new Int32Array(total).fill(-1);
  const share = new Float32Array(total).fill(1);
  const miss = new Float32Array(total);
  // Only these ever change from here on, and in most pictures they're few.
  const unsure: number[] = [];
  for (let p = 0; p < total; p++) if (!solid[p]) unsure.push(p);
  for (let round = 0; ; round++) {
    // The regions around a pixel, and the nearest solid pixel of each.
    const seen: Around = { count: 0, id: [], at: [], away: [] };
    for (const p of unsure) {
      if (solid[p]) continue;
      const x = p % w;
      const y = (p / w) | 0;
      seen.count = 0;
      for (let v = Math.max(0, y - REACH); v <= Math.min(h - 1, y + REACH); v++) {
        for (let u = Math.max(0, x - REACH); u <= Math.min(w - 1, x + REACH); u++) {
          const q = v * w + u;
          if (!solid[q]) continue;
          const away = (u - x) ** 2 + (v - y) ** 2;
          const id = label[q]!;
          let k = 0;
          while (k < seen.count && seen.id[k] !== id) k++;
          if (k === seen.count) {
            seen.count++;
            seen.id[k] = id;
          } else if (away >= seen.away[k]!) continue;
          seen.away[k] = away;
          seen.at[k] = q;
        }
      }
      explain(d, p, seen, label, other, share, miss);
    }
    if (round === 3) break;
    // The middle of each unexplained detail starts a new area.
    const fresh: number[] = [];
    for (const p of unsure) {
      if (solid[p] || miss[p]! <= UNMIXED) continue;
      const x = p % w;
      const y = (p / w) | 0;
      let most = true;
      for (let v = Math.max(0, y - 1); most && v <= Math.min(h - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
          const q = v * w + u;
          if (!solid[q] && miss[q]! * 0.8 > miss[p]!) {
            most = false;
            break;
          }
        }
      }
      if (most) fresh.push(p);
    }
    if (!fresh.length) break;
    for (const p of fresh) {
      solid[p] = 1;
      label[p] = -1;
      other[p] = -1;
      share[p] = 1;
    }
    for (const p of fresh) {
      const x = p % w;
      for (const q of [x < w - 1 ? p + 1 : -1, p + w, x < w - 1 ? p + w + 1 : -1, x > 0 ? p + w - 1 : -1]) {
        if (q >= 0 && q < total && solid[q] && label[q]! < 0 && gap(d, p * 4, q * 4) <= 48) join(p, q);
      }
    }
    number(3);
  }
  // Whatever is left takes the color of the nearest area.
  fillGaps(label, w, h);
  return tidy({ width: w, height: h, count, label, other, share, solid, rough: false }, d, minArea);
}

interface Around {
  count: number;
  id: number[];
  at: number[];
  away: number[];
}

/** Work out which region, or mix of two, a pixel is. */
function explain(d: Uint8ClampedArray, p: number, seen: Around, label: Int32Array, other: Int32Array, share: Float32Array, miss: Float32Array): void {
  const i = p * 4;
  let best = Infinity;
  label[p] = -1;
  other[p] = -1;
  share[p] = 1;
  for (let m = 0; m < seen.count; m++) {
    const j = seen.at[m]! * 4;
    const off = Math.hypot(d[i]! - d[j]!, d[i + 1]! - d[j + 1]!, d[i + 2]! - d[j + 2]!, d[i + 3]! - d[j + 3]!);
    if (off < best) {
      best = off;
      label[p] = seen.id[m]!;
    }
  }
  for (let m = 0; m < seen.count; m++) {
    for (let n = m + 1; n < seen.count; n++) {
      const a = seen.at[m]! * 4;
      const b = seen.at[n]! * 4;
      let dot = 0;
      let len = 0;
      for (let c = 0; c < 4; c++) {
        const ab = d[b + c]! - d[a + c]!;
        dot += (d[i + c]! - d[a + c]!) * ab;
        len += ab * ab;
      }
      if (!len) continue;
      const t = Math.max(0, Math.min(1, dot / len));
      let off = 0;
      for (let c = 0; c < 4; c++) off += (d[i + c]! - d[a + c]! - t * (d[b + c]! - d[a + c]!)) ** 2;
      off = Math.sqrt(off);
      // Being one plain color is the simpler explanation, so a mix has to beat it.
      if (off < best - 1) {
        best = off;
        label[p] = seen.id[t < 0.5 ? m : n]!;
        other[p] = seen.id[t < 0.5 ? n : m]!;
        share[p] = t < 0.5 ? 1 - t : t;
      }
    }
  }
  miss[p] = best === Infinity ? 255 : best;
}

/** Give pixels without a region the one next to them. */
function fillGaps(label: Int32Array, w: number, h: number): void {
  const total = w * h;
  let edge: number[] = [];
  const near = (p: number) => {
    const x = p % w;
    return [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w < total ? p + w : -1].filter((q) => q >= 0);
  };
  for (let p = 0; p < total; p++) {
    if (label[p]! < 0) continue;
    const x = p % w;
    if ((x > 0 && label[p - 1]! < 0) || (x < w - 1 && label[p + 1]! < 0) || (p >= w && label[p - w]! < 0) || (p + w < total && label[p + w]! < 0)) edge.push(p);
  }
  while (edge.length) {
    const next: number[] = [];
    for (const p of edge) {
      for (const q of near(p)) {
        if (label[q]! >= 0) continue;
        label[q] = label[p]!;
        next.push(q);
      }
    }
    edge = next;
  }
}

/** Join areas that noise split up, drop ones too small to matter, and number the rest from 0. */
function tidy(r: Regions, d: Uint8ClampedArray, minArea: number): Regions {
  const { width: w, height: h, label, other, share, solid } = r;
  const total = w * h;
  // A picture of a pixel or two has no areas, so all of it is one.
  if (!r.count) {
    label.fill(0);
    return { ...r, count: 1 };
  }
  const parent = Array.from({ length: r.count }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const color = averageNear(label, solid, d, r.count, w, h);
  const pairs = [1, w];

  // Regions whose colors agree all along the line where they meet are one.
  const border = new Map<number, [number, number]>();
  for (let p = 0; p < total; p++) {
    if (label[p] === label[p + 1] && (p + w >= total || label[p] === label[p + w])) continue;
    for (const step of pairs) {
      if (step === 1 && p % w === w - 1) continue;
      const q = p + step;
      if (q >= total || label[p] === label[q]) continue;
      const a = Math.min(label[p]!, label[q]!);
      const b = Math.max(label[p]!, label[q]!);
      const key = a * r.count + b;
      const met = border.get(key) ?? [0, 0];
      met[0]++;
      met[1] += color(p, q);
      border.set(key, met);
    }
  }
  for (const [key, [n, sum]] of border) {
    if (sum / n < 12) parent[find(Math.floor(key / r.count))] = find(key % r.count);
  }

  const area = new Float64Array(r.count);
  const root = Int32Array.from(parent, (_, i) => find(i));
  for (let p = 0; p < total; p++) area[root[label[p]!]!]! += 1;
  // A speck joins whatever surrounds it most.
  const joined = new Uint8Array(r.count);
  const touching = new Map<number, Map<number, number>>();
  for (const [key, [n]] of border) {
    const a = find(Math.floor(key / r.count));
    const b = find(key % r.count);
    if (a === b) continue;
    for (const [s, t] of [[a, b], [b, a]] as const) {
      if (area[s]! >= minArea) continue;
      const m = touching.get(s) ?? new Map<number, number>();
      m.set(t, (m.get(t) ?? 0) + n);
      touching.set(s, m);
    }
  }
  const specks = [...touching].sort((x, y) => area[x[0]]! - area[y[0]]!);
  for (const [s, m] of specks) {
    if (find(s) !== s) continue;
    const into = [...m].sort((x, y) => y[1] - x[1]).map(([t]) => find(t)).find((t) => t !== s);
    if (into === undefined) continue;
    parent[s] = into;
    area[into]! += area[s]!;
    joined[s] = 1;
  }
  for (let p = 0; p < total; p++) if (joined[label[p]!]) solid[p] = 0;

  const ids = new Int32Array(r.count).fill(-1);
  let count = 0;
  const id = (i: number) => {
    const root = find(i);
    if (ids[root]! < 0) ids[root] = count++;
    return ids[root]!;
  };
  for (let p = 0; p < total; p++) {
    label[p] = id(label[p]!);
    if (other[p]! < 0) continue;
    other[p] = id(other[p]!);
    if (other[p] === label[p]) {
      other[p] = -1;
      share[p] = 1;
    }
  }
  return { ...r, count };
}

/** Compares the unmixed colors of two neighboring pixels' regions, close to where they meet. */
function averageNear(label: Int32Array, solid: Uint8Array, d: Uint8ClampedArray, _count: number, w: number, h: number) {
  const inside = (p: number): number => {
    if (solid[p]) return p;
    const x = p % w;
    const y = (p / w) | 0;
    let best = p;
    let away = Infinity;
    for (let v = Math.max(0, y - REACH); v <= Math.min(h - 1, y + REACH); v++) {
      for (let u = Math.max(0, x - REACH); u <= Math.min(w - 1, x + REACH); u++) {
        const q = v * w + u;
        const a = (u - x) ** 2 + (v - y) ** 2;
        if (solid[q] && label[q] === label[p] && a < away) {
          away = a;
          best = q;
        }
      }
    }
    return best;
  };
  return (p: number, q: number) => gap(d, inside(p) * 4, inside(q) * 4);
}
