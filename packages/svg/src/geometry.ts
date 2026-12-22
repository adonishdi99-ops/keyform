import svgpath from "svgpath";
import { shapeBounds, svgPathToBeziers, type Bounds } from "@keyform/core";

/** The size percentages refer to. */
export interface Viewport {
  width: number;
  height: number;
}

/** Numbers in a list such as "10,0 20-5", where a minus sign also separates. */
export const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** Where a nested <svg> puts its contents, or undefined if it has no area. */
export function nestedViewport(a: Record<string, string>, outer: Viewport): { transform: string; view: Viewport } | undefined {
  const x = length(a.x, outer.width) ?? 0;
  const y = length(a.y, outer.height) ?? 0;
  const width = length(a.width, outer.width) ?? outer.width;
  const height = length(a.height, outer.height) ?? outer.height;
  if (!(width > 0 && height > 0)) return undefined;
  const [vx, vy, vw, vh] = ((a.viewBox ?? a.viewbox)?.match(NUMBER) ?? []).map(Number);
  if (vx === undefined || vy === undefined || !(vw! > 0 && vh! > 0)) return { transform: `translate(${x} ${y})`, view: { width, height } };
  let sx = width / vw!;
  let sy = height / vh!;
  if (a.preserveAspectRatio?.trim() !== "none") sx = sy = Math.min(sx, sy);
  const dx = x + (width - vw! * sx) / 2;
  const dy = y + (height - vh! * sy) / 2;
  return { transform: `translate(${dx} ${dy}) scale(${sx} ${sy}) translate(${-vx} ${-vy})`, view: { width: vw!, height: vh! } };
}

/** A basic shape's outline as path data, or undefined if it draws nothing. */
export function shapeToPath(tag: string, a: Record<string, string>, view: Viewport): string | undefined {
  // Percentages refer to the viewport's width, height, or (for radii) its diagonal.
  const ref = (k: string) => (/^(x|cx|x1|x2|rx|width)$/.test(k) ? view.width : k === "r" ? diagonal(view) : view.height);
  const n = (k: string, d = 0) => length(a[k], ref(k)) ?? d;
  switch (tag) {
    case "path":
      return a.d?.trim() || undefined;
    case "rect": {
      const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
      if (!(w > 0 && h > 0)) return undefined;
      let rx = length(a.rx, view.width);
      let ry = length(a.ry, view.height);
      rx ??= ry ?? 0;
      ry ??= rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return (
        `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}` +
        `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}` +
        `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
      );
    }
    case "circle":
    case "ellipse": {
      const cx = n("cx");
      const cy = n("cy");
      const rx = tag === "circle" ? n("r") : n("rx");
      const ry = tag === "circle" ? n("r") : n("ry");
      if (!(rx > 0 && ry > 0)) return undefined;
      // From the right, clockwise, as SVG says: it's where dashes and draw-on start.
      return `M${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}Z`;
    }
    case "line":
      return `M${n("x1")} ${n("y1")}L${n("x2")} ${n("y2")}`;
    case "polyline":
    case "polygon": {
      const nums = (a.points?.match(NUMBER) ?? []).map(Number);
      if (nums.length < 4) return undefined;
      const pts: string[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push(`${nums[i]} ${nums[i + 1]}`);
      return `M${pts.join("L")}${tag === "polygon" ? "Z" : ""}`;
    }
  }
  return undefined;
}

// ---------- transforms ----------

/** [a, b, c, d, e, f] as in SVG's matrix(). */
export type Matrix = [number, number, number, number, number, number];

/** The matrix of an SVG transform list. */
export function matrixOf(transform: string): Matrix {
  // svgpath parses every transform; see where it puts the origin and the unit vectors.
  const nums = svgpath("M0 0L1 0L0 1").transform(transform).toString().match(NUMBER)?.map(Number) ?? [];
  if (nums.length < 6) return [1, 0, 0, 1, 0, 0];
  const [e, f, ax, ay, cx, cy] = nums as Matrix;
  return [ax - e, ay - f, cx - e, cy - f, e, f];
}

export function toTransform(m: Matrix): string {
  return `matrix(${m.join(" ")})`;
}

export function apply(m: Matrix, [x, y]: [number, number]): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function invert([a, b, c, d, e, f]: Matrix): Matrix | undefined {
  const det = a * d - b * c;
  if (!det) return undefined;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** How much a transform scales lengths on average, for stroke widths. */
export function averageScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
}

/** Transform path data. Undefined if it draws nothing, such as a lone "M5 5". */
export function transformPath(d: string, transform: string): { d: string; damaged: boolean } | undefined {
  const parsed = svgpath(d);
  const damaged = !!(parsed as unknown as { err: string }).err;
  const out = parsed.transform(transform).round(3).toString();
  try {
    svgPathToBeziers(out);
  } catch {
    return undefined;
  }
  return { d: out, damaged };
}

// ---------- boxes ----------

export function pathBounds(d: string): Bounds | undefined {
  try {
    return shapeBounds([{ type: "path", d }]);
  } catch {
    return undefined;
  }
}

/** The box a path draws, if it's exactly an upright rectangle. */
export function asBox(d: string): Bounds | undefined {
  const [b, ...more] = svgPathToBeziers(d);
  if (!b || more.length || b.v.length !== 4) return undefined;
  const straight = [...b.i, ...b.o].every(([x, y]) => x === 0 && y === 0);
  const upright = b.v.every((p, i) => {
    const q = b.v[(i + 1) % 4]!;
    return (Math.abs(p[0] - q[0]) < 0.01) !== (Math.abs(p[1] - q[1]) < 0.01);
  });
  return straight && upright ? pathBounds(d) : undefined;
}

export function contains(outer: Bounds, inner: Bounds, slack = 0.5): boolean {
  return (
    inner.x >= outer.x - slack &&
    inner.y >= outer.y - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

export function intersect(a: Bounds, b: Bounds): Bounds | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

export function boxPath(b: Bounds): string {
  return `M${b.x} ${b.y}H${round(b.x + b.width)}V${round(b.y + b.height)}H${b.x}Z`;
}

// ---------- lengths ----------

/** Pixels per unit, as CSS defines them. */
const UNITS: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16 };

/** A length in pixels. Percentages are of `whole`; without it they have no length. */
export function length(v: string | undefined, whole?: number): number | undefined {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z]+|%)?\s*$/i.exec(v ?? "");
  if (!m) return undefined;
  const unit = m[2]?.toLowerCase() ?? "px";
  const k = unit === "%" ? (whole === undefined ? undefined : whole / 100) : UNITS[unit];
  return k === undefined ? undefined : Number(m[1]) * k;
}

export function diagonal(v: Viewport): number {
  return Math.sqrt((v.width ** 2 + v.height ** 2) / 2);
}

export function round(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
