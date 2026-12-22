/** Works out how an area is colored: one color, a gradient, or something richer. */

export type Rgb = [number, number, number];
export interface Stop {
  /** 0 to 1. */
  at: number;
  color: Rgb;
}
export type Paint =
  | { type: "flat"; color: Rgb }
  | { type: "linear"; from: [number, number]; to: [number, number]; stops: Stop[] }
  | { type: "radial"; center: [number, number]; radius: number; stops: Stop[] };

/** Average difference from the real colors that nobody would notice. */
const GOOD = 5;
/** A gradient this far off isn't a gradient. */
const TOO_FAR = 9;
const SAMPLES = 4000;

/**
 * The paint that matches an area best, simplest first. `pixels` are its pixel
 * indexes. Returns null if no flat color or gradient comes close.
 */
export function findPaint(pixels: ArrayLike<number>, data: Uint8ClampedArray, width: number): Paint | null {
  const step = Math.max(1, Math.floor(pixels.length / SAMPLES));
  const xs: number[] = [], ys: number[] = [], cs: Rgb[] = [];
  for (let i = 0; i < pixels.length; i += step) {
    const p = pixels[i]!;
    xs.push((p % width) + 0.5);
    ys.push(Math.floor(p / width) + 0.5);
    cs.push([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]);
  }
  const n = xs.length;
  const middle = [0, 1, 2].map((c) => cs.map((v) => v[c]!).sort((a, b) => a - b)[n >> 1]!) as Rgb;
  if (n < 24 || off(cs, () => middle) < 2.5) return { type: "flat", color: middle };

  // Colors as a function of x and y: a slope for each channel, then with a curve.
  const flatError = off(cs, () => middle);
  const slopes = [0, 1, 2].map((c) => solve(xs.map((x, i) => [1, x, ys[i]!]), cs.map((v) => v[c]!)));
  const bowls = [0, 1, 2].map((c) => solve(xs.map((x, i) => [1, x, ys[i]!, x * x + ys[i]! ** 2]), cs.map((v) => v[c]!)));

  const options: { paint: Paint; error: number }[] = [{ paint: { type: "flat", color: middle }, error: flatError }];
  // The direction in which all channels together change most.
  let gx = 0, gy = 0;
  {
    let xx = 0, xy = 0, yy = 0;
    for (const s of slopes) {
      xx += s[1]! ** 2;
      xy += s[1]! * s[2]!;
      yy += s[2]! ** 2;
    }
    const angle = Math.atan2(2 * xy, xx - yy) / 2;
    gx = Math.cos(angle);
    gy = Math.sin(angle);
  }
  // Colors can change and change back, which hides the direction: try others too.
  const angles = [Math.atan2(gy, gx)];
  for (let k = 0; k < 12; k++) angles.push((k * Math.PI) / 12);
  for (const angle of angles) {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const t = xs.map((x, i) => x * dx + ys[i]! * dy);
    const fit = profile(t, cs);
    options.push({ paint: { type: "linear", from: [dx * fit.min, dy * fit.min], to: [dx * fit.max, dy * fit.max], stops: fit.stops }, error: fit.error });
  }
  {
    // A radial gradient's center is where the bowl is flat, weighted by how curved it is.
    let cx = 0, cy = 0, w = 0;
    for (const b of bowls) {
      const k = b[3]!;
      if (Math.abs(k) < 1e-7) continue;
      cx += (-b[1]! / (2 * k)) * k * k;
      cy += (-b[2]! / (2 * k)) * k * k;
      w += k * k;
    }
    if (w > 0) {
      let center: [number, number] = [cx / w, cy / w];
      const rings = (c: [number, number]) => profile(xs.map((x, i) => Math.hypot(x - c[0], ys[i]! - c[1])), cs, 0);
      let fit = rings(center);
      // Feel around for a better center.
      for (let step = (Math.max(...xs) - Math.min(...xs)) / 8; step > 1; step /= 2) {
        for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const c: [number, number] = [center[0] + ax * step, center[1] + ay * step];
          const f = rings(c);
          if (f.error < fit.error) {
            fit = f;
            center = c;
          }
        }
      }
      options.push({ paint: { type: "radial", center, radius: fit.max, stops: fit.stops }, error: fit.error });
    }
  }
  options.sort((a, b) => a.error - b.error);
  const best = options[0]!;
  // The simplest that's as good as anyone can see.
  const simple = options.filter((o) => o.error < Math.max(best.error * 1.25, 2.5) && o.error < GOOD).sort((a, b) => cost(a.paint) - cost(b.paint) || a.error - b.error)[0];
  if (simple) return simple.paint;
  return best.error < TOO_FAR ? best.paint : null;
}

/** The color a paint has at a point. */
export function colorAt(paint: Paint, x: number, y: number): Rgb {
  if (paint.type === "flat") return paint.color;
  let at: number;
  if (paint.type === "radial") at = Math.hypot(x - paint.center[0], y - paint.center[1]) / (paint.radius || 1);
  else {
    const dx = paint.to[0] - paint.from[0];
    const dy = paint.to[1] - paint.from[1];
    at = ((x - paint.from[0]) * dx + (y - paint.from[1]) * dy) / (dx * dx + dy * dy || 1);
  }
  const k = paint.stops.findIndex((s) => s.at >= at);
  const i = k < 0 ? paint.stops.length - 1 : Math.max(1, k);
  return mix(paint.stops[i - 1]!, paint.stops[i]!, at);
}

const cost = (p: Paint) => (p.type === "flat" ? 0 : p.stops.length + (p.type === "radial" ? 0.5 : 0));

function off(cs: Rgb[], at: (i: number) => Rgb): number {
  let sum = 0;
  cs.forEach((c, i) => {
    const m = at(i);
    sum += (c[0] - m[0]) ** 2 + (c[1] - m[1]) ** 2 + (c[2] - m[2]) ** 2;
  });
  return Math.sqrt(sum / cs.length / 3);
}

/** Colors along a line, as the fewest gradient stops that follow them. */
function profile(t: number[], cs: Rgb[], from?: number): { min: number; max: number; stops: Stop[]; error: number } {
  const min = from ?? Math.min(...t);
  const max = Math.max(...t);
  const span = max - min || 1;
  const BINS = 32;
  const sum = Array.from({ length: BINS }, () => [0, 0, 0, 0]);
  t.forEach((v, i) => {
    const b = sum[Math.min(BINS - 1, Math.floor(((v - min) / span) * BINS))]!;
    b[0]! += cs[i]![0];
    b[1]! += cs[i]![1];
    b[2]! += cs[i]![2];
    b[3]!++;
  });
  const known: Stop[] = [];
  sum.forEach(([r, g, b, n], i) => {
    if (n) known.push({ at: (i + 0.5) / BINS, color: [r! / n, g! / n, b! / n] });
  });
  if (known.length < 2) return { min, max, stops: [{ at: 0, color: known[0]!.color }, { at: 1, color: known[0]!.color }], error: off(cs, () => known[0]!.color) };
  // Carry the ends on to 0 and 1.
  const ends = (a: Stop, b: Stop, at: number): Stop => ({ at, color: a.color.map((v, c) => Math.max(0, Math.min(255, v + ((v - b.color[c]!) * (at - a.at)) / (a.at - b.at)))) as Rgb });
  const line = [ends(known[0]!, known[1]!, 0), ...known, ends(known.at(-1)!, known.at(-2)!, 1)];
  // Add stops where the straight line between them is furthest off (Douglas-Peucker).
  let keep = [0, line.length - 1];
  while (keep.length < 6) {
    let far = 3;
    let add = -1;
    for (let k = 0; k + 1 < keep.length; k++) {
      for (let i = keep[k]! + 1; i < keep[k + 1]!; i++) {
        const m = mix(line[keep[k]!]!, line[keep[k + 1]!]!, line[i]!.at);
        const d = Math.max(...m.map((v, c) => Math.abs(v - line[i]!.color[c]!)));
        if (d > far) {
          far = d;
          add = i;
        }
      }
    }
    if (add < 0) break;
    keep = [...keep, add].sort((a, b) => a - b);
  }
  const stops = keep.map((i) => line[i]!);
  const error = off(cs, (i) => {
    const at = (t[i]! - min) / span;
    const k = Math.max(1, stops.findIndex((s) => s.at >= at));
    return mix(stops[k - 1]!, stops[k]!, at);
  });
  return { min, max, stops, error };
}

function mix(a: Stop, b: Stop, at: number): Rgb {
  const k = b.at === a.at ? 0 : Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at)));
  return [0, 1, 2].map((c) => a.color[c]! + (b.color[c]! - a.color[c]!) * k) as Rgb;
}

/** Least squares: the weights that make `rows` add up closest to `values`. */
function solve(rows: number[][], values: number[]): number[] {
  const n = rows[0]!.length;
  // Center and scale the columns, or x² drowns out everything else.
  const scale = Array.from({ length: n }, (_, c) => Math.max(...rows.map((r) => Math.abs(r[c]!))) || 1);
  const m = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  rows.forEach((r, i) => {
    for (let a = 0; a < n; a++) {
      const va = r[a]! / scale[a]!;
      for (let b = 0; b < n; b++) m[a]![b]! += (va * r[b]!) / scale[b]!;
      m[a]![n]! += va * values[i]!;
    }
  });
  for (let c = 0; c < n; c++) {
    let top = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[top]![c]!)) top = r;
    [m[c], m[top]] = [m[top]!, m[c]!];
    const pivot = m[c]![c]!;
    if (Math.abs(pivot) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = m[r]![c]! / pivot;
      for (let j = c; j <= n; j++) m[r]![j]! -= k * m[c]![j]!;
    }
  }
  return m.map((r, i) => (Math.abs(r[i]!) < 1e-12 ? 0 : r[n]! / r[i]! / scale[i]!));
}
