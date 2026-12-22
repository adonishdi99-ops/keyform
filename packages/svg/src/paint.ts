import type { Bounds } from "@keyform/core";
import colorNames from "color-name";
import { fraction, parseColor, type Paint } from "./color.js";
import { apply, averageScale, diagonal, length, matrixOf, round, type Matrix, type Viewport } from "./geometry.js";
import { propsOf, refId, type Attrs, type ClassRules, type Node, type Warn } from "./style.js";

/** The `color` or `gradient` of a Keyform fill or stroke, plus its opacity. */
export interface PaintFields {
  color?: string;
  gradient?: {
    type: "linear" | "radial";
    from: [number, number];
    to: [number, number];
    stops: { at: number; color: string }[];
  };
  opacity?: number;
}

export interface Definition {
  tag: string;
  node: Node;
  attrs: Attrs;
  children: Node[];
}

export interface PaintContext {
  defs: Map<string, Definition>;
  classes: ClassRules;
  warn: Warn;
}

/**
 * Turn an SVG paint into Keyform's. `box` is the shape's bounding box before
 * `transform`, which gradients are often measured in. Undefined means no paint.
 */
export function resolvePaint(
  paint: Paint,
  alpha: number,
  currentColor: string,
  box: Bounds | undefined,
  transform: string,
  view: Viewport,
  ctx: PaintContext,
): PaintFields | undefined {
  if (paint.kind === "none") return undefined;
  if (paint.kind === "color") return { color: paint.hex, ...opacityField(paint.alpha * alpha) };

  const def = ctx.defs.get(paint.id);
  if (def?.tag === "linearGradient" || def?.tag === "radialGradient") {
    const fields = resolveGradient(def, currentColor, box, transform, view, ctx);
    return fields && { ...fields, ...opacityField(((fields.opacity ?? 100) / 100) * alpha) };
  }
  ctx.warn(
    def?.tag === "pattern"
      ? "pattern fills are not supported yet; using their fallback color or nothing"
      : `there is no gradient "${paint.id}" in the SVG; using its fallback color or nothing`,
  );
  return resolvePaint(paint.fallback, alpha, currentColor, box, transform, view, ctx);
}

function resolveGradient(
  def: Definition,
  currentColor: string,
  box: Bounds | undefined,
  transform: string,
  view: Viewport,
  { defs, classes, warn }: PaintContext,
): PaintFields | undefined {
  // A gradient can take what it doesn't set itself from another one.
  const attrs: Attrs = {};
  let stopNodes: Node[] = [];
  const seen = new Set<Definition>();
  for (let cur: Definition | undefined = def; cur && !seen.has(cur); cur = defs.get(refId(hrefOf(cur.attrs)) ?? "")) {
    seen.add(cur);
    for (const [k, v] of Object.entries(cur.attrs)) if (!(k in attrs)) attrs[k] = v;
    if (!stopNodes.length) stopNodes = cur.children.filter((n) => "stop" in n);
  }

  let last = 0;
  const stops = stopNodes.map((n) => {
    const props = propsOf(n[":@"] ?? {}, classes);
    const color = parseColor(props["stop-color"] ?? "#000", currentColor, colorNames, warn);
    // Offsets never go backwards.
    last = Math.max(last, fraction(props.offset ?? "0", 0));
    const alpha = (color.kind === "color" ? color.alpha : 0) * fraction(props["stop-opacity"] ?? "1", 1);
    return { at: round(last * 100), hex: color.kind === "color" ? color.hex : "#000000", alpha };
  });
  if (!stops.length) return undefined;
  const end = stops.at(-1)!;
  const solid: PaintFields = { color: end.hex, ...opacityField(end.alpha) };
  if (stops.length === 1) return solid;

  const inBox = attrs.gradientUnits !== "userSpaceOnUse";
  if (inBox && !(box && box.width > 0 && box.height > 0)) return solid; // no area to measure in
  const units = inBox ? `matrix(${box!.width} 0 0 ${box!.height} ${box!.x} ${box!.y})` : "";
  const m = matrixOf(`${transform} ${units} ${attrs.gradientTransform ?? ""}`);
  const x = (k: string, d: string) => length(attrs[k] ?? d, inBox ? 1 : view.width) ?? 0;
  const y = (k: string, d: string) => length(attrs[k] ?? d, inBox ? 1 : view.height) ?? 0;
  if (attrs.spreadMethod === "reflect" || attrs.spreadMethod === "repeat") {
    warn("repeating gradients (spreadMethod) are not supported; the end colors fill the rest");
  }

  let line: { from: [number, number]; to: [number, number] } | undefined;
  const radial = def.tag === "radialGradient";
  if (radial) {
    const cx = x("cx", "50%");
    const cy = y("cy", "50%");
    const r = length(attrs.r ?? "50%", inBox ? 1 : diagonal(view)) ?? 0;
    if (r > 0) {
      if (Math.hypot(x("fx", `${cx}`) - cx, y("fy", `${cy}`) - cy) > r * 0.01) {
        warn("radial gradients with an off-center focus were centered");
      }
      if (!isUniform(m)) warn("stretched (oval) radial gradients were made round");
      const from = apply(m, [cx, cy]);
      line = { from, to: [from[0] + r * averageScale(m), from[1]] };
    }
  } else {
    line = transformLine(m, [x("x1", "0%"), y("y1", "0%")], [x("x2", "100%"), y("y2", "0%")]);
  }
  if (!line) return solid;

  const point = ([px, py]: [number, number]): [number, number] => [round(px), round(py)];
  return {
    gradient: {
      type: radial ? "radial" : "linear",
      from: point(line.from),
      to: point(line.to),
      stops: stops.map((s) => ({ at: s.at, color: withAlpha(s.hex, s.alpha) })),
    },
  };
}

/**
 * Transform a linear gradient. Its bands of color stay parallel lines, but stop
 * being at right angles to the gradient line if the transform stretches or skews,
 * so find the line that is.
 */
function transformLine(m: Matrix, p1: [number, number], p2: [number, number]) {
  const [vx, vy] = [p2[0] - p1[0], p2[1] - p1[1]];
  const direction = (dx: number, dy: number) => [m[0] * dx + m[2] * dy, m[1] * dx + m[3] * dy] as const;
  const along = direction(vx, vy);
  const band = direction(-vy, vx);
  const n = [band[1], -band[0]] as const;
  const nn = n[0] * n[0] + n[1] * n[1];
  if (!nn) return undefined;
  const k = (along[0] * n[0] + along[1] * n[1]) / nn;
  if (!k) return undefined;
  const from = apply(m, p1);
  return { from, to: [from[0] + n[0] * k, from[1] + n[1] * k] as [number, number] };
}

/** Whether a transform keeps circles round. */
function isUniform([a, b, c, d]: Matrix): boolean {
  const size = Math.hypot(a, b);
  return Math.abs(size - Math.hypot(c, d)) < size * 0.02 && Math.abs(a * c + b * d) < size * size * 0.02;
}

export function hrefOf(attrs: Attrs): string | undefined {
  return attrs.href ?? attrs["xlink:href"];
}

export function withAlpha(hex: string, alpha: number): string {
  return alpha < 1 ? hex + Math.round(alpha * 255).toString(16).padStart(2, "0") : hex;
}

export function opacityField(alpha: number): { opacity?: number } {
  return alpha < 1 ? { opacity: round(alpha * 100) } : {};
}
