import { svgPathToBeziers } from "./path.js";
import type { Animatable, Keyframe, Layer, Shape } from "./schema.js";

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The value of a property at rest: the constant, or the first keyframe. */
export function restValue<T>(value: Animatable<T>): T {
  return isKeyframes(value) ? value[0]!.v : (value as T);
}

export function isKeyframes<T>(value: Animatable<T> | undefined): value is Keyframe<T>[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    typeof value[0] === "object" &&
    value[0] !== null &&
    !Array.isArray(value[0]) &&
    "t" in value[0]
  );
}

/**
 * Bounding box of a layer's shapes in the layer's own coordinates, at rest.
 * Strokes are not included. Returns undefined for layers without geometry.
 */
export function layerBounds(layer: Layer): Bounds | undefined {
  if (layer.type === "image") return { x: 0, y: 0, width: layer.size[0], height: layer.size[1] };
  if (layer.type !== "shape") return undefined;
  return shapeBounds(layer.shapes);
}

/** Bounding box of some shapes, without strokes. */
export function shapeBounds(shapes: Shape[]): Bounds | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const shape of shapes) shapePoints(shape, add);
  if (!Number.isFinite(minX)) return undefined;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function boundsCenter(b: Bounds): [number, number] {
  return [round(b.x + b.width / 2), round(b.y + b.height / 2)];
}

function shapePoints(shape: Shape, add: (x: number, y: number) => void): void {
  if (shape.type === "rect" || shape.type === "ellipse") {
    const [cx, cy] = restValue(shape.center);
    const [w, h] = restValue(shape.size);
    add(cx - w / 2, cy - h / 2);
    add(cx + w / 2, cy + h / 2);
    return;
  }
  for (const b of svgPathToBeziers(shape.d)) {
    const n = b.v.length;
    const segments = b.c ? n : n - 1;
    add(b.v[0]![0], b.v[0]![1]);
    for (let i = 0; i < segments; i++) {
      const p0 = b.v[i]!;
      const p3 = b.v[(i + 1) % n]!;
      const p1: [number, number] = [p0[0] + b.o[i]![0], p0[1] + b.o[i]![1]];
      const p2: [number, number] = [p3[0] + b.i[(i + 1) % n]![0], p3[1] + b.i[(i + 1) % n]![1]];
      // Sample the cubic: exact enough for centering, and robust.
      for (let s = 1; s <= 16; s++) {
        const t = s / 16;
        const u = 1 - t;
        const a = u * u * u;
        const bb = 3 * u * u * t;
        const c = 3 * u * t * t;
        const d = t * t * t;
        add(a * p0[0] + bb * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + bb * p1[1] + c * p2[1] + d * p3[1]);
      }
    }
  }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
