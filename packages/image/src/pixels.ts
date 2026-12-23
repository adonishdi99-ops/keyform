/** A decoded picture: RGBA, 8 bits each, row by row. The browser's ImageData fits. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Scale down so neither side is longer than `maxSide`. Never scales up. */
export function shrink(src: Pixels, maxSide: number): Pixels {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  if (k === 1) return src;
  const width = Math.max(1, Math.round(src.width * k));
  const height = Math.max(1, Math.round(src.height * k));
  const data = new Uint8ClampedArray(width * height * 4);
  // Average every source pixel an output pixel covers. Colors are weighted by
  // alpha, so see-through pixels don't darken the edges.
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * src.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * src.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let i = (sy * src.width + x0) * 4; i < (sy * src.width + x1) * 4; i += 4) {
          const alpha = src.data[i + 3]!;
          r += src.data[i]! * alpha;
          g += src.data[i + 1]! * alpha;
          b += src.data[i + 2]! * alpha;
          a += alpha;
        }
      }
      const o = (y * width + x) * 4;
      if (a > 0) {
        data[o] = r / a;
        data[o + 1] = g / a;
        data[o + 2] = b / a;
        data[o + 3] = a / ((y1 - y0) * (x1 - x0));
      }
    }
  }
  return { width, height, data };
}

/** Turn a picture upright, given its EXIF orientation (1-8). */
export function upright(src: Pixels, orientation: number): Pixels {
  if (orientation <= 1 || orientation > 8) return src;
  const { width: w, height: h } = src;
  const swap = orientation >= 5;
  const width = swap ? h : w;
  const height = swap ? w : h;
  const from = new Uint32Array(src.data.buffer, src.data.byteOffset, w * h);
  const to = new Uint32Array(w * h);
  /** Where the pixel shown at (x, y) is stored. */
  const stored: Record<number, (x: number, y: number) => [number, number]> = {
    2: (x, y) => [w - 1 - x, y],
    3: (x, y) => [w - 1 - x, h - 1 - y],
    4: (x, y) => [x, h - 1 - y],
    5: (x, y) => [y, x],
    6: (x, y) => [y, h - 1 - x],
    7: (x, y) => [w - 1 - y, h - 1 - x],
    8: (x, y) => [w - 1 - y, x],
  };
  const at = stored[orientation]!;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [sx, sy] = at(x, y);
      to[y * width + x] = from[sy * w + sx]!;
    }
  }
  return { width, height, data: new Uint8ClampedArray(to.buffer) };
}

export function hasTransparency({ data }: Pixels): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 250) return true;
  return false;
}

/** How far a pixel may be from the background color and still count as it (sum over r, g and b). */
const SAME = 36;
/** At the cut edge, pixels this far from the background are fully kept. */
const DISTINCT = 180;

/**
 * Make a plain background see-through. Only removes the area connected to the
 * picture's edges, so white letters inside a logo stay. Returns the removed
 * color, or null (and the picture unchanged) if the edges aren't one plain color.
 */
export function cutBackground(src: Pixels): { pixels: Pixels; removed: string | null } {
  const { width: w, height: h } = src;
  const bg = edgeColor(src);
  if (!bg) return { pixels: src, removed: null };
  const data = new Uint8ClampedArray(src.data);
  const distance = (p: number) =>
    Math.abs(src.data[p * 4]! - bg[0]) + Math.abs(src.data[p * 4 + 1]! - bg[1]) + Math.abs(src.data[p * 4 + 2]! - bg[2]);

  const removed = new Uint8Array(w * h);
  const queue = new Uint32Array(w * h);
  let end = 0;
  const visit = (p: number) => {
    if (removed[p] || distance(p) > SAME) return;
    removed[p] = 1;
    queue[end++] = p;
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  for (let i = 0; i < end; i++) {
    const p = queue[i]!;
    const x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < w * (h - 1)) visit(p + w);
  }
  if (end === w * h) return { pixels: src, removed: null }; // nothing but background

  for (let p = 0; p < w * h; p++) {
    if (removed[p]) {
      data[p * 4 + 3] = 0;
      continue;
    }
    const x = p % w;
    const atCut = (x > 0 && removed[p - 1]) || (x < w - 1 && removed[p + 1]) || removed[p - w] || removed[p + w];
    if (!atCut) continue;
    // A smoothed edge is a blend with the background: make it see-through instead,
    // and take the background out of its color, or it leaves a pale outline.
    const alpha = Math.min(1, distance(p) / DISTINCT);
    if (alpha === 1) continue;
    for (let c = 0; c < 3; c++) data[p * 4 + c] = (src.data[p * 4 + c]! - bg[c]! * (1 - alpha)) / alpha;
    data[p * 4 + 3] = src.data[p * 4 + 3]! * alpha;
  }
  return { pixels: { width: w, height: h, data }, removed: hex(bg) };
}

/** The color of the picture's border, if at least 90% of it is that one opaque color. */
function edgeColor({ width: w, height: h, data }: Pixels): [number, number, number] | null {
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  if (border.some((p) => data[p * 4 + 3]! < 250)) return null; // already see-through
  const median = (c: number) => border.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[border.length >> 1]!;
  const bg: [number, number, number] = [median(0), median(1), median(2)];
  const same = border.filter((p) => bg.reduce((d, v, c) => d + Math.abs(v - data[p * 4 + c]!), 0) <= SAME).length;
  return same / border.length >= 0.9 ? bg : null;
}

function hex(rgb: number[]): string {
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** The same pixels as whole numbers, so that two can be compared in one step. */
export function asWords({ data }: Pixels): Uint32Array {
  // Four-byte numbers have to start at a multiple of four.
  const d = data.byteOffset % 4 ? data.slice() : data;
  return new Uint32Array(d.buffer, d.byteOffset, d.length >> 2);
}

/** Whether a pixel, not on the border, and the eight around it are all exactly the same. Most of a drawing is. */
export function isPlain(words: Uint32Array, p: number, w: number): boolean {
  const c = words[p]!;
  return (
    words[p - 1] === c && words[p + 1] === c &&
    words[p - w] === c && words[p + w] === c &&
    words[p - w - 1] === c && words[p - w + 1] === c &&
    words[p + w - 1] === c && words[p + w + 1] === c
  );
}
